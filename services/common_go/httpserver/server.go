// Package httpserver предоставляет запуск и плавную остановку HTTP-сервера.
package httpserver

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

// Run запускает HTTP-сервер и ожидает ошибки или сигнала остановки.
// При остановке сервер даёт активным запросам до 10 секунд на завершение.
func Run(serviceName, port string, handler http.Handler) error {
	ctx, stop := signal.NotifyContext(
		context.Background(),
		os.Interrupt,
		syscall.SIGTERM,
	)
	defer stop()

	server := &http.Server{
		Addr:              ":" + port,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	serverErr := make(chan error, 1)

	go func() {
		log.Printf("%s starting on port %s", serviceName, port)
		serverErr <- server.ListenAndServe()
	}()

	select {
	case err := <-serverErr:
		return fmt.Errorf("serve HTTP: %w", err)

	case <-ctx.Done():
		// Повторный Ctrl+C сможет завершить процесс немедленно.
		stop()
	}

	log.Printf("%s shutting down", serviceName)

	shutdownCtx, cancel := context.WithTimeout(
		context.Background(),
		10*time.Second,
	)
	defer cancel()

	if err := server.Shutdown(shutdownCtx); err != nil {
		// Время ожидания истекло или произошла другая ошибка:
		// принудительно закрываем оставшиеся соединения.
		if closeErr := server.Close(); closeErr != nil {
			log.Printf("close HTTP server: %v", closeErr)
		}
		return fmt.Errorf("shutdown HTTP server: %w", err)
	}

	if err := <-serverErr; err != nil &&
		!errors.Is(err, http.ErrServerClosed) {
		return fmt.Errorf("serve HTTP: %w", err)
	}

	return nil
}
