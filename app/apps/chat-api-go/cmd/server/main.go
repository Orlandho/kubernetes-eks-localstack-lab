package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	chatapi "github.com/kubeatlas/kubeatlas-platform/apps/chat-api-go"
)

func main() {
	healthcheck := flag.Bool("healthcheck", false, "probe local /healthz endpoint and exit 0 on HTTP 200")
	flag.Parse()

	cfg := chatapi.LoadConfigFromEnv()

	if *healthcheck {
		client := &http.Client{Timeout: 3 * time.Second}
		resp, err := client.Get("http://127.0.0.1:" + cfg.Port + "/healthz")
		if err != nil {
			fmt.Fprintf(os.Stderr, "healthcheck failed: %v\n", err)
			os.Exit(1)
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			fmt.Fprintf(os.Stderr, "healthcheck status: %d\n", resp.StatusCode)
			os.Exit(1)
		}
		os.Exit(0)
	}

	kb, err := chatapi.LoadEmbeddedKnowledge()
	if err != nil {
		log.Fatalf("fatal: load curated knowledge: %v", err)
	}

	handler, err := chatapi.NewServer(cfg, kb, nil, nil)
	if err != nil {
		log.Fatalf("fatal: initialize server: %v", err)
	}

	httpServer := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	mode := "demo"
	if cfg.GeminiAPIKey != "" {
		mode = "gemini"
	}
	log.Printf(`{"service":"kubeatlas-chat-go","event":"startup","port":%q,"mode":%q,"model":%q,"knowledgeEntries":%d}`,
		cfg.Port, mode, cfg.GeminiModel, len(kb.Entries))

	errCh := make(chan error, 1)
	go func() {
		if serveErr := httpServer.ListenAndServe(); serveErr != nil && !errors.Is(serveErr, http.ErrServerClosed) {
			errCh <- serveErr
		}
		close(errCh)
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)

	select {
	case sig := <-sigCh:
		log.Printf(`{"service":"kubeatlas-chat-go","event":"shutdown","signal":%q}`, sig.String())
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = httpServer.Shutdown(ctx)
	case serveErr := <-errCh:
		if serveErr != nil {
			log.Fatalf("fatal: server failed: %v", serveErr)
		}
	}
}
