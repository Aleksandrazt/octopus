package main

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"octopus/common-go/task"
)

// fakeQueue записывает итог тестовой доставки
type fakeQueue struct {
	taskQueue
	attempts       int
	final          outcome
	finishDeadline time.Time
	hasDeadline    bool
}

// start возвращает заданное число попыток
func (q *fakeQueue) start(context.Context, *delivery) (int, error) { return q.attempts, nil }

// finish сохраняет исход для проверки
func (q *fakeQueue) finish(ctx context.Context, _ *delivery, o outcome) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	q.finishDeadline, q.hasDeadline = ctx.Deadline()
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
	if !q.hasDeadline || time.Until(q.finishDeadline) > finishTimeout {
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
	for _, tc := range []struct {
		name       string
		attempts   int
		wantRetry  bool
		wantStatus task.Status
	}{
		{"первая попытка", 1, true, ""},
		{"предпоследняя попытка", maxAttempts - 1, true, ""},
		{"последняя попытка", maxAttempts, false, task.StatusFailed},
		{"попытки исчерпаны", maxAttempts + 1, false, task.StatusFailed},
	} {
		t.Run(tc.name, func(t *testing.T) {
			q := &fakeQueue{attempts: tc.attempts}
			err := runTask(context.Background(), q, brokenWorker{}, &delivery{})
			if gotRetry := err != nil; gotRetry != tc.wantRetry {
				t.Fatalf("повторная доставка: получено %v (%v), ожидалось %v", gotRetry, err, tc.wantRetry)
			}
			if q.final.Status != tc.wantStatus {
				t.Fatalf("исход: получено %q, ожидалось %q", q.final.Status, tc.wantStatus)
			}
		})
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

// TestWorkerReadsWireFormat проверяет перевод ответа воркера в исход попытки
func TestWorkerReadsWireFormat(t *testing.T) {
	for _, tc := range []struct {
		name string
		body string
		want outcome
	}{
		{"успех", `{"status":"succeeded","result":{"ok":true}}`, outcome{Status: task.StatusSucceeded, Result: []byte(`{"ok":true}`)}},
		{"ошибка", `{"status":"failed","error":"сбой"}`, outcome{Status: task.StatusFailed, Error: "сбой"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != executePath {
					t.Errorf("путь: получено %q, ожидалось %q", r.URL.Path, executePath)
				}
				_, _ = io.WriteString(w, tc.body)
			}))
			defer server.Close()
			got, err := (httpWorker{client: server.Client(), url: server.URL, timeout: time.Second}).execute(context.Background(), task.Task{})
			if err != nil {
				t.Fatal(err)
			}
			if got.Status != tc.want.Status || string(got.Result) != string(tc.want.Result) || got.Error != tc.want.Error {
				t.Fatalf("получено %+v, ожидалось %+v", got, tc.want)
			}
		})
	}
}

// TestWorkerSendsToken проверяет заголовок Authorization с токеном и без него
func TestWorkerSendsToken(t *testing.T) {
	for _, tc := range []struct {
		name  string
		token string
		want  string
	}{
		{"с токеном", "secret", "Bearer secret"},
		{"без токена", "", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if got := r.Header.Get("Authorization"); got != tc.want {
					t.Errorf("Authorization: получено %q, ожидалось %q", got, tc.want)
				}
				_, _ = io.WriteString(w, `{"status":"succeeded","result":{}}`)
			}))
			defer server.Close()
			worker := httpWorker{client: server.Client(), url: server.URL, token: tc.token, timeout: time.Second}
			if _, err := worker.execute(context.Background(), task.Task{}); err != nil {
				t.Fatal(err)
			}
		})
	}
}
