package chatapi

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"
)

const (
	EdgeShieldHeader  = "X-KubeAtlas-Edge-Shield"
	CorrelationHeader = "X-KubeAtlas-Ref"
)

type Server struct {
	cfg      Config
	kb       *KnowledgeBase
	sessions *SessionManager
	limiter  *RateLimiter
	provider StreamProvider
	started  time.Time
	mux      *http.ServeMux
}

func NewServer(cfg Config, kb *KnowledgeBase, provider StreamProvider, now func() time.Time) (*Server, error) {
	if kb == nil {
		var err error
		kb, err = LoadEmbeddedKnowledge()
		if err != nil {
			return nil, err
		}
	}
	sessions, err := NewSessionManager(cfg.SigningSecret, cfg.SessionTTL, now)
	if err != nil {
		return nil, err
	}

	if provider == nil {
		if cfg.GeminiAPIKey != "" {
			provider, err = NewGeminiProvider(cfg.GeminiAPIKey, cfg.GeminiModel, cfg.GeminiBaseURL, kb, nil)
			if err != nil {
				return nil, err
			}
		} else {
			provider = NewDemoProvider(kb, 15*time.Millisecond)
		}
	}

	s := &Server{
		cfg:      cfg,
		kb:       kb,
		sessions: sessions,
		limiter:  NewRateLimiter(cfg.RateLimitPerMin, time.Minute, now),
		provider: provider,
		started:  time.Now().UTC(),
		mux:      http.NewServeMux(),
	}

	s.mux.HandleFunc("/healthz", s.handleHealthz)
	s.mux.HandleFunc("/readyz", s.handleReadyz)
	s.mux.HandleFunc("/api/v1/chat/session", s.handleSession)
	s.mux.HandleFunc("/api/v1/chat/stream", s.handleStream)

	return s, nil
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	ref := extractOrGenerateRef(r.Header.Get(CorrelationHeader))
	w.Header().Set(CorrelationHeader, ref)
	applySecurityHeaders(w)

	if r.URL.Path == "/healthz" || r.URL.Path == "/readyz" {
		s.mux.ServeHTTP(w, r)
		return
	}

	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin != "" {
		if !s.isOriginAllowed(origin) {
			writeJSON(w, http.StatusForbidden, map[string]string{
				"error": "ORIGIN_FORBIDDEN",
				"ref":   ref,
			})
			return
		}
		applyCORSHeaders(w, origin)
	}

	if r.Method == http.MethodOptions {
		w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-KubeAtlas-Session, X-KubeAtlas-Ref")
		w.Header().Set("Access-Control-Max-Age", "600")
		w.WriteHeader(http.StatusNoContent)
		return
	}

	if s.cfg.EdgeShieldSecret != "" {
		provided := strings.TrimSpace(r.Header.Get(EdgeShieldHeader))
		if subtle.ConstantTimeCompare([]byte(s.cfg.EdgeShieldSecret), []byte(provided)) != 1 {
			writeJSON(w, http.StatusForbidden, map[string]string{
				"error": "EDGE_SHIELD_REQUIRED",
				"ref":   ref,
			})
			return
		}
	}

	s.mux.ServeHTTP(w, r)
}

func (s *Server) handleHealthz(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "METHOD_NOT_ALLOWED"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"status":    "alive",
		"service":   "kubeatlas-chat-go",
		"uptimeSec": int(time.Since(s.started).Seconds()),
	})
}

func (s *Server) handleReadyz(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "METHOD_NOT_ALLOWED"})
		return
	}
	if s.kb == nil || s.provider == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "not_ready"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"status":           "ready",
		"service":          "kubeatlas-chat-go",
		"mode":             s.provider.Mode(),
		"model":            s.provider.Model(),
		"knowledgeEntries": len(s.kb.Entries),
	})
}

func (s *Server) handleSession(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", "POST, OPTIONS")
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "METHOD_NOT_ALLOWED"})
		return
	}

	if existingToken := s.extractSessionToken(r); existingToken != "" {
		if existing, err := s.sessions.Verify(existingToken); err == nil {
			writeJSON(w, http.StatusOK, existing)
			return
		}
	}

	clientKey := "sess:" + clientIP(r)
	if allowed, retryAfter := s.limiter.Allow(clientKey); !allowed {
		w.Header().Set("Retry-After", strconv.Itoa(retryAfter))
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "RATE_LIMITED"})
		return
	}

	sess, err := s.sessions.Issue()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "SESSION_ISSUE_FAILED"})
		return
	}

	cookieName := SessionCookieName
	if s.cfg.SecureCookie {
		cookieName = HostSessionCookieName
	}
	http.SetCookie(w, &http.Cookie{
		Name:     cookieName,
		Value:    sess.Token,
		Path:     "/",
		Expires:  sess.ExpiresAt,
		HttpOnly: true,
		Secure:   s.cfg.SecureCookie,
		SameSite: http.SameSiteStrictMode,
	})

	writeJSON(w, http.StatusCreated, sess)
}

