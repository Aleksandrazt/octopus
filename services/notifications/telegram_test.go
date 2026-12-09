package main

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// testToken задаёт токен бота, который не должен попадать в текст ошибки
const testToken = "secret-token"

// TestTelegramSenderErrors проверяет ожидаемые ошибки адаптера и сохранение их причины
func TestTelegramSenderErrors(t *testing.T) {
	for _, test := range []struct {
		name            string
		token           string
		code            int
		body            string
		wantErr         error
		wantDecodeCause bool
	}{
		{"не настроен", "", http.StatusOK, `{"ok":true}`, ErrTelegramNotConfigured, false},
		{"HTTP-ошибка", testToken, http.StatusBadGateway, "", ErrTelegramRejected, false},
		{"отказ в ответе", testToken, http.StatusOK, `{"ok":false}`, ErrTelegramRejected, false},
		{"повреждённый ответ", testToken, http.StatusOK, `{"ok":`, nil, true},
		{"успех", testToken, http.StatusOK, `{"ok":true}`, nil, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(test.code)
				_, _ = io.WriteString(w, test.body)
			}))
			defer server.Close()
			sender := telegramSender{client: server.Client(), baseURL: server.URL, token: test.token, chatID: "1"}
			err := sender.send(context.Background(), "текст")
			if test.wantDecodeCause {
				if !errors.Is(err, io.ErrUnexpectedEOF) {
					t.Fatalf("потеряна причина ошибки разбора: %v", err)
				}
				return
			}
			if !errors.Is(err, test.wantErr) {
				t.Fatalf("получено %v, ожидалось %v", err, test.wantErr)
			}
		})
	}
}

// TestTelegramSenderHidesToken проверяет, что ошибка недоступности не раскрывает токен бота
func TestTelegramSenderHidesToken(t *testing.T) {
	server := httptest.NewServer(http.NotFoundHandler())
	baseURL := server.URL
	server.Close()
	sender := telegramSender{client: server.Client(), baseURL: baseURL, token: testToken, chatID: "1"}
	err := sender.send(context.Background(), "текст")
	if err == nil {
		t.Fatal("ожидалась ошибка недоступности Telegram")
	}
	if strings.Contains(err.Error(), testToken) {
		t.Fatalf("токен попал в текст ошибки: %v", err)
	}
}
