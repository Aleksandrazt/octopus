package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"
)

// runIDPattern проверяет канонический UUID ссылки на запуск
var runIDPattern = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// developmentMessages сопоставляет состояния Workflow с текстом уведомлений
var developmentMessages = map[string]string{
	"waiting_for_input": "Разработка ожидает ручной проверки.",
	"succeeded":         "Разработка завершена, черновики готовы.",
	"failed":            "Запуск разработки завершился ошибкой.",
	"cancelled":         "Запуск разработки отменён.",
}

// textSender доставляет сообщение в настроенный канал
type textSender interface {
	send(context.Context, string) error
}

// developmentEvents принимает события Workflow и формирует текст по статусу
func developmentEvents(sender textSender, gatewayURL string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var event struct {
			RunID  string `json:"run_id"`
			Status string `json:"status"`
		}
		r.Body = http.MaxBytesReader(w, r.Body, 1024)
		if err := json.NewDecoder(r.Body).Decode(&event); err != nil || !runIDPattern.MatchString(event.RunID) {
			http.Error(w, "Некорректное событие разработки", http.StatusBadRequest)
			return
		}
		message, valid := developmentMessages[event.Status]
		if !valid {
			http.Error(w, "Неизвестное состояние разработки", http.StatusBadRequest)
			return
		}
		message += "\nЗапуск " + event.RunID
		if gatewayURL != "" {
			message += "\n" + strings.TrimRight(gatewayURL, "/") + "/runs/" + event.RunID
		}
		if err := sender.send(r.Context(), message); err != nil {
			http.Error(w, "Уведомление не доставлено", http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// telegramSender отправляет сообщение через Telegram Bot API
type telegramSender struct {
	client *http.Client
	token  string
	chatID string
}

// send отправляет простой текст и возвращает ошибку при отказе Telegram
func (t telegramSender) send(ctx context.Context, message string) error {
	if t.token == "" || t.chatID == "" {
		return errors.New("Telegram не настроен")
	}
	payload, err := json.Marshal(map[string]string{"chat_id": t.chatID, "text": message})
	if err != nil {
		return err
	}
	url := fmt.Sprintf("https://api.telegram.org/bot%s/sendMessage", t.token)
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(payload))
	if err != nil {
		return errors.New("не удалось сформировать запрос Telegram")
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := t.client.Do(request)
	if err != nil {
		return errors.New("Telegram недоступен")
	}
	defer response.Body.Close()
	var result struct {
		OK bool `json:"ok"`
	}
	if response.StatusCode != http.StatusOK || json.NewDecoder(response.Body).Decode(&result) != nil || !result.OK {
		return errors.New("Telegram отклонил уведомление")
	}
	return nil
}
