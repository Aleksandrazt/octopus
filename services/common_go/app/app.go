// Пакет app связывает запуск сервиса с HTTP-сервером и системными сигналами
package app

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"

	"octopus/common-go/health"
	"octopus/common-go/httpserver"
	"octopus/common-go/monitoring"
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
	return httpserver.Run(ctx, name, ListenAddress(port), newMux(name, routes))
}

// RunMonitored обслуживает то же, что RunOnPort, а также маршруты наблюдения
// /monitoring и /monitoring/log, и записывает каждый запрос в журнал сервиса
func RunMonitored(ctx context.Context, journal *monitoring.Journal, port string, routes ...Routes) error {
	mux := newMux(journal.Service(), routes)
	monitoring.Register(mux, journal)
	return httpserver.Run(ctx, journal.Service(), ListenAddress(port), monitoring.Middleware(journal, mux))
}

// StartJournal создаёт журнал сервиса и направляет в него события slog, сохраняя вывод в stderr
func StartJournal(name string) *monitoring.Journal {
	journal := monitoring.NewJournal(name)
	// Новый текстовый обработчик вместо стандартного: обёртка стандартного после SetDefault
	// зациклила бы вывод через пакет log
	slog.SetDefault(slog.New(monitoring.NewLogHandler(slog.NewTextHandler(os.Stderr, nil), journal)))
	return journal
}

// newMux собирает маршрутизатор с проверкой состояния и маршрутами сервиса
func newMux(name string, routes []Routes) *http.ServeMux {
	mux := http.NewServeMux()
	mux.HandleFunc(health.Path, health.Handler(name))
	for _, register := range routes {
		register(mux)
	}
	return mux
}
