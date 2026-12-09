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

// finishTimeout задаёт срок фиксации результата при остановке диспетчера
const finishTimeout = 3 * time.Second

// dispatchRetryDelay задаёт паузу диспетчера после ошибки очереди или воркера
const dispatchRetryDelay = time.Second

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
	scheduling.Repeat(ctx, "Диспетчеризация", dispatchRetryDelay, func(ctx context.Context) error {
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
		return finishTask(ctx, repo, item, outcome{Status: task.StatusFailed, Error: item.invalid})
	}
	attempt, err := repo.start(ctx, item)
	if err != nil {
		return err
	}
	if attempt > maxAttempts {
		return finishTask(ctx, repo, item, outcome{Status: task.StatusFailed, Error: "Исчерпаны попытки доставки"})
	}
	result, err := executor.execute(ctx, item.task)
	if err == nil {
		return finishTask(ctx, repo, item, result)
	}
	if ctx.Err() != nil || attempt < maxAttempts {
		return err
	}
	return finishTask(ctx, repo, item, outcome{
		Status: task.StatusFailed,
		Error:  fmt.Sprintf("Ошибка воркера после %d попыток: %v", attempt, err),
	})
}

// finishTask фиксирует результат независимо от отмены диспетчеризации
func finishTask(ctx context.Context, repo taskQueue, item *delivery, result outcome) error {
	finishCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), finishTimeout)
	defer cancel()
	return repo.finish(finishCtx, item, result)
}
