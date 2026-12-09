package app

import "os"

// LoadPort читает настроенный порт или возвращает заданное значение по умолчанию
func LoadPort(defaultPort string) string {
	if port := os.Getenv("PORT"); port != "" {
		return port
	}
	return defaultPort
}
