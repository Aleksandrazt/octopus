package monitoring

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
)

// LogHandler передаёт записи slog дальше и копирует их в журнал сервиса событиями
type LogHandler struct {
	next    slog.Handler
	journal *Journal
	attrs   []slog.Attr
}

// NewLogHandler оборачивает обработчик slog так, чтобы события попадали и в журнал
func NewLogHandler(next slog.Handler, journal *Journal) *LogHandler {
	return &LogHandler{next: next, journal: journal}
}

// Enabled повторяет решение обёрнутого обработчика
func (h *LogHandler) Enabled(ctx context.Context, level slog.Level) bool {
	return h.next.Enabled(ctx, level)
}

// Handle записывает событие в журнал и передаёт запись дальше
func (h *LogHandler) Handle(ctx context.Context, record slog.Record) error {
	parts := make([]string, 0, len(h.attrs)+record.NumAttrs())
	for _, attr := range h.attrs {
		parts = append(parts, attr.String())
	}
	record.Attrs(func(attr slog.Attr) bool {
		parts = append(parts, attr.String())
		return true
	})
	text := record.Message
	if len(parts) > 0 {
		text = fmt.Sprintf("%s: %s", text, strings.Join(parts, " "))
	}
	h.journal.Event(journalLevel(record.Level), text)
	return h.next.Handle(ctx, record)
}

// WithAttrs запоминает общие атрибуты для журнала и обёрнутого обработчика
func (h *LogHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	return &LogHandler{
		next:    h.next.WithAttrs(attrs),
		journal: h.journal,
		attrs:   append(append([]slog.Attr(nil), h.attrs...), attrs...),
	}
}

// WithGroup передаёт группу обёрнутому обработчику; журнал пишет атрибуты без групп
func (h *LogHandler) WithGroup(name string) slog.Handler {
	return &LogHandler{next: h.next.WithGroup(name), journal: h.journal, attrs: h.attrs}
}

// journalLevel переводит уровень slog в важность журнала
func journalLevel(level slog.Level) Level {
	switch {
	case level >= slog.LevelError:
		return LevelError
	case level >= slog.LevelWarn:
		return LevelWarning
	default:
		return LevelInfo
	}
}
