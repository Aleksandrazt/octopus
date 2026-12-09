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

// loopback ограничивает тестовые серверы локальным интерфейсом, чтобы не запрашивать доступ брандмауэра
const loopback = "127.0.0.1"

// TestRunReturnsErrorWhenPortIsBusy проверяет ошибку запуска на занятом порту
func TestRunReturnsErrorWhenPortIsBusy(t *testing.T) {
	// Просим ОС выделить свободный порт и оставляем его занятым
	listener, err := net.Listen("tcp", net.JoinHostPort(loopback, "0"))
	if err != nil {
		t.Fatalf("reserve port: %v", err)
	}
	defer listener.Close()

	address := listener.Addr().(*net.TCPAddr)
	port := strconv.Itoa(address.Port)

	err = httpserver.Run(
		context.Background(),
		"test-service",
		net.JoinHostPort(loopback, port),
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

// TestRunShutdownWithActiveRequest проверяет остановку сервера во время активного запроса
func TestRunShutdownWithActiveRequest(t *testing.T) {
	for _, test := range []struct {
		name       string
		forceClose bool
	}{
		{"waits for active request", false},
		{"forces close after shutdown timeout", true},
	} {
		t.Run(test.name, func(t *testing.T) {
			testShutdownWithActiveRequest(t, test.forceClose)
		})
	}
}

// workPath задаёт адрес обработчика, который ждёт разрешения на ответ
const workPath = "/work"

// workResponse задаёт тело успешного ответа обработчика
const workResponse = "completed"

// blockingServer запускает сервер с обработчиком, удерживающим запрос до разрешения
type blockingServer struct {
	started     chan struct{}
	release     chan struct{}
	releaseOnce sync.Once
	result      chan error
}

// finishRequest разрешает обработчику завершить запрос
func (s *blockingServer) finishRequest() {
	s.releaseOnce.Do(func() { close(s.release) })
}

// testShutdownWithActiveRequest запускает остановку сервера во время активного запроса
func testShutdownWithActiveRequest(t *testing.T, forceClose bool) {
	t.Helper()
	port := reserveFreePort(t)
	ctx, cancel := context.WithCancel(context.Background())
	server := startBlockingServer(ctx, port)
	t.Cleanup(func() {
		server.finishRequest()
		cancel()
	})

	client := &http.Client{Timeout: 20 * time.Second}
	defer client.CloseIdleConnections()
	requestCtx, stopRequest := context.WithTimeout(context.Background(), 20*time.Second)
	defer stopRequest()
	requestResult := make(chan error, 1)
	go func() {
		requestResult <- requestUntilStarted(requestCtx, client, "http://"+net.JoinHostPort(loopback, port)+workPath, server.started)
	}()

	waitForRequestStart(t, server, requestResult)
	cancel()
	if forceClose {
		assertForcedClose(t, server, requestResult)
		return
	}
	assertGracefulShutdown(t, server, requestResult)
}

// reserveFreePort получает у ОС свободный порт и освобождает его для сервера
func reserveFreePort(t *testing.T) string {
	t.Helper()
	listener, err := net.Listen("tcp", net.JoinHostPort(loopback, "0"))
	if err != nil {
		t.Fatalf("reserve port: %v", err)
	}
	port := strconv.Itoa(listener.Addr().(*net.TCPAddr).Port)
	if err := listener.Close(); err != nil {
		t.Fatalf("release reserved port: %v", err)
	}
	return port
}

// startBlockingServer запускает сервер, обработчик которого ждёт finishRequest
func startBlockingServer(ctx context.Context, port string) *blockingServer {
	server := &blockingServer{
		started: make(chan struct{}),
		release: make(chan struct{}),
		result:  make(chan error, 1),
	}
	mux := http.NewServeMux()
	mux.HandleFunc(workPath, func(w http.ResponseWriter, r *http.Request) {
		close(server.started)
		<-server.release
		_, _ = io.WriteString(w, workResponse)
	})
	go func() { server.result <- httpserver.Run(ctx, "test-service", net.JoinHostPort(loopback, port), mux) }()
	return server
}

// requestUntilStarted повторяет подключение, пока сервер стартует, и проверяет ответ
func requestUntilStarted(ctx context.Context, client *http.Client, url string, started <-chan struct{}) error {
	for {
		request, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
		if err != nil {
			return err
		}
		response, err := client.Do(request)
		if err == nil {
			return readCompletion(response)
		}
		select {
		case <-started:
			// После начала обработки не повторяем запрос при обрыве соединения
			return err
		case <-ctx.Done():
			return err
		case <-time.After(10 * time.Millisecond):
		}
	}
}

// readCompletion проверяет, что обработчик успешно завершил запрос
func readCompletion(response *http.Response) error {
	body, readErr := io.ReadAll(response.Body)
	closeErr := response.Body.Close()
	if err := errors.Join(readErr, closeErr); err != nil {
		return err
	}
	if response.StatusCode != http.StatusOK || string(body) != workResponse {
		return errors.New("active request did not complete successfully")
	}
	return nil
}

// waitForRequestStart ждёт, пока запрос дойдёт до обработчика
func waitForRequestStart(t *testing.T, server *blockingServer, requestResult <-chan error) {
	t.Helper()
	select {
	case <-server.started:
	case err := <-server.result:
		t.Fatalf("server stopped before request started: %v", err)
	case err := <-requestResult:
		t.Fatalf("request failed to start: %v", err)
	case <-time.After(5 * time.Second):
		t.Fatal("request did not reach handler")
	}
}

// assertForcedClose проверяет принудительное закрытие соединения по истечении срока остановки
func assertForcedClose(t *testing.T, server *blockingServer, requestResult <-chan error) {
	t.Helper()
	select {
	case err := <-server.result:
		if !errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("expected shutdown deadline error, got: %v", err)
		}
	case <-time.After(httpserver.ShutdownTimeout + 5*time.Second):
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
}

// assertGracefulShutdown проверяет, что сервер дожидается активного запроса
func assertGracefulShutdown(t *testing.T, server *blockingServer, requestResult <-chan error) {
	t.Helper()
	select {
	case err := <-server.result:
		t.Fatalf("server stopped with an active request: %v", err)
	case <-time.After(100 * time.Millisecond):
	}
	server.finishRequest()

	select {
	case err := <-requestResult:
		if err != nil {
			t.Fatalf("active request failed: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("active request did not finish")
	}
	select {
	case err := <-server.result:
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
			net.JoinHostPort(loopback, "0"),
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
