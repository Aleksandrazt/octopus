package main

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

// config задаёт подключения диспетчера и бюджет запроса к воркеру
type config struct {
	redisAddress  string
	workerURLs    []string
	workerTimeout time.Duration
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
	result := config{redisAddress: address}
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
	for _, part := range []struct {
		name           string
		defaultSeconds int
	}{
		{"DEVELOPMENT_LOOKUP_SECONDS", 3},
		{"GIT_COMMAND_SECONDS", 8},
		{"WORKER_RESPONSE_MARGIN_SECONDS", 4},
	} {
		seconds := part.defaultSeconds
		if raw := os.Getenv(part.name); raw != "" {
			var err error
			seconds, err = strconv.Atoi(raw)
			if err != nil || seconds <= 0 {
				return config{}, fmt.Errorf("%s должен быть положительным целым числом", part.name)
			}
		}
		result.workerTimeout += time.Duration(seconds) * time.Second
	}
	return result, nil
}
