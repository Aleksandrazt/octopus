package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"

	"conductor/common-go/task"
)

// executePath задаёт путь исполнения команды на воркере
const executePath = "/execute"

// ErrInvalidOutcome сообщает, что воркер вернул исход, не соответствующий контракту
var ErrInvalidOutcome = errors.New("некорректный исход задачи")

// outcome содержит проверенный исход одной попытки
type outcome struct {
	Status task.Status
	Result json.RawMessage
	Error  string
}

// workerResponse описывает ответ воркера на проводе
type workerResponse struct {
	Status task.Status     `json:"status"`
	Result json.RawMessage `json:"result"`
	Error  string          `json:"error"`
}

// toOutcome проверяет ответ воркера и переводит его в исход попытки
func (r workerResponse) toOutcome(taskID string) (outcome, error) {
	switch {
	case r.Status == task.StatusSucceeded && r.Result != nil:
	case r.Status == task.StatusFailed && r.Error != "":
	default:
		return outcome{}, fmt.Errorf("%w %s: состояние %q", ErrInvalidOutcome, taskID, r.Status)
	}
	return outcome{Status: r.Status, Result: r.Result, Error: r.Error}, nil
}

// httpWorker исполняет команду на заданном HTTP-воркере
type httpWorker struct {
	client        *http.Client
	url           string
	timeout       time.Duration
	claudeTimeout time.Duration
}

// execute отправляет команду и проверяет ответ воркера
func (w httpWorker) execute(ctx context.Context, command task.Task) (outcome, error) {
	ctx, cancel := context.WithTimeout(ctx, w.timeoutFor(command.Type))
	defer cancel()
	body, err := w.post(ctx, command)
	if err != nil {
		return outcome{}, err
	}
	var response workerResponse
	if err := json.Unmarshal(body, &response); err != nil {
		return outcome{}, fmt.Errorf("разбор ответа воркера %s: %w", w.url, err)
	}
	return response.toOutcome(command.ID)
}

// timeoutFor выбирает бюджет запроса по типу команды
func (w httpWorker) timeoutFor(kind string) time.Duration {
	if w.claudeTimeout > 0 && task.UsesClaude(kind) {
		return w.claudeTimeout
	}
	return w.timeout
}

// post отправляет команду воркеру и возвращает тело успешного HTTP-ответа
func (w httpWorker) post(ctx context.Context, command task.Task) ([]byte, error) {
	payload, err := json.Marshal(command)
	if err != nil {
		return nil, fmt.Errorf("сериализация задачи %s: %w", command.ID, err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, w.url+executePath, bytes.NewReader(payload))
	if err != nil {
		return nil, fmt.Errorf("формирование запроса к воркеру %s: %w", w.url, err)
	}
	req.Header.Set("Content-Type", "application/json")
	response, err := w.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("запрос к воркеру: %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("воркер %s вернул HTTP %d", w.url, response.StatusCode)
	}
	body, err := io.ReadAll(response.Body)
	if err != nil {
		return nil, fmt.Errorf("чтение ответа воркера %s: %w", w.url, err)
	}
	return body, nil
}
