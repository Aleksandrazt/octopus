package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// recordedSender сохраняет текст события для проверки
type recordedSender struct {
	message string
}

// send запоминает переданный текст
func (s *recordedSender) send(_ context.Context, message string) error {
	s.message = message
	return nil
}

// TestDevelopmentEvents проверяет формат уведомления и отклонение неизвестного статуса
func TestDevelopmentEvents(t *testing.T) {
	sender := &recordedSender{}
	handler := developmentEvents(sender, "http://gateway:8000/")
	runID := "70cd56cf-a1b2-48ee-aace-521f58f54905"
	for _, test := range []struct {
		status string
		code   int
	}{
		{"waiting_for_input", http.StatusNoContent},
		{"unknown", http.StatusBadRequest},
	} {
		sender.message = ""
		body := `{"run_id":"` + runID + `","status":"` + test.status + `"}`
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/development/events", strings.NewReader(body)))
		if response.Code != test.code {
			t.Fatalf("статус %s: получен HTTP %d, ожидался %d", test.status, response.Code, test.code)
		}
		if test.code == http.StatusNoContent && !strings.Contains(sender.message, "http://gateway:8000/runs/"+runID) {
			t.Fatalf("в уведомлении нет ссылки на запуск: %q", sender.message)
		}
		if test.code == http.StatusBadRequest && sender.message != "" {
			t.Fatal("событие с неизвестным статусом отправлено")
		}
	}
}
