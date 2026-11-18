// Package health предоставляет HTTP-проверку состояния сервисов.
package health

import (
	"encoding/json"
	"log"
	"net/http"
)

const Path = "/health"

// Response описывает ответ проверки состояния сервиса.
type Response struct {
	Status  string `json:"status"`
	Service string `json:"service"`
}

// Handler возвращает функцию-обработчик для обработки health запросов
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
			Status:  "ok",
			Service: serviceName,
		}

		if err := json.NewEncoder(w).Encode(response); err != nil {
			log.Printf("write health response: %v", err)
		}
	}
}
