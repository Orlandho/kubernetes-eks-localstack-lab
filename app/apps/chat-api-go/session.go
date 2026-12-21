package chatapi

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
)

const (
	SessionCookieName     = "ka_anon"
	HostSessionCookieName = "__Host-ka_anon"
	SessionHeaderName     = "X-KubeAtlas-Session"
)

var (
	ErrInvalidSession = errors.New("invalid anonymous session token")
	ErrExpiredSession = errors.New("anonymous session expired")
)

type AnonymousSession struct {
	SessionID string    `json:"sessionId"`
	ExpiresAt time.Time `json:"expiresAt"`
	Token     string    `json:"sessionToken,omitempty"`
}

type SessionManager struct {
	secret []byte
	ttl    time.Duration
	now    func() time.Time
}

func NewSessionManager(secret []byte, ttl time.Duration, now func() time.Time) (*SessionManager, error) {
	if len(secret) < MinSigningSecretLength {
		return nil, fmt.Errorf("signing secret must be at least %d bytes", MinSigningSecretLength)
	}
	if ttl <= 0 {
		ttl = DefaultSessionTTL
	}
	if now == nil {
		now = time.Now
	}
	copied := make([]byte, len(secret))
	copy(copied, secret)
	return &SessionManager{
		secret: copied,
		ttl:    ttl,
		now:    now,
	}, nil
}

func (m *SessionManager) Issue() (AnonymousSession, error) {
	idBytes := make([]byte, 16)
	if _, err := rand.Read(idBytes); err != nil {
		return AnonymousSession{}, fmt.Errorf("generate session id: %w", err)
	}
	sessionID := "anon_" + hex.EncodeToString(idBytes)
	expiresAt := m.now().UTC().Add(m.ttl).Truncate(time.Second)
	token := m.sign(sessionID, expiresAt.Unix())
	return AnonymousSession{
		SessionID: sessionID,
		ExpiresAt: expiresAt,
		Token:     token,
	}, nil
}

func (m *SessionManager) Verify(token string) (AnonymousSession, error) {
	parts := strings.Split(strings.TrimSpace(token), ".")
	if len(parts) != 3 {
		return AnonymousSession{}, ErrInvalidSession
	}
	sessionID := parts[0]
	expUnix, err := strconv.ParseInt(parts[1], 10, 64)
	if err != nil || !strings.HasPrefix(sessionID, "anon_") || len(sessionID) != 37 {
		return AnonymousSession{}, ErrInvalidSession
	}

	expected := m.sign(sessionID, expUnix)
	if subtle.ConstantTimeCompare([]byte(expected), []byte(strings.TrimSpace(token))) != 1 {
		return AnonymousSession{}, ErrInvalidSession
	}

	expiresAt := time.Unix(expUnix, 0).UTC()
	if !expiresAt.After(m.now().UTC()) {
		return AnonymousSession{}, ErrExpiredSession
	}

	return AnonymousSession{
		SessionID: sessionID,
		ExpiresAt: expiresAt,
		Token:     strings.TrimSpace(token),
	}, nil
}

func (m *SessionManager) sign(sessionID string, expUnix int64) string {
	payload := sessionID + "." + strconv.FormatInt(expUnix, 10)
	mac := hmac.New(sha256.New, m.secret)
	_, _ = mac.Write([]byte("kubeatlas-anon-v1\x00" + payload))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return payload + "." + sig
}
