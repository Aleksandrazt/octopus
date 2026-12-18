package main

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"testing"
	"time"
)

// TestParseWorkerURLs проверяет очистку списка воркеров и ошибку пустого списка
func TestParseWorkerURLs(t *testing.T) {
	for _, tc := range []struct {
		name    string
		raw     string
		want    []string
		wantErr error
	}{
		{"повторы и пробелы", " http://a , http://b,http://a,", []string{"http://a", "http://b"}, nil},
		{"пустой список", " , ", nil, ErrNoWorkers},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := parseWorkerURLs(tc.raw)
			if !errors.Is(err, tc.wantErr) {
				t.Fatalf("ошибка: получено %v, ожидалось %v", err, tc.wantErr)
			}
			if !slices.Equal(got, tc.want) {
				t.Fatalf("получено %v, ожидалось %v", got, tc.want)
			}
		})
	}
}

// TestReadTimeout проверяет разбор бюджета и сохранение причины ошибки
func TestReadTimeout(t *testing.T) {
	for _, tc := range []struct {
		name           string
		value          string
		defaultSeconds int
		want           time.Duration
		wantErr        bool
		wantParseCause bool
	}{
		{"значение по умолчанию", "", 4, 4 * time.Second, false, false},
		{"заданное значение", "9", 4, 9 * time.Second, false, false},
		{"ноль", "0", 4, 0, true, false},
		{"отрицательное значение", "-1", 4, 0, true, false},
		{"не число", "abc", 4, 0, true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("TASK_MANAGER_TEST_SECONDS", tc.value)
			got, err := readTimeout("TASK_MANAGER_TEST_SECONDS", tc.defaultSeconds)
			if gotErr := errors.Is(err, ErrInvalidTimeout); gotErr != tc.wantErr {
				t.Fatalf("ошибка: получено %v, ожидалась %v", err, tc.wantErr)
			}
			var numErr *strconv.NumError
			if gotCause := errors.As(err, &numErr); gotCause != tc.wantParseCause {
				t.Fatalf("причина: получено %v, ожидалась ошибка strconv=%v", err, tc.wantParseCause)
			}
			if got != tc.want {
				t.Fatalf("получено %v, ожидалось %v", got, tc.want)
			}
		})
	}
}

// TestLoadConfigReadsSecrets проверяет чтение пароля Redis и токена Worker из переменных и файлов
func TestLoadConfigReadsSecrets(t *testing.T) {
	tokenFile := filepath.Join(t.TempDir(), "worker_token")
	if err := os.WriteFile(tokenFile, []byte("worker-secret\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("REDIS_PASSWORD", "redis-secret")
	t.Setenv("WORKER_TOKEN", "")
	t.Setenv("WORKER_TOKEN_FILE", tokenFile)

	cfg, err := loadConfig()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.redisPassword != "redis-secret" || cfg.workerToken != "worker-secret" {
		t.Fatalf("получено redis=%q worker=%q", cfg.redisPassword, cfg.workerToken)
	}
}

// TestLoadConfigRejectsMissingSecretFile проверяет ошибку, если указанный файл секрета не прочитать
func TestLoadConfigRejectsMissingSecretFile(t *testing.T) {
	t.Setenv("REDIS_PASSWORD", "")
	t.Setenv("REDIS_PASSWORD_FILE", filepath.Join(t.TempDir(), "missing"))

	if _, err := loadConfig(); err == nil {
		t.Fatal("ожидалась ошибка чтения файла секрета")
	}
}
