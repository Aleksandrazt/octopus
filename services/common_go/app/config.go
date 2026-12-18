package app

import (
	"errors"
	"fmt"
	"net"
	"os"
	"strconv"
	"strings"
	"time"
)

const (
	// PortVariable задаёт переменную окружения с портом HTTP-сервера
	PortVariable = "PORT"
	// HostVariable задаёт переменную окружения с интерфейсом HTTP-сервера;
	// пустое значение означает все интерфейсы, как нужно в контейнере
	HostVariable = "HTTP_HOST"
	// FileSuffix задаёт окончание переменной с путём к файлу секрета
	FileSuffix = "_FILE"
)

// ErrInvalidSeconds сообщает о некорректном числе секунд в переменной окружения
var ErrInvalidSeconds = errors.New("некорректное число секунд")

// EnvOr возвращает значение переменной окружения или значение по умолчанию, если переменная пуста
func EnvOr(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}

// EnvSeconds читает неотрицательное число секунд или возвращает значение по умолчанию, если переменная пуста
func EnvSeconds(name string, fallback time.Duration) (time.Duration, error) {
	raw := os.Getenv(name)
	if raw == "" {
		return fallback, nil
	}
	seconds, err := strconv.Atoi(raw)
	if err != nil {
		return 0, fmt.Errorf("%w в %s: %w", ErrInvalidSeconds, name, err)
	}
	if seconds < 0 {
		return 0, fmt.Errorf("%w в %s: отрицательное значение %d", ErrInvalidSeconds, name, seconds)
	}
	return time.Duration(seconds) * time.Second, nil
}

// LoadPort читает настроенный порт или возвращает заданное значение по умолчанию
func LoadPort(defaultPort string) string {
	return EnvOr(PortVariable, defaultPort)
}

// ListenAddress собирает адрес HTTP-сервера из настроенного интерфейса и порта
func ListenAddress(port string) string {
	return net.JoinHostPort(os.Getenv(HostVariable), port)
}

// SecretSetting возвращает значение переменной, а если она пуста — содержимое файла из NAME_FILE.
// Файлы секретов создаёт secrets-init; без переменной и файла возвращается пустая строка
func SecretSetting(name string) (string, error) {
	if value := os.Getenv(name); value != "" {
		return value, nil
	}
	path := os.Getenv(name + FileSuffix)
	if path == "" {
		return "", nil
	}
	content, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("чтение секрета %s: %w", name, err)
	}
	return strings.TrimSpace(string(content)), nil
}