type chatStreamPayload struct {
	Message string        `json:"message"`
	History []ChatMessage `json:"history"`
}

func (s *Server) handleStream(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", "POST, OPTIONS")
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "METHOD_NOT_ALLOWED"})
		return
	}

	token := s.extractSessionToken(r)
	sess, err := s.sessions.Verify(token)
	if err != nil {
		status := http.StatusUnauthorized
		code := "SESSION_REQUIRED"
		if errors.Is(err, ErrExpiredSession) {
			code = "SESSION_EXPIRED"
		}
		writeJSON(w, status, map[string]string{"error": code})
		return
	}

	if allowed, retryAfter := s.limiter.Allow("chat:" + sess.SessionID); !allowed {
		w.Header().Set("Retry-After", strconv.Itoa(retryAfter))
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "RATE_LIMITED"})
		return
	}

	bodyBytes, err := io.ReadAll(io.LimitReader(r.Body, MaxMessageBytes*4+1))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "INVALID_BODY"})
		return
	}
	if len(bodyBytes) > MaxMessageBytes*4 {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "PAYLOAD_TOO_LARGE"})
		return
	}

	var payload chatStreamPayload
	dec := json.NewDecoder(bytes.NewReader(bodyBytes))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&payload); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "INVALID_JSON"})
		return
	}

	msg := strings.TrimSpace(payload.Message)
	if msg == "" || len(msg) > MaxMessageBytes {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "INVALID_MESSAGE"})
		return
	}
	if len(payload.History) > MaxHistoryTurns {
		payload.History = payload.History[len(payload.History)-MaxHistoryTurns:]
	}

	flusher, ok := w.(http.Flusher)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "STREAMING_UNSUPPORTED"})
		return
	}

	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache, no-store, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)

	opID := newOperationID()
	writeSSE(w, flusher, "accepted", map[string]any{
		"operationId": opID,
		"sessionId":   sess.SessionID,
		"mode":        s.provider.Mode(),
		"model":       s.provider.Model(),
	})

	info, streamErr := s.provider.Stream(r.Context(), StreamRequest{
		Message: msg,
		History: payload.History,
	}, func(delta string) error {
		writeSSE(w, flusher, "delta", map[string]string{"text": delta})
		return nil
	})

	if streamErr != nil {
		code := "PROVIDER_UNAVAILABLE"
		if errors.Is(streamErr, context.Canceled) {
			code = "CLIENT_DISCONNECTED"
		} else if errors.Is(streamErr, context.DeadlineExceeded) {
			code = "STREAM_TIMEOUT"
		}
		writeSSE(w, flusher, "error", map[string]string{
			"operationId": opID,
			"code":        code,
		})
		return
	}

	writeSSE(w, flusher, "done", map[string]any{
		"operationId":  opID,
		"provider":     info.Provider,
		"model":        info.Model,
		"finishReason": info.FinishReason,
		"outputBytes":  info.OutputBytes,
	})
}

func (s *Server) extractSessionToken(r *http.Request) string {
	if h := strings.TrimSpace(r.Header.Get(SessionHeaderName)); h != "" {
		return h
	}
	for _, name := range []string{HostSessionCookieName, SessionCookieName} {
		if c, err := r.Cookie(name); err == nil && strings.TrimSpace(c.Value) != "" {
			return strings.TrimSpace(c.Value)
		}
	}
	return ""
}

func (s *Server) isOriginAllowed(origin string) bool {
	for _, allowed := range s.cfg.AllowedOrigins {
		if allowed == origin {
			return true
		}
	}
	return false
}

func applySecurityHeaders(w http.ResponseWriter) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
	w.Header().Set("Cache-Control", "no-store")
}

func applyCORSHeaders(w http.ResponseWriter, origin string) {
	w.Header().Set("Access-Control-Allow-Origin", origin)
	w.Header().Set("Access-Control-Allow-Credentials", "true")
	w.Header().Set("Access-Control-Expose-Headers", "X-KubeAtlas-Ref, Retry-After")
	w.Header().Set("Vary", "Origin")
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func writeSSE(w http.ResponseWriter, flusher http.Flusher, event string, data any) {
	encoded, err := json.Marshal(data)
	if err != nil {
		return
	}
	_, _ = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event, encoded)
	flusher.Flush()
}

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err != nil || host == "" {
		return "unknown"
	}
	return host
}

func extractOrGenerateRef(candidate string) string {
	trimmed := strings.TrimSpace(candidate)
	if len(trimmed) == 12 {
		valid := true
		for _, ch := range trimmed {
			if !((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f')) {
				valid = false
				break
			}
		}
		if valid {
			return trimmed
		}
	}
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func newOperationID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return "op_" + hex.EncodeToString(b)
}
