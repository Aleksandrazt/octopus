package main

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"conductor/common-go/task"
)

// fakeQueue записывает итог тестовой доставки
type fakeQueue struct {
	taskQueue
	attempts int
	final    outcome
}

// start возвращает заданное число попыток
func (q *fakeQueue) start(context.Context, *delivery) (int, error) { return q.attempts, nil }

// finish сохраняет исход для проверки
func (q *fakeQueue) finish(_ context.Context, _ *delivery, o outcome) error { q.final = o; return nil }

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
			_, err := (httpWorker{server.Client(), server.URL}).execute(context.Background(), task.Task{})
			if err == nil {
				t.Fatal("ожидалась ошибка обработки ответа")
			}
		})
	}
}
