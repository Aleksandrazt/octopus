package main

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"conductor/common-go/task"
)

// fakeQueue записывает итог тестовой доставки
type fakeQueue struct {
	taskQueue
	attempts  int
	final     outcome
	finishCtx context.Context
}

// start возвращает заданное число попыток
func (q *fakeQueue) start(context.Context, *delivery) (int, error) { return q.attempts, nil }

// finish сохраняет исход для проверки
func (q *fakeQueue) finish(ctx context.Context, _ *delivery, o outcome) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	q.finishCtx = ctx
	q.final = o
	return nil
}

// shutdownWorker завершает команду одновременно с сигналом остановки
type shutdownWorker struct {
	cancel context.CancelFunc
}

// execute отменяет цикл диспетчеризации и возвращает готовый результат
func (w shutdownWorker) execute(context.Context, task.Task) (outcome, error) {
	w.cancel()
	return outcome{Status: task.StatusSucceeded, Result: []byte("null")}, nil
}

// TestCompletedTaskIsAcknowledgedAfterCancellation проверяет дедлайн фиксации после остановки
func TestCompletedTaskIsAcknowledgedAfterCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	q := &fakeQueue{attempts: 1}
	if err := runTask(ctx, q, shutdownWorker{cancel}, &delivery{}); err != nil {
		t.Fatal(err)
	}
	if q.final.Status != task.StatusSucceeded {
		t.Fatalf("результат не сохранён: %+v", q.final)
	}
	if deadline, ok := q.finishCtx.Deadline(); !ok || time.Until(deadline) > finishTimeout {
		t.Fatal("подтверждение не ограничено по времени")
	}
}

// brokenWorker воспроизводит ошибку исполнения
type brokenWorker struct{}

// execute сообщает об ошибке воркера
func (brokenWorker) execute(context.Context, task.Task) (outcome, error) {
	return outcome{}, errors.New("ошибка воркера")
}

// TestRetryLimit проверяет переход от повторной доставки к окончательной ошибке
func TestRetryLimit(t *testing.T) {
	for attempt := 1; attempt <= maxAttempts; attempt++ {
		q := &fakeQueue{attempts: attempt}
		err := runTask(context.Background(), q, brokenWorker{}, &delivery{})
		if attempt < maxAttempts && (err == nil || q.final.Status != "") {
			t.Fatalf("попытка %d: ожидалась повторная доставка", attempt)
		}
		if attempt == maxAttempts && (err != nil || q.final.Status != task.StatusFailed) {
			t.Fatalf("отсутствует окончательная ошибка: %v", err)
		}
	}
}

// TestWorkerRejectsInvalidResponses проверяет транспортные ошибки и повреждённые ответы
func TestWorkerRejectsInvalidResponses(t *testing.T) {
	for _, tc := range []struct {
		name string
		code int
		body string
	}{
		{"ошибка HTTP", 503, ""}, {"повреждённый JSON", 200, "{"}, {"лишний JSON", 200, `{"status":"succeeded","result":1}{}`},
		{"неверный исход", 200, `{"status":"running"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(tc.code)
				_, _ = io.WriteString(w, tc.body)
			}))
			defer server.Close()
			_, err := (httpWorker{client: server.Client(), url: server.URL, timeout: time.Second}).execute(context.Background(), task.Task{})
			if err == nil {
				t.Fatal("ожидалась ошибка обработки ответа")
			}
		})
	}
}
