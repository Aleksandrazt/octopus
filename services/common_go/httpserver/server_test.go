// Пакет httpserver_test проверяет запуск и остановку HTTP-сервера
package httpserver_test

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"strconv"
	"sync"
	"testing"
	"time"

	"conductor/common-go/httpserver"
)

// TestRunReturnsErrorWhenPortIsBusy проверяет ошибку запуска на занятом порту
func TestRunReturnsErrorWhenPortIsBusy(t *testing.T) {
	// Просим ОС выделить свободный порт и оставляем его занятым.
	listener, err := net.Listen("tcp", ":0")
	if err != nil {
		t.Fatalf("reserve port: %v", err)
	}
	defer listener.Close()

	address := listener.Addr().(*net.TCPAddr)
	port := strconv.Itoa(address.Port)

	err = httpserver.Run(
		context.Background(),
		"test-service",
		port,
		http.NewServeMux(),
	)

	if err == nil {
		t.Fatal("expected an error when the port is busy")
	}

	var networkError *net.OpError
	if !errors.As(err, &networkError) {
		t.Fatalf("expected a network error, got: %v", err)
	}

	if networkError.Op != "listen" {
		t.Errorf("operation: got %q, want listen", networkError.Op)
	}
}

// TestRunWaitsForActiveRequest проверяет завершение активного запроса при остановке
func TestRunWaitsForActiveRequest(t *testing.T) {
	// testShutdownWithActiveRequest запускает остановку сервера во время активного запроса
	testShutdownWithActiveRequest(t, false)
}

// TestRunForcesCloseAfterShutdownTimeout проверяет принудительное закрытие соединения по тайм-ауту
func TestRunForcesCloseAfterShutdownTimeout(t *testing.T) {
	// testShutdownWithActiveRequest запускает остановку сервера во время активного запроса
	testShutdownWithActiveRequest(t, true)
}

// testShutdownWithActiveRequest запускает остановку сервера во время активного запроса
func testShutdownWithActiveRequest(t *testing.T, forceClose bool) {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("reserve port: %v", err)
	}
	port := strconv.Itoa(listener.Addr().(*net.TCPAddr).Port)
	if err := listener.Close(); err != nil {
		t.Fatalf("release reserved port: %v", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	started := make(chan struct{})
	release := make(chan struct{})
	var releaseOnce sync.Once
	finishRequest := func() { releaseOnce.Do(func() { close(release) }) }

	mux := http.NewServeMux()
	mux.HandleFunc("/work", func(w http.ResponseWriter, r *http.Request) {
		close(started)
		<-release
		_, _ = io.WriteString(w, "completed")
	})

	serverResult := make(chan error, 1)
	go func() { serverResult <- httpserver.Run(ctx, "test-service", port, mux) }()
	t.Cleanup(func() {
		finishRequest()
		cancel()
	})

	client := &http.Client{Timeout: 20 * time.Second}
	defer client.CloseIdleConnections()
	requestResult := make(chan error, 1)
	requestCtx, stopRequest := context.WithTimeout(context.Background(), 20*time.Second)
	defer stopRequest()
	go func() {
		// Порт зарезервирован до запуска; повторяем подключение, пока сервер стартует.
		for {
			request, err := http.NewRequestWithContext(requestCtx, http.MethodGet, "http://127.0.0.1:"+port+"/work", nil)
			if err != nil {
				requestResult <- err
				return
			}
			response, err := client.Do(request)
			if err != nil {
				select {
				case <-started:
					// После начала обработки не повторяем запрос при обрыве соединения.
					requestResult <- err
					return
				case <-requestCtx.Done():
					requestResult <- err
					return
				case <-time.After(10 * time.Millisecond):
					continue
				}
			}
			body, readErr := io.ReadAll(response.Body)
			closeErr := response.Body.Close()
			if readErr != nil {
				requestResult <- readErr
			} else if closeErr != nil {
				requestResult <- closeErr
			} else if response.StatusCode != http.StatusOK || string(body) != "completed" {
				requestResult <- errors.New("active request did not complete successfully")
			} else {
				requestResult <- nil
			}
			return
		}
	}()

	select {
	case <-started:
	case err := <-serverResult:
		t.Fatalf("server stopped before request started: %v", err)
	case err := <-requestResult:
		t.Fatalf("request failed to start: %v", err)
	case <-time.After(5 * time.Second):
		t.Fatal("request did not reach handler")
	}

	cancel()
	if forceClose {
		select {
		case err := <-serverResult:
			if !errors.Is(err, context.DeadlineExceeded) {
				t.Fatalf("expected shutdown deadline error, got: %v", err)
			}
		case <-time.After(15 * time.Second):
			t.Fatal("server did not force close after shutdown timeout")
		}
		select {
		case err := <-requestResult:
			if err == nil {
				t.Fatal("expected active connection to be interrupted")
			}
		case <-time.After(2 * time.Second):
			t.Fatal("active connection was not closed")
		}
		return
	}
	select {
	case err := <-serverResult:
		t.Fatalf("server stopped with an active request: %v", err)
	case <-time.After(100 * time.Millisecond):
	}
	finishRequest()

	select {
	case err := <-requestResult:
		if err != nil {
			t.Fatalf("active request failed: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("active request did not finish")
	}
	select {
	case err := <-serverResult:
		if err != nil {
			t.Fatalf("shutdown failed: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("server did not stop after request completed")
	}
}

// TestRunStopsWhenContextIsCanceled проверяет остановку после отмены контекста
func TestRunStopsWhenContextIsCanceled(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	result := make(chan error, 1)

	go func() {
		result <- httpserver.Run(
			ctx,
			"test-service",
			"0",
			http.NewServeMux(),
		)
	}()

	cancel()

	select {
	case err := <-result:
		if err != nil {
			t.Fatalf("expected clean shutdown, got: %v", err)
		}

	case <-time.After(5 * time.Second):
		t.Fatal("server did not stop after context cancellation")
	}
}
