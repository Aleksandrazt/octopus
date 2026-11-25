// Пакет task определяет общий контракт фоновой задачи
package task

import "encoding/json"

// Status задаёт текущее состояние фоновой задачи
type Status string

// Task описывает сообщение фоновой задачи
type Task struct {
	// ID содержит UUID задачи
	ID string `json:"id"`
	// Type указывает обработчик задачи
	Type string `json:"type"`
	// Input содержит аргументы обработчика в виде JSON-объекта
	Input map[string]json.RawMessage `json:"input"`
}
