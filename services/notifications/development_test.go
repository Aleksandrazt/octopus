package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// recordedSender сохраняет текст события для проверки
type recordedSender struct {
	message string
	err     error
}

// send запоминает переданный текст и возвращает заданную ошибку
func (s *recordedSender) send(_ context.Context, message string) error {
	s.message = message
	return s.err
}

// TestDevelopmentEvents проверяет формат уведомления и ответы на некорректные события
func TestDevelopmentEvents(t *testing.T) {
	runID := "70cd56cf-a1b2-48ee-aace-521f58f54905"
	for _, test := range []struct {
		name     string
		runID    string
		status   string
		sendErr  error
		wantCode int
		wantSent bool
	}{
		{"известный статус", runID, "waiting_for_input", nil, http.StatusNoContent, true},
		{"неизвестный статус", runID, "unknown", nil, http.StatusBadRequest, false},
		{"некорректный UUID", "not-a-uuid", "succeeded", nil, http.StatusBadRequest, false},
		{"канал недоступен", runID, "failed", errors.New("сбой канала"), http.StatusServiceUnavailable, true},
	} {
		t.Run(test.name, func(t *testing.T) {
			sender := &recordedSender{err: test.sendErr}
			handler := developmentEvents(newNotifier(sender, "http://gateway:8000/"))
			body := `{"run_id":"` + test.runID + `","status":"` + test.status + `"}`
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/development/events", strings.NewReader(body)))
			if response.Code != test.wantCode {
				t.Fatalf("получен HTTP %d, ожидался %d", response.Code, test.wantCode)
			}
			if sent := sender.message != ""; sent != test.wantSent {
				t.Fatalf("отправка: получено %v, ожидалось %v", sent, test.wantSent)
			}
			if test.wantSent && !strings.Contains(sender.message, "http://gateway:8000/runs/"+test.runID) {
				t.Fatalf("в уведомлении нет ссылки на запуск: %q", sender.message)
			}
		})
	}
}
