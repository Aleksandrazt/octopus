package main

import (
	"context"
	_ "embed"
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
	minIdle  time.Duration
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
		Stream:   taskStream,
		Group:    managerGroup,
		Consumer: r.consumer,
		MinIdle:  r.minIdle,
		Start:    r.cursor,
		Count:    1,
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
			Group:    managerGroup,
			Consumer: r.consumer,
			Streams:  []string{taskStream, ">"},
			Count:    1,
			Block:    time.Second,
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
	decoded := ok && json.Unmarshal([]byte(body), &item.task) == nil
	validID := item.task.ID != "" && (id == "" || item.task.ID == id)
	if !decoded || !validID || item.task.Input == nil || item.task.Type == "" {
		item.invalid = "Некорректная команда в потоке"
		if id != "" {
			item.task.ID = id
		}
	}
	return &item, nil
}

// transitionScript атомарно проверяет владельца и применяет именованную операцию
//
//go:embed transition.lua
var transitionScript string

// start регистрирует попытку исполнения
func (r *queueRepository) start(ctx context.Context, item *delivery) (int, error) {
	return r.transition(ctx, item, "start", task.StatusRunning, "", "")
}

// finish сохраняет исход или отправляет неопознанную запись в поток ошибок
func (r *queueRepository) finish(ctx context.Context, item *delivery, value outcome) error {
	operation, field, detail := "finish", "result", string(value.Result)
	if value.Status == task.StatusFailed {
		field, detail = "error", value.Error
	}
	if item.task.ID == "" {
		operation = "quarantine"
	}
	_, err := r.transition(ctx, item, operation, value.Status, field, detail)
	return err
}

// transition выполняет переход только для текущего назначения потребителю
func (r *queueRepository) transition(ctx context.Context, item *delivery, operation string,
	status task.Status, field, detail string) (int, error) {
	keys := []string{taskStream, task.KeyPrefix + item.task.ID, taskStream + ":invalid"}
	n, err := r.client.Eval(ctx, transitionScript, keys, managerGroup, item.messageID, r.consumer,
		operation, string(status), field, detail).Int()
	if err == nil && n == 0 {
		return 0, fmt.Errorf("назначение записи %s истекло", item.messageID)
	}
	return n, err
}
