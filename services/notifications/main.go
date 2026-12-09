// Команда запускает сервис уведомлений
package main

import (
	"context"
	"net/http"
	"time"

	"conductor/common-go/app"
	"conductor/common-go/health"
	"conductor/common-go/httpserver"
)

// main запускает сервис уведомлений
func main() {
	app.Launch("notifications", run)
}

// run настраивает маршруты проверки состояния и доставки событий
func run(ctx context.Context) error {
	cfg := loadConfig()
	client := &http.Client{
		Timeout: 4 * time.Second,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	defer client.CloseIdleConnections()
	sender := telegramSender{
		client: client,
		token:  cfg.telegramToken,
		chatID: cfg.telegramChatID,
	}
	mux := http.NewServeMux()
	mux.HandleFunc(health.Path, health.Handler("notifications"))
	mux.HandleFunc("POST /development/events", developmentEvents(sender, cfg.gatewayURL))
	return httpserver.Run(ctx, "notifications", cfg.port, mux)
}
