package main

import (
	"context"
	"fmt"
	"time"

	"conductor/common-go/scheduling"
	"conductor/common-go/task"
)

// maxAttempts ограничивает число доставок до терминальной ошибки
const maxAttempts = 3

// taskQueue управляет назначением и подтверждением задач
type taskQueue interface {
	next(context.Context) (*delivery, error)
	start(context.Context, *delivery) (int, error)
	finish(context.Context, *delivery, outcome) error
}

// worker исполняет одну команду
type worker interface {
	execute(context.Context, task.Task) (outcome, error)
}

// dispatch получает задачи до остановки диспетчера
func dispatch(ctx context.Context, repo taskQueue, executor worker) {
	scheduling.Repeat(ctx, "Диспетчеризация", time.Second, func(ctx context.Context) error {
		item, err := repo.next(ctx)
		if err != nil || item == nil {
			return err
		}
		return runTask(ctx, repo, executor, item)
	})
}

// runTask ограничивает число попыток и фиксирует окончательный исход
func runTask(ctx context.Context, repo taskQueue, executor worker, item *delivery) error {
	if item.invalid != "" {
		return repo.finish(ctx, item, outcome{Status: task.StatusFailed, Error: item.invalid})
	}
	attempt, err := repo.start(ctx, item)
	if err != nil {
		return err
	}
	if attempt > maxAttempts {
		return repo.finish(ctx, item, outcome{Status: task.StatusFailed, Error: "Исчерпаны попытки доставки"})
	}
	result, err := executor.execute(ctx, item.task)
	if err == nil {
		return repo.finish(ctx, item, result)
	}
	if ctx.Err() != nil || attempt < maxAttempts {
		return err
	}
	return repo.finish(ctx, item, outcome{
		Status: task.StatusFailed,
		Error:  fmt.Sprintf("Ошибка воркера после %d попыток: %v", attempt, err),
	})
}
