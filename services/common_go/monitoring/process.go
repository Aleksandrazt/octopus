package monitoring

import (
	"bufio"
	"math"
	"os"
	"runtime"
	"runtime/metrics"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	// procStatus задаёт файл Linux со сведениями о памяти и потоках процесса
	procStatus = "/proc/self/status"
	// kibibyte переводит килобайты из /proc в байты
	kibibyte = 1024
	// rssField, peakField и threadsField задают нужные поля /proc/self/status
	rssField     = "VmRSS:"
	peakField    = "VmHWM:"
	threadsField = "Threads:"
	// cpuTotalMetric и cpuIdleMetric дают доступное и простаивающее процессорное время Go
	cpuTotalMetric = "/cpu/classes/total:cpu-seconds"
	cpuIdleMetric  = "/cpu/classes/idle:cpu-seconds"
)

// processStats описывает память в байтах (nil вне Linux) и число потоков процесса
type processStats struct {
	current *int64
	peak    *int64
	threads int
}

// readProcess читает память и потоки из /proc; вне Linux потоки — это число горутин
func readProcess() processStats {
	return parseProcStatus(procStatus)
}

// parseProcStatus разбирает файл в формате /proc/self/status
func parseProcStatus(path string) processStats {
	stats := processStats{threads: runtime.NumGoroutine()}
	file, err := os.Open(path)
	if err != nil {
		return stats
	}
	defer file.Close()
	scanner := bufio.NewScanner(file)
	for scanner.Scan() {
		fields := strings.Fields(scanner.Text())
		if len(fields) < 2 {
			continue
		}
		value, err := strconv.ParseInt(fields[1], 10, 64)
		if err != nil {
			continue
		}
		switch fields[0] {
		case rssField:
			stats.current = bytesOf(value)
		case peakField:
			stats.peak = bytesOf(value)
		case threadsField:
			stats.threads = int(value)
		}
	}
	return stats
}

// bytesOf переводит килобайты в байты
func bytesOf(kilobytes int64) *int64 {
	value := kilobytes * kibibyte
	return &value
}

// cpuMeter считает долю процессорного времени процесса между двумя замерами
type cpuMeter struct {
	mu   sync.Mutex
	wall time.Time
	busy float64
}

// newCPUMeter запоминает начальную точку отсчёта
func newCPUMeter() *cpuMeter {
	return &cpuMeter{wall: time.Now(), busy: busySeconds()}
}

// sample возвращает проценты одного ядра с прошлого замера; слишком частый замер ничего не сообщает
func (m *cpuMeter) sample() *float64 {
	m.mu.Lock()
	defer m.mu.Unlock()
	wall, busy := time.Now(), busySeconds()
	elapsed := wall.Sub(m.wall).Seconds()
	if elapsed <= 0 {
		return nil
	}
	percent := math.Round(max(0, busy-m.busy)/elapsed*1000) / 10
	m.wall, m.busy = wall, busy
	return &percent
}

// busySeconds возвращает процессорное время, занятое кодом и средой Go с запуска
func busySeconds() float64 {
	samples := []metrics.Sample{{Name: cpuTotalMetric}, {Name: cpuIdleMetric}}
	metrics.Read(samples)
	return samples[0].Value.Float64() - samples[1].Value.Float64()
}
