// Пакет scheduling управляет повторным запуском операций
package scheduling

import (
	"context"
	"log/slog"
	"time"
)

// Repeat выполняет операцию до отмены контекста с паузой после ошибки
func Repeat(ctx context.Context, name string, delay time.Duration, operation func(context.Context) error) {
	for ctx.Err() == nil {
		if err := operation(ctx); err != nil && ctx.Err() == nil {
			slog.ErrorContext(ctx, "Ошибка повторяемой операции", "operation", name, "error", err)
			select {
			case <-ctx.Done():
				return
			case <-time.After(delay):
			}
		}
	}
}
