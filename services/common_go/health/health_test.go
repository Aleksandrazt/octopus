// Пакет health_test проверяет HTTP-обработчик состояния
package health_test

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"conductor/common-go/health"
)

// TestHandlerGET проверяет успешный ответ на запрос GET
func TestHandlerGET(t *testing.T) {
	for _, serviceName := range []string{"task-manager", "execution-worker"} {
		t.Run(serviceName, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodGet, health.Path, nil)
			recorder := httptest.NewRecorder()

			health.Handler(serviceName).ServeHTTP(recorder, request)

			if recorder.Code != http.StatusOK {
				t.Fatalf("status: got %d, want 200", recorder.Code)
			}

			if got := recorder.Header().Get("Content-Type"); got != "application/json" {
				t.Errorf("Content-Type: got %q, want application/json", got)
			}

			var response health.Response
			if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
				t.Fatalf("decode response: %v", err)
			}

			if response.Status != health.StatusOK {
				t.Errorf("status: got %q, want ok", response.Status)
			}

			if response.Service != serviceName {
				t.Errorf("service: got %q, want %q", response.Service, serviceName)
			}
		})
	}
}

// TestHandlerRejectsUnsupportedMethods проверяет отказ для неподдерживаемых методов
func TestHandlerRejectsUnsupportedMethods(t *testing.T) {
	for _, method := range []string{
		http.MethodPost,
		http.MethodPut,
		http.MethodDelete,
	} {
		t.Run(method, func(t *testing.T) {
			request := httptest.NewRequest(method, health.Path, nil)
			recorder := httptest.NewRecorder()

			health.Handler("task-manager").ServeHTTP(recorder, request)

			if recorder.Code != http.StatusMethodNotAllowed {
				t.Errorf("status: got %d, want 405", recorder.Code)
			}

			if got := recorder.Header().Get("Allow"); got != http.MethodGet {
				t.Errorf("Allow: got %q, want GET", got)
			}
		})
	}
}

// failingWriter имитирует ошибку записи HTTP-ответа
type failingWriter struct {
	*httptest.ResponseRecorder
	writeCalled bool
}

// Write имитирует сбой при записи тела HTTP-ответа
func (w *failingWriter) Write(_ []byte) (int, error) {
	w.writeCalled = true
	return 0, errors.New("test write failure")
}

// TestHandlerWriteError проверяет обработку ошибки записи ответа
func TestHandlerWriteError(t *testing.T) {
	writer := &failingWriter{
		ResponseRecorder: httptest.NewRecorder(),
	}

	request := httptest.NewRequest(http.MethodGet, health.Path, nil)

	health.Handler("task-manager").ServeHTTP(writer, request)

	if !writer.writeCalled {
		t.Fatal("expected an attempt to write the response")
	}
}
