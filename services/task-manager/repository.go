package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/redis/go-redis/v9"
	"octopus/common-go/task"
)

// taskStream содержит команды Workflow
const taskStream = task.Stream

// invalidStream хранит записи, которые не удалось разобрать как команду
const invalidStream = taskStream + ":invalid"

// managerGroup распределяет сообщения между диспетчерами
const managerGroup = "managers"

const (
	// taskField содержит JSON команды в записи потока
	taskField = task.TaskField
	// idField содержит идентификатор задачи в записи потока
	idField = task.IDField
)

const (
	// groupStartID задаёт чтение группой с начала потока
	groupStartID = "0"
	// initialCursor задаёт начальную позицию поиска просроченных назначений
	initialCursor = "0-0"
	// newMessagesID запрашивает ещё не доставленные группе записи
	newMessagesID = ">"
	// readBlock ограничивает ожидание новой записи
	readBlock = time.Second
	// minClaimIdle задаёт минимальный простой назначения до его перехвата
	minClaimIdle = time.Minute
)

const (
	// busyGroupPrefix означает, что группа потребителей уже создана
	busyGroupPrefix = "BUSYGROUP"
	// noGroupPrefix означает, что группа потребителей исчезла вместе с потоком
	noGroupPrefix = "NOGROUP"
)

// invalidCommandMessage описывает запись, не прошедшую проверку контракта
const invalidCommandMessage = "Некорректная команда в потоке"

// queueOperation задаёт именованную операцию скрипта transition.lua
type queueOperation string

const (
	// operationStart регистрирует попытку исполнения
	operationStart queueOperation = "start"
	// operationFinish сохраняет исход и подтверждает запись
	operationFinish queueOperation = "finish"
	// operationQuarantine переносит неопознанную запись в поток ошибок
	operationQuarantine queueOperation = "quarantine"
)

// ErrAssignmentExpired сообщает, что запись уже назначена другому потребителю
var ErrAssignmentExpired = errors.New("назначение записи истекло")

// queueRepository читает очередь от имени одного потребителя и сохраняет исход исполнения
type queueRepository struct {
	client   *redis.Client
	consumer string
	ready    bool
	cursor   string
	minIdle  time.Duration
}

// newQueueRepository создаёт репозиторий потребителя с начальным курсором перехвата
func newQueueRepository(client *redis.Client, consumer string, minIdle time.Duration) *queueRepository {
	return &queueRepository{client: client, consumer: consumer, cursor: initialCursor, minIdle: minIdle}
}

// delivery связывает задачу с записью потока для подтверждения
type delivery struct {
	invalid   string
	messageID string
	task      task.Task
}

// next восстанавливает просроченное назначение или ждёт новую задачу
func (r *queueRepository) next(ctx context.Context) (*delivery, error) {
	if err := r.ensureGroup(ctx); err != nil {
		return nil, err
	}
	messages, err := r.claimStale(ctx)
	if err != nil {
		return nil, err
	}
	if len(messages) == 0 {
		if messages, err = r.readNew(ctx); err != nil || len(messages) == 0 {
			return nil, err
		}
	}
	return decodeDelivery(messages[0]), nil
}

// ensureGroup создаёт группу потребителей при первом обращении или после её потери
func (r *queueRepository) ensureGroup(ctx context.Context) error {
	if r.ready {
		return nil
	}
	err := r.client.XGroupCreateMkStream(ctx, taskStream, managerGroup, groupStartID).Err()
	if err != nil && !redis.HasErrorPrefix(err, busyGroupPrefix) {
		return fmt.Errorf("создание группы %s: %w", managerGroup, err)
	}
	r.ready = true
	return nil
}

// claimStale перехватывает назначение, простаивающее дольше minIdle
func (r *queueRepository) claimStale(ctx context.Context) ([]redis.XMessage, error) {
	messages, cursor, err := r.client.XAutoClaim(ctx, &redis.XAutoClaimArgs{
		Stream:   taskStream,
		Group:    managerGroup,
		Consumer: r.consumer,
		MinIdle:  r.minIdle,
		Start:    r.cursor,
		Count:    1,
	}).Result()
	if err != nil {
		if redis.HasErrorPrefix(err, noGroupPrefix) {
			r.ready = false
		}
		return nil, fmt.Errorf("перехват просроченных назначений: %w", err)
	}
	r.cursor = cursor
	return messages, nil
}

// readNew ждёт новую запись потока и возвращает пустой список по истечении ожидания
func (r *queueRepository) readNew(ctx context.Context) ([]redis.XMessage, error) {
	streams, err := r.client.XReadGroup(ctx, &redis.XReadGroupArgs{
		Group:    managerGroup,
		Consumer: r.consumer,
		Streams:  []string{taskStream, newMessagesID},
		Count:    1,
		Block:    readBlock,
	}).Result()
	if errors.Is(err, redis.Nil) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("чтение новых команд: %w", err)
	}
	return streams[0].Messages, nil
}

// decodeDelivery разбирает запись потока и помечает её некорректной при нарушении контракта
func decodeDelivery(msg redis.XMessage) *delivery {
	item := delivery{messageID: msg.ID}
	body, ok := msg.Values[taskField].(string)
	id, _ := msg.Values[idField].(string)
	decoded := ok && json.Unmarshal([]byte(body), &item.task) == nil
	validID := item.task.ID != "" && (id == "" || item.task.ID == id)
	if !decoded || !validID || item.task.Input == nil || item.task.Type == "" {
		item.invalid = invalidCommandMessage
		if id != "" {
			item.task.ID = id
		}
	}
	return &item
}

// transitionScript атомарно проверяет владельца и применяет именованную операцию
//
//go:embed transition.lua
var transitionScript string

// start регистрирует попытку исполнения
func (r *queueRepository) start(ctx context.Context, item *delivery) (int, error) {
	return r.transition(ctx, item, operationStart, task.StatusRunning, "", "")
}

// finish сохраняет исход или отправляет неопознанную запись в поток ошибок
func (r *queueRepository) finish(ctx context.Context, item *delivery, value outcome) error {
	operation, field, detail := operationFinish, task.ResultField, string(value.Result)
	if value.Status == task.StatusFailed {
		field, detail = task.ErrorField, value.Error
	}
	if item.task.ID == "" {
		operation = operationQuarantine
	}
	_, err := r.transition(ctx, item, operation, value.Status, field, detail)
	return err
}

// transition выполняет переход только для текущего назначения потребителю
func (r *queueRepository) transition(ctx context.Context, item *delivery, operation queueOperation,
	status task.Status, field, detail string) (int, error) {
	keys := []string{taskStream, task.KeyPrefix + item.task.ID, invalidStream}
	n, err := r.client.Eval(ctx, transitionScript, keys, managerGroup, item.messageID, r.consumer,
		string(operation), string(status), field, detail).Int()
	if err != nil {
		return 0, fmt.Errorf("операция %s для записи %s: %w", operation, item.messageID, err)
	}
	if n == 0 {
		return 0, fmt.Errorf("%w: %s", ErrAssignmentExpired, item.messageID)
	}
	return n, nil
}
