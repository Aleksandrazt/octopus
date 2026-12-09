// Пакет app проверяет запуск сервиса с заданной конфигурацией
package app

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"strconv"
	"testing"
	"time"
)

// loopback ограничивает тестовые серверы локальным интерфейсом, чтобы не запрашивать доступ брандмауэра
const loopback = "127.0.0.1"

// TestRunOnPortSelectsConfiguredPort проверяет выбор порта из конфигурации
func TestRunOnPortSelectsConfiguredPort(t *testing.T) {
	listener, err := net.Listen("tcp", net.JoinHostPort(loopback, "0"))
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()

	_, occupiedPort, err := net.SplitHostPort(listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}

	for _, test := range []struct {
		name        string
		envPort     string
		defaultPort string
	}{
		{"environment", occupiedPort, "0"},
		{"default", "", occupiedPort},
	} {
		t.Run(test.name, func(t *testing.T) {
			t.Setenv(PortVariable, test.envPort)
			t.Setenv(HostVariable, loopback)
			ctx, cancel := context.WithTimeout(context.Background(), time.Second)
			defer cancel()
			var listenErr *net.OpError
			if err := RunOnPort(ctx, "test", LoadPort(test.defaultPort)); !errors.As(err, &listenErr) {
				t.Fatalf("expected a listener error on the occupied port, got %v", err)
			}
		})
	}
}

// TestRunOnPortRegistersRoutes проверяет подключение дополнительных маршрутов
func TestRunOnPortRegistersRoutes(t *testing.T) {
	t.Setenv(HostVariable, loopback)
	listener, err := net.Listen("tcp", net.JoinHostPort(loopback, "0"))
	if err != nil {
		t.Fatal(err)
	}
	port := strconv.Itoa(listener.Addr().(*net.TCPAddr).Port)
	if err := listener.Close(); err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	result := make(chan error, 1)
	go func() {
		result <- RunOnPort(ctx, "test", port, func(mux *http.ServeMux) {
			mux.HandleFunc("/extra", func(w http.ResponseWriter, _ *http.Request) {
				_, _ = io.WriteString(w, "extra")
			})
		})
	}()
	defer func() {
		cancel()
		if err := <-result; err != nil {
			t.Errorf("shutdown failed: %v", err)
		}
	}()

	body := getWithRetry(t, "http://"+net.JoinHostPort(loopback, port)+"/extra")
	if body != "extra" {
		t.Fatalf("body: got %q, want extra", body)
	}
}

// getWithRetry повторяет запрос, пока сервер не начнёт принимать соединения
func getWithRetry(t *testing.T, url string) string {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		response, err := http.Get(url)
		if err == nil {
			defer response.Body.Close()
			body, err := io.ReadAll(response.Body)
			if err != nil {
				t.Fatalf("read body: %v", err)
			}
			return string(body)
		}
		if time.Now().After(deadline) {
			t.Fatalf("server did not start: %v", err)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// TestEnvOr проверяет выбор значения переменной окружения или значения по умолчанию
func TestEnvOr(t *testing.T) {
	for _, test := range []struct {
		name  string
		value string
		want  string
	}{
		{"set", "configured", "configured"},
		{"empty", "", "fallback"},
	} {
		t.Run(test.name, func(t *testing.T) {
			t.Setenv("APP_TEST_VALUE", test.value)
			if got := EnvOr("APP_TEST_VALUE", "fallback"); got != test.want {
				t.Fatalf("got %q, want %q", got, test.want)
			}
		})
	}
}

// TestEnvSeconds проверяет разбор секунд и сохранение причины ошибки
func TestEnvSeconds(t *testing.T) {
	for _, test := range []struct {
		name      string
		value     string
		want      time.Duration
		wantErr   bool
		wantCause bool
	}{
		{"default", "", 7 * time.Second, false, false},
		{"zero", "0", 0, false, false},
		{"configured", "12", 12 * time.Second, false, false},
		{"negative", "-1", 0, true, false},
		{"not a number", "abc", 0, true, true},
	} {
		t.Run(test.name, func(t *testing.T) {
			t.Setenv("APP_TEST_SECONDS", test.value)
			got, err := EnvSeconds("APP_TEST_SECONDS", 7*time.Second)
			if test.wantErr != errors.Is(err, ErrInvalidSeconds) {
				t.Fatalf("error: got %v, want ErrInvalidSeconds=%v", err, test.wantErr)
			}
			var numErr *strconv.NumError
			if test.wantCause != errors.As(err, &numErr) {
				t.Fatalf("cause: got %v, want strconv.NumError=%v", err, test.wantCause)
			}
			if got != test.want {
				t.Fatalf("got %v, want %v", got, test.want)
			}
		})
	}
}

// TestListenAddressUsesConfiguredHost проверяет сборку адреса из интерфейса и порта
func TestListenAddressUsesConfiguredHost(t *testing.T) {
	for _, test := range []struct {
		name string
		host string
		want string
	}{
		{"все интерфейсы", "", ":8080"},
		{"локальный интерфейс", loopback, "127.0.0.1:8080"},
	} {
		t.Run(test.name, func(t *testing.T) {
			t.Setenv(HostVariable, test.host)
			if got := ListenAddress("8080"); got != test.want {
				t.Fatalf("ListenAddress() = %q, want %q", got, test.want)
			}
		})
	}
}
