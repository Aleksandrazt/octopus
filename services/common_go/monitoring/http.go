package monitoring

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	// Path задаёт адрес снимка нагрузки, LogPath — адрес журнала
	Path    = "/monitoring"
	LogPath = Path + "/log"
	// healthPath не пишется в журнал запросов, как и маршруты наблюдения
	healthPath = "/health"
	// pathLength ограничивает длину пути с параметрами в журнале
	pathLength = 300
	// defaultLimit, maxLimit и maxQueryLength повторяют границы LogQuery из Python
	defaultLimit   = 100
	maxLimit       = 500
	maxQueryLength = 200
)

// quietPaths перечисляет служебные маршруты, которые не засоряют журнал запросов
var quietPaths = []string{healthPath, Path}

// statusRecorder запоминает код ответа обработчика
type statusRecorder struct {
	http.ResponseWriter
	status int
}

// WriteHeader запоминает код и передаёт его дальше
func (r *statusRecorder) WriteHeader(status int) {
	r.status = status
	r.ResponseWriter.WriteHeader(status)
}

// Middleware записывает в журнал время и код ответа каждого HTTP-запроса, кроме служебных
func Middleware(journal *Journal, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if isQuiet(r.URL.Path) {
			next.ServeHTTP(w, r)
			return
		}
		started := time.Now()
		recorder := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(recorder, r)
		journal.Request(r.Method, truncate(r.URL.RequestURI(), pathLength), recorder.status, time.Since(started))
	})
}

// isQuiet сообщает, относится ли путь к служебным
func isQuiet(path string) bool {
	for _, prefix := range quietPaths {
		if strings.HasPrefix(path, prefix) {
			return true
		}
	}
	return false
}

// truncate обрезает строку до limit байт, не разрывая символ
func truncate(value string, limit int) string {
	if len(value) <= limit {
		return value
	}
	for limit > 0 && !utf8.RuneStart(value[limit]) {
		limit--
	}
	return value[:limit]
}

// Register подключает к mux маршруты снимка нагрузки и журнала
func Register(mux *http.ServeMux, journal *Journal) {
	mux.HandleFunc("GET "+Path, func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, r, http.StatusOK, journal.Snapshot())
	})
	mux.HandleFunc("GET "+LogPath, func(w http.ResponseWriter, r *http.Request) {
		query, message := parseQuery(r)
		if message != "" {
			writeJSON(w, r, http.StatusUnprocessableEntity, map[string]string{"detail": message})
			return
		}
		writeJSON(w, r, http.StatusOK, journal.Entries(query))
	})
}

// parseQuery проверяет параметры отбора журнала; непустая строка — описание ошибки
func parseQuery(r *http.Request) (Query, string) {
	values := r.URL.Query()
	query := Query{
		Kind:  Kind(values.Get("kind")),
		Level: Level(values.Get("level")),
		Text:  strings.TrimSpace(values.Get("query")),
		Limit: defaultLimit,
	}
	if query.Kind != "" && !knownKinds[query.Kind] {
		return query, "Неизвестный вид записи"
	}
	if _, known := levelRank[query.Level]; query.Level != "" && !known {
		return query, "Неизвестная важность записи"
	}
	if utf8.RuneCountInString(query.Text) > maxQueryLength {
		return query, "Слишком длинная строка поиска"
	}
	if raw := values.Get("limit"); raw != "" {
		limit, err := strconv.Atoi(raw)
		if err != nil || limit < 1 || limit > maxLimit {
			return query, "Число записей должно быть от 1 до 500"
		}
		query.Limit = limit
	}
	return query, ""
}

// writeJSON отправляет ответ в JSON и пишет в лог ошибку записи
func writeJSON(w http.ResponseWriter, r *http.Request, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(body); err != nil {
		slog.ErrorContext(r.Context(), "Ошибка записи ответа наблюдения", "error", err)
	}
}
