package monitoring

import (
	"fmt"
	"math"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	// journalSize ограничивает число записей в памяти: после перезапуска журнал начинается заново
	journalSize = 1000
	// timingWindow задаёт окно, по запросам которого считается время ответа
	timingWindow = 5 * time.Minute
	// p95Share задаёт долю для 95-го перцентиля
	p95Share = 0.95
	// warningStatus и errorStatus задают коды ответа, с которых запрос — предупреждение и ошибка
	warningStatus = 400
	errorStatus   = 500
)

// Journal хранит последние записи журнала, новые в конце; счётчики считаются с запуска
type Journal struct {
	service   string
	now       func() time.Time
	startedAt time.Time
	cpu       *cpuMeter

	mu       sync.Mutex
	entries  []Entry
	size     int
	requests int
	errors   int
	warnings int
}

// NewJournal создаёт пустой журнал сервиса
func NewJournal(service string) *Journal {
	return newJournal(service, journalSize, func() time.Time { return time.Now().UTC() })
}

// newJournal создаёт журнал заданного размера с подменяемыми часами
func newJournal(service string, size int, now func() time.Time) *Journal {
	return &Journal{service: service, now: now, startedAt: now(), cpu: newCPUMeter(), size: size}
}

// Service возвращает имя сервиса журнала
func (j *Journal) Service() string {
	return j.service
}

// statusLevel определяет важность запроса по коду ответа; 503 — временная
// недоступность (например, база перезапускается), а не сбой сервиса
func statusLevel(status int) Level {
	switch {
	case status >= errorStatus && status != http.StatusServiceUnavailable:
		return LevelError
	case status >= warningStatus:
		return LevelWarning
	default:
		return LevelInfo
	}
}

// Request записывает обработанный HTTP-запрос
func (j *Journal) Request(method, path string, status int, duration time.Duration) {
	ms := math.Round(float64(duration.Microseconds())/100) / 10
	entry := Entry{
		At:         j.now(),
		Level:      statusLevel(status),
		Kind:       KindRequest,
		Text:       fmt.Sprintf("%s %s → %d · %.0f мс", method, path, status, ms),
		Method:     &method,
		Path:       &path,
		Status:     &status,
		DurationMs: &ms,
	}
	j.append(entry, true)
}

// Event записывает событие кода сервиса
func (j *Journal) Event(level Level, text string) {
	j.append(Entry{At: j.now(), Level: level, Kind: KindEvent, Text: text}, false)
}

// append добавляет запись, вытесняя самую старую, и обновляет счётчики
func (j *Journal) append(entry Entry, request bool) {
	j.mu.Lock()
	defer j.mu.Unlock()
	if request {
		j.requests++
	}
	switch entry.Level {
	case LevelError:
		j.errors++
	case LevelWarning:
		j.warnings++
	}
	if len(j.entries) >= j.size {
		j.entries = j.entries[1:]
	}
	j.entries = append(j.entries, entry)
}

// Entries возвращает записи под отбор, сначала новые
func (j *Journal) Entries(query Query) []Entry {
	needle := strings.ToLower(query.Text)
	rank := levelRank[query.Level]
	j.mu.Lock()
	defer j.mu.Unlock()
	chosen := make([]Entry, 0, min(query.Limit, len(j.entries)))
	for i := len(j.entries) - 1; i >= 0 && len(chosen) < query.Limit; i-- {
		entry := j.entries[i]
		if (query.Kind == "" || entry.Kind == query.Kind) &&
			levelRank[entry.Level] >= rank &&
			strings.Contains(strings.ToLower(entry.Text), needle) {
			chosen = append(chosen, entry)
		}
	}
	return chosen
}

// Snapshot возвращает нагрузку, память и время ответа на этот момент
func (j *Journal) Snapshot() Snapshot {
	now := j.now()
	durations, lastMinute := j.recentTimings(now)
	memory := readProcess()
	result := Snapshot{
		Service:            j.service,
		StartedAt:          j.startedAt,
		UptimeSeconds:      now.Sub(j.startedAt).Seconds(),
		MemoryBytes:        memory.current,
		PeakMemoryBytes:    memory.peak,
		CPUPercent:         j.cpu.sample(),
		Threads:            memory.threads,
		RequestsLastMinute: lastMinute,
		AverageMs:          average(durations),
		P95Ms:              percentile(durations, p95Share),
	}
	j.mu.Lock()
	result.RequestsTotal, result.ErrorsTotal, result.WarningsTotal = j.requests, j.errors, j.warnings
	j.mu.Unlock()
	return result
}

// recentTimings собирает длительности запросов окна и число запросов за последнюю минуту
func (j *Journal) recentTimings(now time.Time) ([]float64, int) {
	j.mu.Lock()
	defer j.mu.Unlock()
	var durations []float64
	lastMinute := 0
	for _, entry := range j.entries {
		age := now.Sub(entry.At)
		if entry.Kind != KindRequest || age > timingWindow {
			continue
		}
		durations = append(durations, *entry.DurationMs)
		if age <= time.Minute {
			lastMinute++
		}
	}
	return durations, lastMinute
}

// average возвращает среднее с точностью до десятых или nil для пустого набора
func average(values []float64) *float64 {
	if len(values) == 0 {
		return nil
	}
	total := 0.0
	for _, value := range values {
		total += value
	}
	result := math.Round(total/float64(len(values))*10) / 10
	return &result
}

// percentile возвращает значение, ниже которого лежит доля share значений, или nil
func percentile(values []float64, share float64) *float64 {
	if len(values) == 0 {
		return nil
	}
	ordered := append([]float64(nil), values...)
	sort.Float64s(ordered)
	result := ordered[min(len(ordered)-1, int(float64(len(ordered))*share))]
	return &result
}
