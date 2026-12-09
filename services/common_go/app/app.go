// Пакет app связывает запуск сервиса с HTTP-сервером и системными сигналами
package app

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"

	"conductor/common-go/health"
	"conductor/common-go/httpserver"
)

// Routes регистрирует дополнительные маршруты сервиса
type Routes func(mux *http.ServeMux)

// Launch обслуживает сигналы до завершения сервиса и завершает процесс при ошибке
func Launch(name string, run func(context.Context) error) {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	err := run(ctx)
	stop()
	if err != nil {
		slog.Error("Ошибка сервиса", "service", name, "error", err)
		os.Exit(1)
	}
}

// RunOnPort обслуживает проверку состояния и переданные маршруты на заданном порту
// и интерфейсе из HostVariable
func RunOnPort(ctx context.Context, name, port string, routes ...Routes) error {
	mux := http.NewServeMux()
	mux.HandleFunc(health.Path, health.Handler(name))
	for _, register := range routes {
		register(mux)
	}
	return httpserver.Run(ctx, name, ListenAddress(port), mux)
}
