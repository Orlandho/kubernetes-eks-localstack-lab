package chatapi

import (
	"crypto/rand"
	"encoding/hex"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

const (
	DefaultPort             = "8081"
	DefaultGeminiModel      = "gemini-2.5-flash-lite"
	DefaultRateLimitPerMin  = 20
	DefaultSessionTTL       = 30 * time.Minute
	DefaultGeminiBaseURL    = "https://generativelanguage.googleapis.com"
	MinSigningSecretLength  = 32
	MaxMessageBytes         = 4096
	MaxHistoryTurns         = 12
	MaxProviderOutputBytes  = 16384
)

type Config struct {
	Port             string
	AllowedOrigins   []string
	GeminiAPIKey     string
	GeminiModel      string
	GeminiBaseURL    string
	SigningSecret    []byte
	EdgeShieldSecret string
	RateLimitPerMin  int
	SessionTTL       time.Duration
	SecureCookie     bool
}

func LoadConfigFromEnv() Config {
	port := strings.TrimSpace(os.Getenv("CHAT_PORT"))
	if port == "" {
		port = DefaultPort
	}

	origins := ParseOrigins(os.Getenv("CHAT_ALLOWED_ORIGINS"))
	if len(origins) == 0 {
		origins = []string{
			"http://localhost:8080",
			"http://127.0.0.1:8080",
			"http://localhost:4321",
			"http://127.0.0.1:4321",
		}
	}

	model := strings.TrimSpace(os.Getenv("GEMINI_MODEL"))
	if model == "" {
		model = DefaultGeminiModel
	}

	rateLimit := DefaultRateLimitPerMin
	if raw := strings.TrimSpace(os.Getenv("CHAT_RATE_LIMIT_PER_MIN")); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 && parsed <= 600 {
			rateLimit = parsed
		}
	}

	signingRaw := strings.TrimSpace(os.Getenv("CHAT_SIGNING_SECRET"))
	var signingSecret []byte
	if len(signingRaw) >= MinSigningSecretLength {
		signingSecret = []byte(signingRaw)
	} else {
		buf := make([]byte, 32)
		if _, err := rand.Read(buf); err != nil {
			panic("failed to generate ephemeral signing key: " + err.Error())
		}
		signingSecret = []byte(hex.EncodeToString(buf))
	}

	secureCookie := strings.EqualFold(strings.TrimSpace(os.Getenv("CHAT_SECURE_COOKIE")), "true")

	return Config{
		Port:             port,
		AllowedOrigins:   origins,
		GeminiAPIKey:     strings.TrimSpace(os.Getenv("GEMINI_API_KEY")),
		GeminiModel:      model,
		GeminiBaseURL:    DefaultGeminiBaseURL,
		SigningSecret:    signingSecret,
		EdgeShieldSecret: strings.TrimSpace(os.Getenv("EDGE_SHIELD_SECRET")),
		RateLimitPerMin:  rateLimit,
		SessionTTL:       DefaultSessionTTL,
		SecureCookie:     secureCookie,
	}
}

func ParseOrigins(raw string) []string {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	parts := strings.Split(raw, ",")
	seen := make(map[string]struct{}, len(parts))
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		candidate := strings.TrimSpace(p)
		if candidate == "" || candidate == "*" {
			continue
		}
		u, err := url.Parse(candidate)
		if err != nil {
			continue
		}
		if (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			continue
		}
		origin := u.Scheme + "://" + u.Host
		if _, dup := seen[origin]; dup {
			continue
		}
		seen[origin] = struct{}{}
		out = append(out, origin)
	}
	return out
}
