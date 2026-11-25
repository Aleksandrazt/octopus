// Команда запускает сервис управления задачами
package main

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"conductor/common-go/app"
	"github.com/redis/go-redis/v9"
)

// main запускает сервис управления задачами
func main() {
	app.Launch("task-manager", run)
}

// run управляет ресурсами диспетчера до завершения всех потребителей
func run(parent context.Context) error {
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	address := os.Getenv("REDIS_ADDR")
	if address == "" {
		address = "redis:6379"
	}
	urls := os.Getenv("WORKER_URLS")
	if urls == "" {
		urls = "http://execution-worker:8000"
	}
	client := redis.NewClient(&redis.Options{Addr: address})
	defer client.Close()
	host, err := os.Hostname()
	if err != nil {
		return err
	}
	var group sync.WaitGroup
	httpClient := &http.Client{Timeout: 15 * time.Second}
	defer httpClient.CloseIdleConnections()
	seen := map[string]bool{}
	for _, url := range strings.Split(urls, ",") {
		url = strings.TrimSpace(url)
		if url == "" || seen[url] {
			continue
		}
		seen[url] = true
		repo := &queueRepository{client: client, consumer: host + "/" + url, cursor: "0-0"}
		group.Go(func() { dispatch(ctx, repo, httpWorker{httpClient, url}) })
	}
	if len(seen) == 0 {
		return fmt.Errorf("список воркеров пуст")
	}
	err = app.Run(ctx, "task-manager", "8080")
	cancel()
	group.Wait()
	return err
}
