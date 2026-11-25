// Пакет app проверяет запуск сервиса с заданной конфигурацией
package app

import (
	"context"
	"errors"
	"net"
	"testing"
	"time"
)

// TestRunSelectsConfiguredPort проверяет выбор порта из конфигурации
func TestRunSelectsConfiguredPort(t *testing.T) {
	listener, err := net.Listen("tcp", ":0")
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
			t.Setenv("PORT", test.envPort)
			ctx, cancel := context.WithTimeout(context.Background(), time.Second)
			defer cancel()
			var listenErr *net.OpError
			if err := Run(ctx, "test", test.defaultPort); !errors.As(err, &listenErr) {
				t.Fatalf("expected a listener error on the occupied port, got %v", err)
			}
		})
	}
}
