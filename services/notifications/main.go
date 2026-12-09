// Команда запускает сервис уведомлений
package main

import (
	"context"
	"net/http"

	"conductor/common-go/app"
)

// serviceName задаёт имя сервиса в логах и проверке состояния
const serviceName = "notifications"

// main запускает сервис уведомлений
func main() {
	app.Launch(serviceName, run)
}

// run собирает зависимости и обслуживает проверку состояния и доставку событий
func run(ctx context.Context) error {
	cfg := loadConfig()
	client := newTelegramClient()
	defer client.CloseIdleConnections()
	sender := telegramSender{
		client:  client,
		baseURL: telegramAPIURL,
		token:   cfg.telegramToken,
		chatID:  cfg.telegramChatID,
	}
	events := developmentEvents(newNotifier(sender, cfg.gatewayURL))
	return app.RunOnPort(ctx, serviceName, cfg.port, func(mux *http.ServeMux) {
		mux.HandleFunc(developmentEventsRoute, events)
	})
}
