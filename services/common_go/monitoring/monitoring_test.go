// Пакет monitoring проверяет журнал, маршруты наблюдения и перенос событий slog
package monitoring

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// fixedClock возвращает часы, которые можно сдвигать в тесте
func fixedClock(start time.Time) (func() time.Time, func(time.Duration)) {
	current := start
	return func() time.Time { return current }, func(step time.Duration) { current = current.Add(step) }
}

// TestJournalFiltersNewestFirst проверяет отбор по виду, важности и подстроке
func TestJournalFiltersNewestFirst(t *testing.T) {
	now, _ := fixedClock(time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC))
	journal := newJournal("svc", 10, now)
	journal.Request(http.MethodGet, "/a", http.StatusOK, 5*time.Millisecond)
	journal.Event(LevelError, "Ошибка Redis")
	journal.Request(http.MethodPost, "/b", http.StatusNotFound, time.Millisecond)

	all := journal.Entries(Query{Limit: 10})
	if len(all) != 3 || *all[0].Path != "/b" {
		t.Fatalf("expected newest first, got %+v", all)
	}
	warnings := journal.Entries(Query{Level: LevelWarning, Limit: 10})
	if len(warnings) != 2 {
		t.Fatalf("expected warning and error, got %d", len(warnings))
	}
	events := journal.Entries(Query{Kind: KindEvent, Text: "redis", Limit: 10})
	if len(events) != 1 || events[0].Text != "Ошибка Redis" {
		t.Fatalf("unexpected events %+v", events)
	}
	if limited := journal.Entries(Query{Limit: 1}); len(limited) != 1 {
		t.Fatalf("limit ignored: %d", len(limited))
	}
}

// TestJournalDropsOldestAndCounts проверяет вытеснение старых записей и счётчики
func TestJournalDropsOldestAndCounts(t *testing.T) {
	now, advance := fixedClock(time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC))
	journal := newJournal("svc", 2, now)
	journal.Request(http.MethodGet, "/old", http.StatusInternalServerError, 10*time.Millisecond)
	advance(2 * time.Minute)
	journal.Request(http.MethodGet, "/new", http.StatusOK, 30*time.Millisecond)
	journal.Event(LevelWarning, "Внимание")

	if entries := journal.Entries(Query{Limit: 10}); len(entries) != 2 {
		t.Fatalf("expected 2 entries after overflow, got %d", len(entries))
	}
	snapshot := journal.Snapshot()
	if snapshot.RequestsTotal != 2 || snapshot.ErrorsTotal != 1 || snapshot.WarningsTotal != 1 {
		t.Fatalf("unexpected totals %+v", snapshot)
	}
	if snapshot.RequestsLastMinute != 1 || *snapshot.AverageMs != 30 || *snapshot.P95Ms != 30 {
		t.Fatalf("unexpected timings %+v", snapshot)
	}
	if snapshot.Service != "svc" || snapshot.UptimeSeconds != 120 {
		t.Fatalf("unexpected identity %+v", snapshot)
	}
}

// TestRoutesServeSnapshotAndLog проверяет маршруты /monitoring и /monitoring/log через прослойку
func TestRoutesServeSnapshotAndLog(t *testing.T) {
	journal := NewJournal("task-manager")
	mux := http.NewServeMux()
	mux.HandleFunc("/work", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusTeapot) })
	Register(mux, journal)
	server := httptest.NewServer(Middleware(journal, mux))
	defer server.Close()

	get(t, server.URL+"/work?search=%D0%9C", http.StatusTeapot)
	var snapshot map[string]any
	decode(t, get(t, server.URL+Path, http.StatusOK), &snapshot)
	for _, field := range []string{"service", "started_at", "memory_bytes", "cpu_percent", "p95_ms"} {
		if _, ok := snapshot[field]; !ok {
			t.Fatalf("snapshot misses %s: %v", field, snapshot)
		}
	}
	if snapshot["requests_total"] != 1.0 {
		t.Fatalf("monitoring requests must not be journaled: %v", snapshot)
	}
	var entries []Entry
	decode(t, get(t, server.URL+LogPath+"?kind=request&level=warning&limit=5", http.StatusOK), &entries)
	if len(entries) != 1 || *entries[0].Path != "/work?search=%D0%9C" || *entries[0].Status != http.StatusTeapot {
		t.Fatalf("unexpected log %+v", entries)
	}
	get(t, server.URL+LogPath+"?limit=0", http.StatusUnprocessableEntity)
	get(t, server.URL+LogPath+"?level=loud", http.StatusUnprocessableEntity)
}

// TestLogHandlerCopiesEvents проверяет перенос записей slog в журнал с атрибутами
func TestLogHandlerCopiesEvents(t *testing.T) {
	journal := NewJournal("svc")
	var output bytes.Buffer
	logger := slog.New(NewLogHandler(slog.NewTextHandler(&output, nil), journal)).With("operation", "Диспетчеризация")
	logger.Error("Ошибка повторяемой операции", "error", "redis down")

	entries := journal.Entries(Query{Limit: 10})
	want := "Ошибка повторяемой операции: operation=Диспетчеризация error=redis down"
	if len(entries) != 1 || entries[0].Level != LevelError || entries[0].Text != want {
		t.Fatalf("unexpected entries %+v", entries)
	}
	if output.Len() == 0 {
		t.Fatal("wrapped handler did not receive the record")
	}
}

// TestParseProcStatus проверяет разбор памяти и потоков из /proc
func TestParseProcStatus(t *testing.T) {
	path := filepath.Join(t.TempDir(), "status")
	content := "Name:\ttask-manager\nVmHWM:\t    2048 kB\nVmRSS:\t    1024 kB\nThreads:\t7\n"
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	stats := parseProcStatus(path)
	if *stats.current != 1024*1024 || *stats.peak != 2048*1024 || stats.threads != 7 {
		t.Fatalf("unexpected stats %+v", stats)
	}
	if missing := parseProcStatus(filepath.Join(t.TempDir(), "none")); missing.current != nil {
		t.Fatalf("expected no memory outside Linux, got %+v", missing)
	}
}

// get выполняет GET и проверяет код ответа
func get(t *testing.T, url string, status int) []byte {
	t.Helper()
	response, err := http.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != status {
		t.Fatalf("%s: got %d, want %d: %s", url, response.StatusCode, status, body)
	}
	return body
}

// decode разбирает JSON ответа
func decode(t *testing.T, body []byte, target any) {
	t.Helper()
	if err := json.Unmarshal(body, target); err != nil {
		t.Fatalf("decode %s: %v", body, err)
	}
}

// TestServiceUnavailableIsWarning проверяет, что 503 — предупреждение, а 500 — ошибка
func TestServiceUnavailableIsWarning(t *testing.T) {
	cases := map[int]Level{
		http.StatusOK:                  LevelInfo,
		http.StatusNotFound:            LevelWarning,
		http.StatusServiceUnavailable:  LevelWarning,
		http.StatusInternalServerError: LevelError,
	}
	for status, want := range cases {
		if got := statusLevel(status); got != want {
			t.Errorf("statusLevel(%d) = %q, want %q", status, got, want)
		}
	}
}
