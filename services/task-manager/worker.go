package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"

	"conductor/common-go/task"
)

// outcome содержит проверенный исход одной попытки
type outcome struct {
	Status task.Status
	Result json.RawMessage
	Error  string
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
	timeout := w.timeout
	if w.claudeTimeout > 0 && task.UsesClaude(command.Type) {
		timeout = w.claudeTimeout
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	payload, err := json.Marshal(command)
	if err != nil {
		return outcome{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, w.url+"/execute", bytes.NewReader(payload))
	if err != nil {
		return outcome{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	response, err := w.client.Do(req)
	if err != nil {
		return outcome{}, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return outcome{}, fmt.Errorf("воркер вернул HTTP %d", response.StatusCode)
	}
	body, err := io.ReadAll(response.Body)
	if err != nil {
		return outcome{}, err
	}
	var value outcome
	if err := json.Unmarshal(body, &value); err != nil {
		return outcome{}, err
	}
	switch {
	case value.Status == task.StatusSucceeded && value.Result != nil:
	case value.Status == task.StatusFailed && value.Error != "":
	default:
		return outcome{}, fmt.Errorf("некорректный исход задачи %s", command.ID)
	}
	return value, nil
}
