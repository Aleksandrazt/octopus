// Пакет health предоставляет HTTP-проверку состояния сервисов
package health

import (
	"encoding/json"
	"log/slog"
	"net/http"
)

// Path задаёт адрес проверки состояния
const Path = "/health"

// StatusOK задаёт состояние работоспособного сервиса
const StatusOK = "ok"

// Response описывает ответ проверки состояния сервиса
type Response struct {
	// Status содержит состояние сервиса
	Status string `json:"status"`
	// Service содержит имя проверяемого сервиса
	Service string `json:"service"`
}

// Handler возвращает обработчик проверки состояния сервиса
func Handler(serviceName string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", http.MethodGet)
			http.Error(
				w,
				"method not allowed",
				http.StatusMethodNotAllowed,
			)
			return
		}

		w.Header().Set("Content-Type", "application/json")

		response := Response{
			Status:  StatusOK,
			Service: serviceName,
		}

		if err := json.NewEncoder(w).Encode(response); err != nil {
			slog.ErrorContext(r.Context(), "Ошибка записи ответа проверки состояния", "service", serviceName, "error", err)
		}
	}
}
