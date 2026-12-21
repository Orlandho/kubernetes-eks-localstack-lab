package chatapi

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func testConfig() Config {
	return Config{
		Port:            "8081",
		AllowedOrigins:  []string{"http://localhost:8080"},
		GeminiModel:     DefaultGeminiModel,
		SigningSecret:   []byte("kubeatlas-test-signing-secret-at-least-32-bytes"),
		RateLimitPerMin: 5,
		SessionTTL:      15 * time.Minute,
	}
}

func TestEmbeddedKnowledgeValidation(t *testing.T) {
	kb, err := LoadEmbeddedKnowledge()
	if err != nil {
		t.Fatalf("expected valid embedded knowledge, got error: %v", err)
	}
	if len(kb.Entries) < 5 {
		t.Fatalf("expected at least 5 knowledge entries, got %d", len(kb.Entries))
	}
	if !strings.Contains(kb.SystemInstruction(), "KubeAtlas") {
		t.Fatalf("expected system instruction to reference KubeAtlas")
	}

	if _, err := ParseKnowledge([]byte(`{"schemaVersion":99,"entries":[]}`)); err == nil {
		t.Fatalf("expected unsupported schemaVersion to fail closed")
	}
}

func TestKubernetesProbes(t *testing.T) {
	kb, err := LoadEmbeddedKnowledge()
	if err != nil {
		t.Fatal(err)
	}
	srv, err := NewServer(testConfig(), kb, NewDemoProvider(kb, 0), nil)
	if err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		path   string
		expect string
	}{
		{"/healthz", `"status":"alive"`},
		{"/readyz", `"status":"ready"`},
	} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, tc.path, nil)
		srv.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s expected 200, got %d", tc.path, rec.Code)
		}
		if !strings.Contains(rec.Body.String(), tc.expect) {
			t.Fatalf("%s expected body containing %s, got %s", tc.path, tc.expect, rec.Body.String())
		}
	}
}

func TestAnonymousSessionAndDemoSSEStream(t *testing.T) {
	kb, err := LoadEmbeddedKnowledge()
	if err != nil {
		t.Fatal(err)
	}
	srv, err := NewServer(testConfig(), kb, NewDemoProvider(kb, 0), nil)
	if err != nil {
		t.Fatal(err)
	}

	// 1. Issue anonymous session
	sessRec := httptest.NewRecorder()
	sessReq := httptest.NewRequest(http.MethodPost, "/api/v1/chat/session", nil)
	sessReq.Header.Set("Origin", "http://localhost:8080")
	srv.ServeHTTP(sessRec, sessReq)

	if sessRec.Code != http.StatusCreated {
		t.Fatalf("expected 201 Created, got %d (%s)", sessRec.Code, sessRec.Body.String())
	}
	var sess AnonymousSession
	if err := json.Unmarshal(sessRec.Body.Bytes(), &sess); err != nil {
		t.Fatalf("decode session json: %v", err)
	}
	if sess.SessionID == "" || sess.Token == "" {
		t.Fatalf("expected non-empty sessionId and sessionToken")
	}

	// 2. Stream SSE response in demo mode
	body := bytes.NewBufferString(`{"message":"How does Kubernetes readiness work in KubeAtlas?"}`)
	streamRec := httptest.NewRecorder()
	streamReq := httptest.NewRequest(http.MethodPost, "/api/v1/chat/stream", body)
	streamReq.Header.Set("Origin", "http://localhost:8080")
	streamReq.Header.Set("Content-Type", "application/json")
	streamReq.Header.Set(SessionHeaderName, sess.Token)
	srv.ServeHTTP(streamRec, streamReq)

	if streamRec.Code != http.StatusOK {
		t.Fatalf("expected 200 OK for SSE stream, got %d (%s)", streamRec.Code, streamRec.Body.String())
	}
	if ct := streamRec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/event-stream") {
		t.Fatalf("expected text/event-stream content-type, got %q", ct)
	}

	raw := streamRec.Body.String()
	for _, marker := range []string{"event: accepted", "event: delta", "event: done", "Kubernetes"} {
		if !strings.Contains(raw, marker) {
			t.Fatalf("expected SSE output to contain %q, got:\n%s", marker, raw)
		}
	}
}

