package main

import (
	"context"
	"os"
	"testing"
	"time"

	"conductor/common-go/task"
	"github.com/redis/go-redis/v9"
)

// TestQueueRepositoryTransitions проверяет атомарную фиксацию и смену владельца в Redis
func TestQueueRepositoryTransitions(t *testing.T) {
	addr := os.Getenv("REDIS_QUEUE_TEST_ADDR")
	if addr == "" {
		t.Skip("Требуется изолированный Redis в REDIS_QUEUE_TEST_ADDR")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	client := redis.NewClient(&redis.Options{Addr: addr, ContextTimeoutEnabled: true})
	defer client.Close()
	if n, err := client.DBSize(ctx).Result(); err != nil || n != 0 {
		t.Fatalf("требуется пустая тестовая база Redis: %d, %v", n, err)
	}
	producerPayload := `{"id":"fixture","type":"echo","input":{}}`
	if err := client.XAdd(ctx, &redis.XAddArgs{Stream: taskStream, Values: map[string]any{"task": producerPayload}}).Err(); err != nil {
		t.Fatal(err)
	}
	first := &queueRepository{client: client, consumer: "first", cursor: "0-0"}
	item, err := first.next(ctx)
	if err != nil || item == nil {
		t.Fatalf("не получена команда: %v", err)
	}
	if n, err := first.start(ctx, item); err != nil || n != 1 {
		t.Fatalf("не зарегистрирована первая попытка: %d, %v", n, err)
	}
	second := &queueRepository{client: client, consumer: "second", cursor: "0-0"}
	claimed, err := second.next(ctx)
	if err != nil || claimed == nil || claimed.messageID != item.messageID {
		t.Fatalf("команда не перешла ко второму диспетчеру: %v", err)
	}
	value := outcome{Status: task.StatusSucceeded, Result: []byte(`{"ok":true}`)}
	if err := first.finish(ctx, item, value); err == nil {
		t.Fatal("устаревший владелец смог подтвердить команду")
	}
	if n, err := second.start(ctx, claimed); err != nil || n != 2 {
		t.Fatalf("не зарегистрирована повторная попытка: %d, %v", n, err)
	}
	if err := second.finish(ctx, claimed, value); err != nil {
		t.Fatal(err)
	}
	state, err := client.HGetAll(ctx, task.KeyPrefix+"fixture").Result()
	if err != nil || state["status"] != string(task.StatusSucceeded) || state["result"] != string(value.Result) || state["attempts"] != "2" {
		t.Fatalf("неверное сохранённое состояние: %v, %v", state, err)
	}
	if pending, err := client.XPending(ctx, taskStream, managerGroup).Result(); err != nil || pending.Count != 0 {
		t.Fatalf("после записи результата осталась ожидающая команда: %v, %v", pending, err)
	}
	if err := client.XAdd(ctx, &redis.XAddArgs{Stream: taskStream, Values: map[string]any{"task": "broken"}}).Err(); err != nil {
		t.Fatal(err)
	}
	invalid, err := second.next(ctx)
	if err != nil || invalid == nil || invalid.invalid == "" {
		t.Fatalf("повреждённая команда не распознана: %v", err)
	}
	if err := second.finish(ctx, invalid, outcome{Status: task.StatusFailed, Error: invalid.invalid}); err != nil {
		t.Fatal(err)
	}
	if messages, err := client.XRange(ctx, taskStream+":invalid", "-", "+").Result(); err != nil || len(messages) != 1 {
		t.Fatalf("повреждённое сообщение отсутствует в журнале: %v, %v", messages, err)
	}
}
