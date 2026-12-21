package chatapi

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type ChatMessage struct {
	Role string `json:"role"`
	Text string `json:"text"`
}

type StreamRequest struct {
	Message string
	History []ChatMessage
}

type FinishInfo struct {
	Provider     string
	Model        string
	FinishReason string
	OutputBytes  int
}

type StreamProvider interface {
	Mode() string
	Model() string
	Stream(ctx context.Context, req StreamRequest, emit func(delta string) error) (FinishInfo, error)
}

// DemoProvider serves deterministic, knowledge-grounded responses over SSE when GEMINI_API_KEY is unset.
type DemoProvider struct {
	kb         *KnowledgeBase
	chunkDelay time.Duration
}

func NewDemoProvider(kb *KnowledgeBase, chunkDelay time.Duration) *DemoProvider {
	return &DemoProvider{
		kb:         kb,
		chunkDelay: chunkDelay,
	}
}

func (p *DemoProvider) Mode() string  { return "demo" }
func (p *DemoProvider) Model() string { return "kubeatlas-deterministic-demo" }

func (p *DemoProvider) Stream(ctx context.Context, req StreamRequest, emit func(delta string) error) (FinishInfo, error) {
	matched := p.kb.MatchEntries(req.Message, 2)
	isSpanish := looksSpanish(req.Message)

	var b strings.Builder
	if isSpanish {
		b.WriteString("[Modo Demo Local — sin GEMINI_API_KEY]\n")
		b.WriteString("Resumen basado en el catálogo curado de ")
		b.WriteString(p.kb.Platform)
		b.WriteString(":\n\n")
	} else {
		b.WriteString("[Local Demo Mode — GEMINI_API_KEY not configured]\n")
		b.WriteString("Grounded answer from the curated ")
		b.WriteString(p.kb.Platform)
		b.WriteString(" catalog:\n\n")
	}

	for _, entry := range matched {
		b.WriteString("- ")
		b.WriteString(entry.Title)
		b.WriteString(": ")
		b.WriteString(entry.Summary)
		b.WriteString("\n")
	}

	if isSpanish {
		b.WriteString("\nConsejo EKS: configura GEMINI_API_KEY en un Kubernetes Secret para activar inferencia en vivo con Gemini SSE.")
	} else {
		b.WriteString("\nEKS Tip: inject GEMINI_API_KEY via a Kubernetes Secret to switch seamlessly to live Gemini SSE streaming.")
	}

	fullText := b.String()
	words := strings.SplitAfter(fullText, " ")
	var chunk strings.Builder
	totalBytes := 0

	flushChunk := func() error {
		if chunk.Len() == 0 {
			return nil
		}
		text := chunk.String()
		chunk.Reset()
		totalBytes += len(text)
		return emit(text)
	}

	for _, w := range words {
		select {
		case <-ctx.Done():
			return FinishInfo{}, ctx.Err()
		default:
		}
		chunk.WriteString(w)
		if chunk.Len() >= 28 {
			if err := flushChunk(); err != nil {
				return FinishInfo{}, err
			}
			if p.chunkDelay > 0 {
				select {
				case <-ctx.Done():
					return FinishInfo{}, ctx.Err()
				case <-time.After(p.chunkDelay):
				}
			}
		}
	}
	if err := flushChunk(); err != nil {
		return FinishInfo{}, err
	}

	return FinishInfo{
		Provider:     p.Mode(),
		Model:        p.Model(),
		FinishReason: "STOP",
		OutputBytes:  totalBytes,
	}, nil
}

func looksSpanish(text string) bool {
	lower := " " + strings.ToLower(text) + " "
	spanishHints := []string{" qué ", " que ", " cómo ", " como ", " arquitectura ", " seguridad ", " desplegar ", " hola ", " funciona ", " servicios ", " pruebas "}
	for _, hint := range spanishHints {
		if strings.Contains(lower, hint) {
			return true
		}
	}
	return false
}

// GeminiProvider calls Google Gemini REST v1beta streamGenerateContent?alt=sse using only Go stdlib.
type GeminiProvider struct {
	apiKey  string
	model   string
	baseURL string
	kb      *KnowledgeBase
	client  *http.Client
}

func NewGeminiProvider(apiKey, model, baseURL string, kb *KnowledgeBase, client *http.Client) (*GeminiProvider, error) {
	if strings.TrimSpace(apiKey) == "" {
		return nil, errors.New("gemini api key is required")
	}
	if strings.TrimSpace(model) == "" {
		model = DefaultGeminiModel
	}
	if strings.TrimSpace(baseURL) == "" {
		baseURL = DefaultGeminiBaseURL
	}
	if kb == nil {
		return nil, errors.New("knowledge base is required")
	}
	if client == nil {
		client = &http.Client{
			Timeout: 45 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		}
	}
	return &GeminiProvider{
		apiKey:  strings.TrimSpace(apiKey),
		model:   strings.TrimSpace(model),
		baseURL: strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		kb:      kb,
		client:  client,
	}, nil
}

