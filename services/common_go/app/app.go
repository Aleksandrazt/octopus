// Пакет app связывает запуск сервиса с HTTP-сервером и системными сигналами
package app

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"

	"conductor/common-go/health"
	"conductor/common-go/httpserver"
)

// Main запускает сервис и завершает процесс при ошибке.
func Main(name, defaultPort string) {
	Launch(name, func(ctx context.Context) error { return Run(ctx, name, defaultPort) })
}

// Launch обслуживает сигналы до завершения сервиса
func Launch(name string, run func(context.Context) error) {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	err := run(ctx)
	stop()
	if err != nil {
		log.Printf("Ошибка сервиса %s: %v", name, err)
		os.Exit(1)
	}
}

// Run обслуживает проверку состояния до отмены контекста.
func Run(ctx context.Context, name, defaultPort string) error {
	return RunOnPort(ctx, name, LoadPort(defaultPort))
}

// RunOnPort обслуживает проверку состояния на переданном порту
func RunOnPort(ctx context.Context, name, port string) error {
	mux := http.NewServeMux()
	mux.HandleFunc(health.Path, health.Handler(name))
	return httpserver.Run(ctx, name, port, mux)
}
