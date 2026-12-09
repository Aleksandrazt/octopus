package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"time"
)

// telegramAPIURL задаёт адрес Telegram Bot API
const telegramAPIURL = "https://api.telegram.org"

// telegramClientTimeout ограничивает время одного запроса к Telegram
const telegramClientTimeout = 4 * time.Second

var (
	// ErrTelegramNotConfigured сообщает, что токен бота или чат не заданы
	ErrTelegramNotConfigured = errors.New("Telegram не настроен")
	// ErrTelegramRejected сообщает, что Telegram не принял сообщение
	ErrTelegramRejected = errors.New("Telegram отклонил уведомление")
)

// telegramMessage описывает тело запроса sendMessage
type telegramMessage struct {
	ChatID string `json:"chat_id"`
	Text   string `json:"text"`
}

// telegramResult описывает признак успеха в ответе Telegram
type telegramResult struct {
	OK bool `json:"ok"`
}

// telegramSender отправляет сообщение через Telegram Bot API
type telegramSender struct {
	client  *http.Client
	baseURL string
	token   string
	chatID  string
}

// newTelegramClient создаёт HTTP-клиент Telegram без следования перенаправлениям
func newTelegramClient() *http.Client {
	return &http.Client{
		Timeout: telegramClientTimeout,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
}

// send отправляет простой текст и возвращает ошибку при отказе Telegram
func (t telegramSender) send(ctx context.Context, message string) error {
	if t.token == "" || t.chatID == "" {
		return ErrTelegramNotConfigured
	}
	payload, err := json.Marshal(telegramMessage{ChatID: t.chatID, Text: message})
	if err != nil {
		return fmt.Errorf("сериализация сообщения Telegram: %w", err)
	}
	endpoint := t.baseURL + "/bot" + t.token + "/sendMessage"
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return fmt.Errorf("формирование запроса Telegram: %w", withoutURL(err))
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := t.client.Do(request)
	if err != nil {
		return fmt.Errorf("Telegram недоступен: %w", withoutURL(err))
	}
	defer response.Body.Close()
	return checkTelegramResponse(response)
}

// checkTelegramResponse проверяет HTTP-статус и признак успеха в ответе Telegram
func checkTelegramResponse(response *http.Response) error {
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("%w: HTTP %d", ErrTelegramRejected, response.StatusCode)
	}
	var result telegramResult
	if err := json.NewDecoder(response.Body).Decode(&result); err != nil {
		return fmt.Errorf("разбор ответа Telegram: %w", err)
	}
	if !result.OK {
		return ErrTelegramRejected
	}
	return nil
}

// withoutURL убирает из ошибки адрес запроса, потому что в нём содержится токен бота
func withoutURL(err error) error {
	var urlErr *url.Error
	if errors.As(err, &urlErr) {
		return urlErr.Err
	}
	return err
}
