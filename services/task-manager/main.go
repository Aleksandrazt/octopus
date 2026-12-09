// Команда запускает сервис управления задачами
package main

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"sync"
	"time"

	"conductor/common-go/app"
	"github.com/redis/go-redis/v9"
)

// serviceName задаёт имя сервиса в логах и проверке состояния
const serviceName = "task-manager"

// claimIdleMargin добавляется к бюджету воркера, чтобы не перехватить ещё исполняемую команду
const claimIdleMargin = time.Second

// main запускает сервис управления задачами
func main() {
	app.Launch(serviceName, func(ctx context.Context) error {
		cfg, err := loadConfig()
		if err != nil {
			return fmt.Errorf("загрузка конфигурации: %w", err)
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
		return fmt.Errorf("определение имени хоста: %w", err)
	}
	var group sync.WaitGroup
	httpClient := &http.Client{}
	defer httpClient.CloseIdleConnections()
	minIdle := max(minClaimIdle, max(cfg.workerTimeout, cfg.claudeTimeout)+claimIdleMargin)
	for _, url := range cfg.workerURLs {
		repo := newQueueRepository(client, host+"/"+url, minIdle)
		group.Go(func() {
			dispatch(ctx, repo, httpWorker{httpClient, url, cfg.workerTimeout, cfg.claudeTimeout})
		})
	}
	err = app.RunOnPort(ctx, serviceName, cfg.port)
	cancel()
	group.Wait()
	return err
}
