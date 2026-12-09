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
	claudeTimeout time.Duration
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
	result.workerTimeout, result.claudeTimeout, err = loadTimeouts()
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

// loadTimeouts вычисляет бюджеты обычной команды и команды Claude Code, ноль отключает второй
func loadTimeouts() (worker, claude time.Duration, err error) {
	margin, err := readTimeout("WORKER_RESPONSE_MARGIN_SECONDS", 4)
	if err != nil {
		return 0, 0, err
	}
	lookup, err := readTimeout("DEVELOPMENT_LOOKUP_SECONDS", 3)
	if err != nil {
		return 0, 0, err
	}
	git, err := readTimeout("GIT_COMMAND_SECONDS", 8)
	if err != nil {
		return 0, 0, err
	}
	claudeCode, err := readTimeout("CLAUDE_CODE_TIMEOUT_SECONDS", 0)
	if err != nil {
		return 0, 0, err
	}
	worker = lookup + git + margin
	if claudeCode > 0 {
		claude = lookup + git + claudeCode + margin
	}
	return worker, claude, nil
}

// readTimeout читает бюджет в секундах и допускает ноль для отключаемого обработчика
func readTimeout(name string, defaultSeconds int) (time.Duration, error) {
	fallback := time.Duration(defaultSeconds) * time.Second
	value, err := app.EnvSeconds(name, fallback)
	if err != nil {
		return 0, fmt.Errorf("%w %s: %w", ErrInvalidTimeout, name, err)
	}
	if value == 0 && fallback != 0 {
		return 0, fmt.Errorf("%w %s: ноль допустим только для отключаемого обработчика", ErrInvalidTimeout, name)
	}
	return value, nil
}
