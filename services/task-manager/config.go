package main

import (
	"fmt"
	"os"
	"strings"
)

// config задаёт адрес Redis и уникальные адреса воркеров
type config struct {
	redisAddress string
	workerURLs   []string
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
	return result, nil
}
