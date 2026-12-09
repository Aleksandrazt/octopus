// Команда запускает сервис управления задачами
package main

import (
	"context"
	"net/http"
	"os"
	"sync"
	"time"

	"conductor/common-go/app"
	"github.com/redis/go-redis/v9"
)

// main запускает сервис управления задачами
func main() {
	app.Launch("task-manager", func(ctx context.Context) error {
		cfg, err := loadConfig()
		if err != nil {
			return err
		}
		return run(ctx, cfg)
	})
}

// run управляет ресурсами диспетчера до завершения всех потребителей
func run(parent context.Context, cfg config) error {
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	client := redis.NewClient(&redis.Options{Addr: cfg.redisAddress, ContextTimeoutEnabled: true})
	defer client.Close()
	host, err := os.Hostname()
	if err != nil {
		return err
	}
	var group sync.WaitGroup
	httpClient := &http.Client{}
	defer httpClient.CloseIdleConnections()
	for _, url := range cfg.workerURLs {
		repo := &queueRepository{
			client: client, consumer: host + "/" + url, cursor: "0-0",
			minIdle: max(time.Minute, max(cfg.workerTimeout, cfg.claudeTimeout)+time.Second),
		}
		group.Go(func() {
			dispatch(ctx, repo, httpWorker{httpClient, url, cfg.workerTimeout, cfg.claudeTimeout})
		})
	}
	err = app.RunOnPort(ctx, "task-manager", cfg.port)
	cancel()
	group.Wait()
	return err
}
