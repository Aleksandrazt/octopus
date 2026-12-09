package main

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"regexp"
)

// developmentEventsRoute задаёт маршрут приёма событий разработки от Workflow
const developmentEventsRoute = "POST /development/events"

// maxEventBodyBytes ограничивает размер тела события разработки
const maxEventBodyBytes = 1024

// runIDPattern проверяет канонический UUID ссылки на запуск
var runIDPattern = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// developmentEventRequest описывает тело события разработки на границе HTTP
type developmentEventRequest struct {
	RunID  string `json:"run_id"`
	Status string `json:"status"`
}

// developmentEvents принимает события Workflow и передаёт их сервису уведомлений
func developmentEvents(service notifier) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var request developmentEventRequest
		r.Body = http.MaxBytesReader(w, r.Body, maxEventBodyBytes)
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil || !runIDPattern.MatchString(request.RunID) {
			http.Error(w, "Некорректное событие разработки", http.StatusBadRequest)
			return
		}
		event := developmentEvent{runID: request.RunID, status: workflowStatus(request.Status)}
		err := service.notify(r.Context(), event)
		if errors.Is(err, ErrUnknownStatus) {
			http.Error(w, "Неизвестное состояние разработки", http.StatusBadRequest)
			return
		}
		if err != nil {
			slog.ErrorContext(r.Context(), "Уведомление не доставлено",
				"run_id", event.runID, "status", event.status, "error", err)
			http.Error(w, "Уведомление не доставлено", http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}
