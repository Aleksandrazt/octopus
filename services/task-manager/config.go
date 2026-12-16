package main

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"conductor/common-go/app"
)

const (
	// defaultPort задаёт порт диспетчера по умолчанию
	defaultPort = "8080"
	// defaultRedisAddress задаёт адрес Redis по умолчанию
	defaultRedisAddress = "redis:6379"
	// defaultWorkerURLs задаёт адрес воркера по умолчанию
	defaultWorkerURLs = "http://execution-worker:8000"
	// workerURLSeparator разделяет адреса воркеров в WORKER_URLS
	workerURLSeparator = ","
)

var (
	// ErrNoWorkers сообщает, что в WORKER_URLS не осталось адресов воркеров
	ErrNoWorkers = errors.New("список воркеров пуст")
	// ErrInvalidTimeout сообщает о недопустимом бюджете запроса к воркеру
	ErrInvalidTimeout = errors.New("некорректный таймаут")
)

// config задаёт подключения диспетчера и бюджет запроса к воркеру
type config struct {
	port          string
	redisAddress  string
	workerURLs    []string
	workerTimeout time.Duration
}

// loadConfig загружает конфигурацию при запуске приложения
func loadConfig() (config, error) {
	workerURLs, err := parseWorkerURLs(app.EnvOr("WORKER_URLS", defaultWorkerURLs))
	if err != nil {
		return config{}, err
	}
	result := config{
		port:         app.LoadPort(defaultPort),
		redisAddress: app.EnvOr("REDIS_ADDR", defaultRedisAddress),
		workerURLs:   workerURLs,
	}
	result.workerTimeout, err = loadWorkerTimeout()
	if err != nil {
		return config{}, err
	}
	return result, nil
}

// parseWorkerURLs разбирает список адресов воркеров без пустых значений и повторов
func parseWorkerURLs(raw string) ([]string, error) {
	var urls []string
	seen := map[string]bool{}
	for _, url := range strings.Split(raw, workerURLSeparator) {
		url = strings.TrimSpace(url)
		if url == "" || seen[url] {
			continue
		}
		seen[url] = true
		urls = append(urls, url)
	}
	if len(urls) == 0 {
		return nil, ErrNoWorkers
	}
	return urls, nil
}

// loadWorkerTimeout вычисляет бюджет запроса к воркеру из поиска проекта, команды Git и запаса
func loadWorkerTimeout() (time.Duration, error) {
	var total time.Duration
	for _, part := range []struct {
		name           string
		defaultSeconds int
	}{
		{"WORKER_RESPONSE_MARGIN_SECONDS", 4},
		{"DEVELOPMENT_LOOKUP_SECONDS", 3},
		{"GIT_COMMAND_SECONDS", 8},
	} {
		value, err := readTimeout(part.name, part.defaultSeconds)
		if err != nil {
			return 0, err
		}
		total += value
	}
	return total, nil
}

// readTimeout читает положительный бюджет в секундах
func readTimeout(name string, defaultSeconds int) (time.Duration, error) {
	value, err := app.EnvSeconds(name, time.Duration(defaultSeconds)*time.Second)
	if err != nil {
		return 0, fmt.Errorf("%w %s: %w", ErrInvalidTimeout, name, err)
	}
	if value == 0 {
		return 0, fmt.Errorf("%w %s: бюджет должен быть больше нуля", ErrInvalidTimeout, name)
	}
	return value, nil
}
