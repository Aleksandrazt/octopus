package main

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"octopus/common-go/app"
	"octopus/common-go/task"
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
	// redisPasswordVariable задаёт секрет пароля Redis (или путь в REDIS_PASSWORD_FILE)
	redisPasswordVariable = "REDIS_PASSWORD"
	// workerTokenVariable задаёт секрет токена Worker (или путь в WORKER_TOKEN_FILE)
	workerTokenVariable = "WORKER_TOKEN"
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
	redisPassword string
	workerURLs    []string
	workerToken   string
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
	if result.redisPassword, err = app.SecretSetting(redisPasswordVariable); err != nil {
		return config{}, err
	}
	if result.workerToken, err = app.SecretSetting(workerTokenVariable); err != nil {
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
	for _, part := range task.WorkerRequestBudgets {
		value, err := readTimeout(part.Variable, part.DefaultSeconds)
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