func TestCORSOriginAndEdgeShieldEnforcement(t *testing.T) {
	kb, err := LoadEmbeddedKnowledge()
	if err != nil {
		t.Fatal(err)
	}
	cfg := testConfig()
	cfg.EdgeShieldSecret = "edge-shield-top-secret-token-for-testing"
	srv, err := NewServer(cfg, kb, NewDemoProvider(kb, 0), nil)
	if err != nil {
		t.Fatal(err)
	}

	// Unauthorized origin blocked
	recOrigin := httptest.NewRecorder()
	reqOrigin := httptest.NewRequest(http.MethodPost, "/api/v1/chat/session", nil)
	reqOrigin.Header.Set("Origin", "https://evil.example")
	srv.ServeHTTP(recOrigin, reqOrigin)
	if recOrigin.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for disallowed origin, got %d", recOrigin.Code)
	}

	// Missing shield header blocked
	recNoShield := httptest.NewRecorder()
	reqNoShield := httptest.NewRequest(http.MethodPost, "/api/v1/chat/session", nil)
	reqNoShield.Header.Set("Origin", "http://localhost:8080")
	srv.ServeHTTP(recNoShield, reqNoShield)
	if recNoShield.Code != http.StatusForbidden {
		t.Fatalf("expected 403 without edge shield, got %d", recNoShield.Code)
	}

	// Valid shield header allowed
	recShield := httptest.NewRecorder()
	reqShield := httptest.NewRequest(http.MethodPost, "/api/v1/chat/session", nil)
	reqShield.Header.Set("Origin", "http://localhost:8080")
	reqShield.Header.Set(EdgeShieldHeader, cfg.EdgeShieldSecret)
	srv.ServeHTTP(recShield, reqShield)
	if recShield.Code != http.StatusCreated {
		t.Fatalf("expected 201 with valid edge shield, got %d", recShield.Code)
	}
}

func TestRateLimitingAndTamperedSession(t *testing.T) {
	kb, err := LoadEmbeddedKnowledge()
	if err != nil {
		t.Fatal(err)
	}
	cfg := testConfig()
	cfg.RateLimitPerMin = 2
	srv, err := NewServer(cfg, kb, NewDemoProvider(kb, 0), nil)
	if err != nil {
		t.Fatal(err)
	}

	// Tampered token rejected
	recBad := httptest.NewRecorder()
	reqBad := httptest.NewRequest(http.MethodPost, "/api/v1/chat/stream", strings.NewReader(`{"message":"hello"}`))
	reqBad.Header.Set(SessionHeaderName, "anon_00000000000000000000000000000000.9999999999.tampered")
	srv.ServeHTTP(recBad, reqBad)
	if recBad.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for tampered token, got %d", recBad.Code)
	}

	// Issue valid session
	sessRec := httptest.NewRecorder()
	srv.ServeHTTP(sessRec, httptest.NewRequest(http.MethodPost, "/api/v1/chat/session", nil))
	var sess AnonymousSession
	_ = json.Unmarshal(sessRec.Body.Bytes(), &sess)

	for i := 0; i < 3; i++ {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/api/v1/chat/stream", strings.NewReader(`{"message":"status"}`))
		req.Header.Set(SessionHeaderName, sess.Token)
		srv.ServeHTTP(rec, req)
		if i < 2 && rec.Code != http.StatusOK {
			t.Fatalf("request %d expected 200, got %d", i, rec.Code)
		}
		if i == 2 {
			if rec.Code != http.StatusTooManyRequests {
				t.Fatalf("request 3 expected 429, got %d", rec.Code)
			}
			if rec.Header().Get("Retry-After") == "" {
				t.Fatalf("expected Retry-After header on 429")
			}
		}
	}
}

func TestGeminiProviderStreamsVisibleTextAndFiltersThoughts(t *testing.T) {
	kb, err := LoadEmbeddedKnowledge()
	if err != nil {
		t.Fatal(err)
	}

	var receivedKey string
	var receivedBody string
	mockGemini := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		receivedKey = r.Header.Get("x-goog-api-key")
		b, _ := io.ReadAll(r.Body)
		receivedBody = string(b)

		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"internal secret thought\",\"thought\":true},{\"text\":\"KubeAtlas runs on EKS \"}]}}]}\n\n")
		_, _ = io.WriteString(w, "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"with non-root probes.\"}]},\"finishReason\":\"STOP\"}]}\n\n")
	}))
	defer mockGemini.Close()

	provider, err := NewGeminiProvider("test-gemini-key", "gemini-2.5-flash-lite", mockGemini.URL, kb, mockGemini.Client())
	if err != nil {
		t.Fatal(err)
	}

	var visible strings.Builder
	info, err := provider.Stream(context.Background(), StreamRequest{Message: "Tell me about EKS"}, func(delta string) error {
		visible.WriteString(delta)
		return nil
	})
	if err != nil {
		t.Fatalf("gemini stream failed: %v", err)
	}
	if receivedKey != "test-gemini-key" {
		t.Fatalf("expected x-goog-api-key header, got %q", receivedKey)
	}
	if !strings.Contains(receivedBody, "systemInstruction") {
		t.Fatalf("expected systemInstruction in Gemini REST body")
	}
	if strings.Contains(visible.String(), "internal secret thought") {
		t.Fatalf("thought part leaked into visible stream: %q", visible.String())
	}
	if visible.String() != "KubeAtlas runs on EKS with non-root probes." {
		t.Fatalf("unexpected visible output: %q", visible.String())
	}
	if info.FinishReason != "STOP" || info.Provider != "gemini" {
		t.Fatalf("unexpected finish info: %+v", info)
	}
}
