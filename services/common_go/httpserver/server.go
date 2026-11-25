// Пакет httpserver предоставляет запуск и плавную остановку HTTP-сервера
package httpserver

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"time"
)

// Run запускает HTTP-сервер и ожидает ошибки или отмены контекста.
// При остановке сервер даёт активным запросам до 10 секунд на завершение.
func Run(
	ctx context.Context,
	serviceName, port string,
	handler http.Handler,
) error {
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
		log.Printf("%s запускается на порту %s", serviceName, port)
		serverErr <- server.ListenAndServe()
	}()

	select {
	case err := <-serverErr:
		return fmt.Errorf("serve HTTP: %w", err)

	case <-ctx.Done():
		// Вызывающий код запросил остановку сервера.
	}

	log.Printf("%s завершает работу", serviceName)

	shutdownCtx, cancel := context.WithTimeout(
		context.Background(),
		10*time.Second,
	)
	defer cancel()

	if err := server.Shutdown(shutdownCtx); err != nil {
		// Время ожидания истекло или произошла другая ошибка:
		// принудительно закрываем оставшиеся соединения.
		if closeErr := server.Close(); closeErr != nil {
			log.Printf("Ошибка закрытия HTTP-сервера: %v", closeErr)
		}
		return fmt.Errorf("shutdown HTTP server: %w", err)
	}

	if err := <-serverErr; err != nil &&
		!errors.Is(err, http.ErrServerClosed) {
		return fmt.Errorf("serve HTTP: %w", err)
	}

	return nil
}
