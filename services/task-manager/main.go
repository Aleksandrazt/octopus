// Команда запускает сервис управления задачами
package main

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"
	"octopus/common-go/app"
	"octopus/common-go/monitoring"
)

// serviceName задаёт имя сервиса в логах и проверке состояния
const serviceName = "task-manager"

// claimIdleMargin добавляется к бюджету воркера, чтобы не перехватить ещё исполняемую команду
const claimIdleMargin = time.Second

// main запускает сервис управления задачами
func main() {
	journal := app.StartJournal(serviceName)
	app.Launch(serviceName, func(ctx context.Context) error {
		cfg, err := loadConfig()
		if err != nil {
			return fmt.Errorf("загрузка конфигурации: %w", err)
		}
		return run(ctx, cfg, journal)
	})
}

// run управляет ресурсами диспетчера до завершения всех потребителей
func run(parent context.Context, cfg config, journal *monitoring.Journal) error {
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	client := redis.NewClient(&redis.Options{
		Addr:                  cfg.redisAddress,
		Password:              cfg.redisPassword,
		ContextTimeoutEnabled: true,
	})
	defer client.Close()
	host, err := os.Hostname()
	if err != nil {
		return fmt.Errorf("определение имени хоста: %w", err)
	}
	var group sync.WaitGroup
	httpClient := &http.Client{}
	defer httpClient.CloseIdleConnections()
	minIdle := max(minClaimIdle, cfg.workerTimeout+claimIdleMargin)
	for _, url := range cfg.workerURLs {
		repo := newQueueRepository(client, host+"/"+url, minIdle)
		group.Go(func() {
			dispatch(ctx, repo, httpWorker{httpClient, url, cfg.workerToken, cfg.workerTimeout})
		})
	}
	err = app.RunMonitored(ctx, journal, cfg.port)
	cancel()
	group.Wait()
	return err
}
