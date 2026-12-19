// Пакет monitoring ведёт журнал запросов и событий Go-сервиса и отдаёт снимок нагрузки
// в том же формате, что и Python-сервисы (services/common/monitoring)
package monitoring

import "time"

// Level задаёт важность записи журнала
type Level string

const (
	// LevelInfo отмечает обычную запись
	LevelInfo Level = "info"
	// LevelWarning отмечает предупреждение
	LevelWarning Level = "warning"
	// LevelError отмечает ошибку
	LevelError Level = "error"
)

// levelRank упорядочивает важность для отбора «не ниже»
var levelRank = map[Level]int{LevelInfo: 0, LevelWarning: 1, LevelError: 2}

// Kind задаёт происхождение записи: HTTP-запрос или событие кода
type Kind string

const (
	// KindRequest отмечает HTTP-запрос к сервису
	KindRequest Kind = "request"
	// KindEvent отмечает событие из кода сервиса
	KindEvent Kind = "event"
)

// knownKinds перечисляет допустимые значения отбора по виду
var knownKinds = map[Kind]bool{KindRequest: true, KindEvent: true}

// Entry описывает запись журнала; у запроса есть метод, путь, ответ и длительность
type Entry struct {
	At         time.Time `json:"at"`
	Level      Level     `json:"level"`
	Kind       Kind      `json:"kind"`
	Text       string    `json:"text"`
	Method     *string   `json:"method"`
	Path       *string   `json:"path"`
	Status     *int      `json:"status"`
	DurationMs *float64  `json:"duration_ms"`
}

// Query задаёт отбор журнала: вид, важность не ниже Level, подстрока и число записей
type Query struct {
	Kind  Kind
	Level Level
	Text  string
	Limit int
}

// Snapshot описывает нагрузку сервиса с запуска процесса
type Snapshot struct {
	Service            string    `json:"service"`
	StartedAt          time.Time `json:"started_at"`
	UptimeSeconds      float64   `json:"uptime_seconds"`
	MemoryBytes        *int64    `json:"memory_bytes"`
	PeakMemoryBytes    *int64    `json:"peak_memory_bytes"`
	CPUPercent         *float64  `json:"cpu_percent"`
	Threads            int       `json:"threads"`
	RequestsTotal      int       `json:"requests_total"`
	ErrorsTotal        int       `json:"errors_total"`
	WarningsTotal      int       `json:"warnings_total"`
	RequestsLastMinute int       `json:"requests_last_minute"`
	AverageMs          *float64  `json:"average_ms"`
	P95Ms              *float64  `json:"p95_ms"`
}
