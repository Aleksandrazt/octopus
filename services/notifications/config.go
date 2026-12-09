package main

import (
	"os"

	"conductor/common-go/app"
)

// defaultPort задаёт порт сервиса уведомлений по умолчанию
const defaultPort = "8081"

// config содержит адрес и параметры доставки уведомлений
type config struct {
	port           string
	telegramToken  string
	telegramChatID string
	gatewayURL     string
}

// loadConfig считывает конфигурацию при запуске сервиса
func loadConfig() config {
	return config{
		port:           app.LoadPort(defaultPort),
		telegramToken:  os.Getenv("TELEGRAM_BOT_TOKEN"),
		telegramChatID: os.Getenv("TELEGRAM_CHAT_ID"),
		gatewayURL:     os.Getenv("GATEWAY_PUBLIC_URL"),
	}
}
