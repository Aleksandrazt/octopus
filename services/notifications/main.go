package main

import (
	"conductor/common-go/health"
	"conductor/common-go/httpserver"
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
)

const serviceName = "notifications"
const defaultPort = "8081"

func main() {
	if err := run(); err != nil {
		log.Printf("%s failed: %v", serviceName, err)
		os.Exit(1)
	}
}

func run() error {
	ctx, stop := signal.NotifyContext(
		context.Background(),
		os.Interrupt,
		syscall.SIGTERM,
	)
	defer stop()
	port := os.Getenv("PORT")
	if port == "" {
		port = defaultPort
	}

	mux := http.NewServeMux()
	mux.HandleFunc(health.Path, health.Handler(serviceName))

	return httpserver.Run(ctx, serviceName, port, mux)
}