func (p *GeminiProvider) Mode() string  { return "gemini" }
func (p *GeminiProvider) Model() string { return p.model }

type geminiPart struct {
	Text    string `json:"text,omitempty"`
	Thought bool   `json:"thought,omitempty"`
}

type geminiContent struct {
	Role  string       `json:"role,omitempty"`
	Parts []geminiPart `json:"parts"`
}

type geminiGenerationConfig struct {
	MaxOutputTokens int `json:"maxOutputTokens"`
}

type geminiRequestBody struct {
	SystemInstruction *geminiContent          `json:"systemInstruction,omitempty"`
	Contents          []geminiContent         `json:"contents"`
	GenerationConfig  *geminiGenerationConfig `json:"generationConfig,omitempty"`
}

type geminiResponseChunk struct {
	Candidates []struct {
		Content struct {
			Parts []geminiPart `json:"parts"`
		} `json:"content"`
		FinishReason string `json:"finishReason"`
	} `json:"candidates"`
}

func (p *GeminiProvider) Stream(ctx context.Context, req StreamRequest, emit func(delta string) error) (FinishInfo, error) {
	contents := make([]geminiContent, 0, len(req.History)+1)
	for _, turn := range req.History {
		role := "user"
		if turn.Role == "assistant" || turn.Role == "model" {
			role = "model"
		}
		contents = append(contents, geminiContent{
			Role:  role,
			Parts: []geminiPart{{Text: turn.Text}},
		})
	}
	contents = append(contents, geminiContent{
		Role:  "user",
		Parts: []geminiPart{{Text: req.Message}},
	})

	bodyStruct := geminiRequestBody{
		SystemInstruction: &geminiContent{
			Parts: []geminiPart{{Text: p.kb.SystemInstruction()}},
		},
		Contents: contents,
		GenerationConfig: &geminiGenerationConfig{
			MaxOutputTokens: 1024,
		},
	}

	payload, err := json.Marshal(bodyStruct)
	if err != nil {
		return FinishInfo{}, fmt.Errorf("marshal gemini request: %w", err)
	}

	endpoint := fmt.Sprintf("%s/v1beta/models/%s:streamGenerateContent?alt=sse", p.baseURL, url.PathEscape(p.model))
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return FinishInfo{}, fmt.Errorf("build gemini request: %w", err)
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Accept", "text/event-stream")
	httpReq.Header.Set("x-goog-api-key", p.apiKey)

	resp, err := p.client.Do(httpReq)
	if err != nil {
		return FinishInfo{}, fmt.Errorf("gemini transport error: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		_, _ = io.CopyN(io.Discard, resp.Body, 4096)
		return FinishInfo{}, fmt.Errorf("gemini upstream returned status %d", resp.StatusCode)
	}

	scanner := bufio.NewScanner(resp.Body)
	scanner.Buffer(make([]byte, 0, 64*1024), 512*1024)

	totalBytes := 0
	finishReason := ""

	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		rawData := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if rawData == "" || rawData == "[DONE]" {
			continue
		}

		var frame geminiResponseChunk
		if err := json.Unmarshal([]byte(rawData), &frame); err != nil {
			return FinishInfo{}, fmt.Errorf("decode gemini sse frame: %w", err)
		}

		for _, cand := range frame.Candidates {
			for _, part := range cand.Content.Parts {
				// Never leak hidden reasoning/thought tokens into visible chat deltas.
				if part.Thought || part.Text == "" {
					continue
				}
				if totalBytes+len(part.Text) > MaxProviderOutputBytes {
					return FinishInfo{}, errors.New("provider output exceeded byte budget")
				}
				if err := emit(part.Text); err != nil {
					return FinishInfo{}, err
				}
				totalBytes += len(part.Text)
			}
			if cand.FinishReason != "" {
				finishReason = cand.FinishReason
			}
		}
	}

	if err := scanner.Err(); err != nil {
		return FinishInfo{}, fmt.Errorf("read gemini sse stream: %w", err)
	}
	if finishReason != "STOP" && finishReason != "MAX_TOKENS" {
		return FinishInfo{}, fmt.Errorf("gemini stream ended prematurely (finishReason=%q)", finishReason)
	}
	if totalBytes == 0 {
		return FinishInfo{}, errors.New("gemini stream produced no visible output")
	}

	return FinishInfo{
		Provider:     p.Mode(),
		Model:        p.Model(),
		FinishReason: finishReason,
		OutputBytes:  totalBytes,
	}, nil
}
