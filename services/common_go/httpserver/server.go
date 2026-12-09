// Пакет httpserver предоставляет запуск и плавную остановку HTTP-сервера
package httpserver

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"time"
)

const (
	// readHeaderTimeout ограничивает чтение заголовков запроса
	readHeaderTimeout = 5 * time.Second
	// readTimeout ограничивает чтение всего запроса
	readTimeout = 10 * time.Second
	// writeTimeout ограничивает запись ответа
	writeTimeout = 10 * time.Second
	// idleTimeout ограничивает простой соединения keep-alive
	idleTimeout = 60 * time.Second
	// ShutdownTimeout задаёт срок завершения активных запросов при остановке
	ShutdownTimeout = 10 * time.Second
)

// Run запускает HTTP-сервер на адресе host:port и ожидает ошибки или отмены контекста;
// при остановке активным запросам даётся ShutdownTimeout на завершение
func Run(
	ctx context.Context,
	serviceName, address string,
	handler http.Handler,
) error {
	server := &http.Server{
		Addr:              address,
		Handler:           handler,
		ReadHeaderTimeout: readHeaderTimeout,
		ReadTimeout:       readTimeout,
		WriteTimeout:      writeTimeout,
		IdleTimeout:       idleTimeout,
	}

	serverErr := make(chan error, 1)

	go func() {
		slog.InfoContext(ctx, "HTTP-сервер запускается", "service", serviceName, "address", address)
		serverErr <- server.ListenAndServe()
	}()

	select {
	case err := <-serverErr:
		return fmt.Errorf("serve HTTP: %w", err)

	case <-ctx.Done():
	}

	slog.Info("HTTP-сервер завершает работу", "service", serviceName)

	if err := shutdown(server, serviceName); err != nil {
		return err
	}

	if err := <-serverErr; err != nil &&
		!errors.Is(err, http.ErrServerClosed) {
		return fmt.Errorf("serve HTTP: %w", err)
	}

	return nil
}

// shutdown ждёт завершения активных запросов и закрывает соединения по истечении срока
func shutdown(server *http.Server, serviceName string) error {
	shutdownCtx, cancel := context.WithTimeout(context.Background(), ShutdownTimeout)
	defer cancel()

	if err := server.Shutdown(shutdownCtx); err != nil {
		// Срок истёк или произошла другая ошибка: оставшиеся соединения закрываются принудительно,
		// чтобы остановка сервиса не зависела от клиентов
		if closeErr := server.Close(); closeErr != nil {
			slog.Error("Ошибка закрытия HTTP-сервера", "service", serviceName, "error", closeErr)
		}
		return fmt.Errorf("shutdown HTTP server: %w", err)
	}
	return nil
}
