package main

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"

	"conductor/common-go/app"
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
	address := os.Getenv("REDIS_ADDR")
	if address == "" {
		address = "redis:6379"
	}
	urls := os.Getenv("WORKER_URLS")
	if urls == "" {
		urls = "http://execution-worker:8000"
	}
	result := config{port: app.LoadPort("8080"), redisAddress: address}
	seen := map[string]bool{}
	for _, url := range strings.Split(urls, ",") {
		url = strings.TrimSpace(url)
		if url == "" || seen[url] {
			continue
		}
		seen[url] = true
		result.workerURLs = append(result.workerURLs, url)
	}
	if len(result.workerURLs) == 0 {
		return config{}, fmt.Errorf("список воркеров пуст")
	}
	margin, err := readTimeout("WORKER_RESPONSE_MARGIN_SECONDS", 4)
	if err != nil {
		return config{}, err
	}
	lookup, err := readTimeout("DEVELOPMENT_LOOKUP_SECONDS", 3)
	if err != nil {
		return config{}, err
	}
	git, err := readTimeout("GIT_COMMAND_SECONDS", 8)
	if err != nil {
		return config{}, err
	}
	result.workerTimeout = lookup + git + margin
	claude, err := readTimeout("CLAUDE_CODE_TIMEOUT_SECONDS", 0)
	if err != nil {
		return config{}, err
	}
	if claude > 0 {
		result.claudeTimeout = lookup + git + claude + margin
	}
	return result, nil
}

// readTimeout читает бюджет в секундах и допускает ноль для отключаемого обработчика
func readTimeout(name string, defaultSeconds int) (time.Duration, error) {
	raw := os.Getenv(name)
	if raw == "" {
		return time.Duration(defaultSeconds) * time.Second, nil
	}
	seconds, err := strconv.Atoi(raw)
	if err != nil || seconds < 0 || (seconds == 0 && defaultSeconds != 0) {
		return 0, fmt.Errorf("некорректный таймаут %s", name)
	}
	return time.Duration(seconds) * time.Second, nil
}
