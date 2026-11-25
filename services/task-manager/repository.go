package main

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"conductor/common-go/task"
	"github.com/redis/go-redis/v9"
)

// taskStream содержит команды Workflow
const taskStream = task.Stream

// managerGroup распределяет сообщения между диспетчерами
const managerGroup = "managers"

// queueRepository читает очередь от имени одного потребителя и сохраняет исход исполнения
type queueRepository struct {
	client   *redis.Client
	consumer string
	ready    bool
	cursor   string
}

// delivery связывает задачу с записью потока для подтверждения
type delivery struct {
	invalid   string
	messageID string
	task      task.Task
}

// next восстанавливает просроченное назначение или ждёт новую задачу
func (r *queueRepository) next(ctx context.Context) (*delivery, error) {
	if !r.ready {
		err := r.client.XGroupCreateMkStream(ctx, taskStream, managerGroup, "0").Err()
		if err != nil && !redis.HasErrorPrefix(err, "BUSYGROUP") {
			return nil, err
		}
		r.ready = true
	}
	messages, cursor, err := r.client.XAutoClaim(ctx, &redis.XAutoClaimArgs{
		Stream: taskStream, Group: managerGroup, Consumer: r.consumer, MinIdle: time.Minute, Start: r.cursor, Count: 1,
	}).Result()
	if err != nil {
		if redis.HasErrorPrefix(err, "NOGROUP") {
			r.ready = false
		}
		return nil, err
	}
	r.cursor = cursor
	if len(messages) == 0 {
		streams, err := r.client.XReadGroup(ctx, &redis.XReadGroupArgs{
			Group: managerGroup, Consumer: r.consumer, Streams: []string{taskStream, ">"}, Count: 1, Block: time.Second,
		}).Result()
		if err == redis.Nil {
			return nil, nil
		}
		if err != nil {
			return nil, err
		}
		messages = streams[0].Messages
	}
	msg := messages[0]
	body, ok := msg.Values["task"].(string)
	item := delivery{messageID: msg.ID}
	id, _ := msg.Values["id"].(string)
	if !ok || json.Unmarshal([]byte(body), &item.task) != nil || item.task.ID == "" || item.task.Input == nil || item.task.Type == "" || (id != "" && id != item.task.ID) {
		item.invalid = "Некорректная команда в потоке"
		if id != "" {
			item.task.ID = id
		}
	}
	return &item, nil
}

// owner проверяет текущее назначение перед изменением состояния
const owner = `
local pending=redis.call('XPENDING',KEYS[1],ARGV[1],ARGV[2],ARGV[2],1)
if #pending==0 or pending[1][2]~=ARGV[3] then return 0 end
`

// start помечает начало выполнения и возвращает число доставок Redis
func (r *queueRepository) start(ctx context.Context, item *delivery) (int, error) {
	return r.transition(ctx, item, owner+`redis.call('HSET',KEYS[2],'status',ARGV[4],'attempts',pending[1][4]); return pending[1][4]`, task.StatusRunning, "", "")
}

// finish сохраняет результат и подтверждает сообщение в одной операции
func (r *queueRepository) finish(ctx context.Context, item *delivery, value outcome) error {
	field, detail := "result", string(value.Result)
	if value.Status == task.StatusFailed {
		field, detail = "error", value.Error
	}
	_, err := r.transition(ctx, item, owner+`
 if ARGV[7]~='' then redis.call('HSET',KEYS[2],'status',ARGV[4],ARGV[5],ARGV[6])
 else redis.call('XADD',KEYS[3],'*','message',ARGV[2],'error',ARGV[6]) end
 redis.call('XACK',KEYS[1],ARGV[1],ARGV[2])
 return 1`, value.Status, field, detail)
	return err
}

// transition выполняет защищённое владельцем обновление
func (r *queueRepository) transition(ctx context.Context, item *delivery, script string, status task.Status, field, detail string) (int, error) {
	n, err := r.client.Eval(ctx, script, []string{taskStream, task.KeyPrefix + item.task.ID, taskStream + ":invalid"}, managerGroup, item.messageID, r.consumer, string(status), field, detail, item.task.ID).Int()
	if err == nil && n == 0 {
		return 0, fmt.Errorf("назначение записи %s истекло", item.messageID)
	}
	return n, err
}
