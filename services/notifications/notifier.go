package main

import (
	"context"
	"errors"
	"fmt"
	"strings"
)

// workflowStatus задаёт состояние запуска разработки в Workflow
type workflowStatus string

const (
	// statusWaitingForInput означает, что запуск ждёт ручной проверки
	statusWaitingForInput workflowStatus = "waiting_for_input"
	// statusSucceeded означает успешное завершение запуска
	statusSucceeded workflowStatus = "succeeded"
	// statusFailed означает завершение запуска с ошибкой
	statusFailed workflowStatus = "failed"
	// statusCancelled означает отмену запуска
	statusCancelled workflowStatus = "cancelled"
)

// runsPath задаёт путь страницы запуска в публичном адресе gateway
const runsPath = "/runs/"

// developmentMessages сопоставляет состояния Workflow с текстом уведомлений
var developmentMessages = map[workflowStatus]string{
	statusWaitingForInput: "Разработка ожидает ручной проверки.",
	statusSucceeded:       "Разработка завершена, черновики готовы.",
	statusFailed:          "Запуск разработки завершился ошибкой.",
	statusCancelled:       "Запуск разработки отменён.",
}

// ErrUnknownStatus сообщает о состоянии Workflow, для которого нет уведомления
var ErrUnknownStatus = errors.New("неизвестное состояние разработки")

// textSender доставляет сообщение в настроенный канал
type textSender interface {
	send(context.Context, string) error
}

// developmentEvent описывает проверенное событие запуска разработки
type developmentEvent struct {
	runID  string
	status workflowStatus
}

// notifier формирует текст уведомления о запуске и передаёт его в канал доставки
type notifier struct {
	sender     textSender
	gatewayURL string
}

// newNotifier создаёт сервис уведомлений с каналом доставки и публичным адресом gateway
func newNotifier(sender textSender, gatewayURL string) notifier {
	return notifier{sender: sender, gatewayURL: strings.TrimRight(gatewayURL, "/")}
}

// notify отправляет уведомление о смене состояния запуска
func (n notifier) notify(ctx context.Context, event developmentEvent) error {
	message, err := n.message(event)
	if err != nil {
		return err
	}
	if err := n.sender.send(ctx, message); err != nil {
		return fmt.Errorf("доставка уведомления о запуске %s: %w", event.runID, err)
	}
	return nil
}

// message собирает текст уведомления со ссылкой на запуск
func (n notifier) message(event developmentEvent) (string, error) {
	text, known := developmentMessages[event.status]
	if !known {
		return "", fmt.Errorf("%w: %q", ErrUnknownStatus, event.status)
	}
	text += "\nЗапуск " + event.runID
	if n.gatewayURL != "" {
		text += "\n" + n.gatewayURL + runsPath + event.runID
	}
	return text, nil
}
