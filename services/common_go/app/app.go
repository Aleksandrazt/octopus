// Package app связывает запуск сервиса с HTTP-сервером и системными сигналами.
package app

import (
	"conductor/common-go/health"
	"conductor/common-go/httpserver"
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
)

// Main запускает сервис и завершает процесс при ошибке.
func Main(name, defaultPort string) {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := Run(ctx, name, defaultPort); err != nil {
		log.Printf("%s failed: %v", name, err)
		os.Exit(1)
	}
}

// Run обслуживает проверку состояния до отмены контекста.
func Run(ctx context.Context, name, defaultPort string) error {
	port := os.Getenv("PORT")
	if port == "" {
		port = defaultPort
	}
	mux := http.NewServeMux()
	mux.HandleFunc(health.Path, health.Handler(name))
	return httpserver.Run(ctx, name, port, mux)
}
