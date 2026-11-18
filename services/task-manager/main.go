package main

import (
	"conductor/common-go/health"
	"conductor/common-go/httpserver"
	"log"
	"net/http"
	"os"
)

const serviceName = "task-manager"
const defaultPort = "8080"

func main() {
	if err := run(); err != nil {
		log.Printf("%s failed: %v", serviceName, err)
		os.Exit(1)
	}
}

func run() error {
	port := os.Getenv("PORT")
	if port == "" {
		port = defaultPort
	}

	mux := http.NewServeMux()
	mux.HandleFunc(health.Path, health.Handler(serviceName))

	return httpserver.Run(serviceName, port, mux)
}
