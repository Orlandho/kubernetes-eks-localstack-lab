package chatapi

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
)

//go:embed knowledge/platform.json
var embeddedKnowledgeJSON []byte

const (
	maxKnowledgeEntries = 32
	maxSystemPromptLen  = 12288
)

type KnowledgeEntry struct {
	ID      string   `json:"id"`
	Topic   string   `json:"topic"`
	Title   string   `json:"title"`
	Tags    []string `json:"tags"`
	Summary string   `json:"summary"`
}

type KnowledgeBase struct {
	SchemaVersion int              `json:"schemaVersion"`
	Platform      string           `json:"platform"`
	Persona       string           `json:"persona"`
	Domain        string           `json:"domain"`
	UpdatedAt     string           `json:"updatedAt"`
	Entries       []KnowledgeEntry `json:"entries"`
}

func LoadEmbeddedKnowledge() (*KnowledgeBase, error) {
	return ParseKnowledge(embeddedKnowledgeJSON)
}

func ParseKnowledge(raw []byte) (*KnowledgeBase, error) {
	if len(raw) == 0 {
		return nil, errors.New("knowledge payload is empty")
	}

	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()

	var kb KnowledgeBase
	if err := dec.Decode(&kb); err != nil {
		return nil, fmt.Errorf("decode knowledge json: %w", err)
	}

	if kb.SchemaVersion != 1 {
		return nil, fmt.Errorf("unsupported knowledge schemaVersion: %d", kb.SchemaVersion)
	}
	if strings.TrimSpace(kb.Platform) == "" || strings.TrimSpace(kb.Domain) == "" {
		return nil, errors.New("knowledge platform and domain are required")
	}
	if len(kb.Entries) == 0 || len(kb.Entries) > maxKnowledgeEntries {
		return nil, fmt.Errorf("invalid knowledge entry count: %d", len(kb.Entries))
	}

	seen := make(map[string]struct{}, len(kb.Entries))
	for _, entry := range kb.Entries {
		if strings.TrimSpace(entry.ID) == "" || strings.TrimSpace(entry.Title) == "" || strings.TrimSpace(entry.Summary) == "" {
			return nil, fmt.Errorf("knowledge entry %q has missing required fields", entry.ID)
		}
		if _, dup := seen[entry.ID]; dup {
			return nil, fmt.Errorf("duplicate knowledge entry id %q", entry.ID)
		}
		seen[entry.ID] = struct{}{}
	}

	return &kb, nil
}

func (kb *KnowledgeBase) SystemInstruction() string {
	var b strings.Builder
	b.WriteString("You are the KubeAtlas Ops Copilot, an accurate, concise cloud-native platform assistant for ")
	b.WriteString(kb.Platform)
	b.WriteString(" (")
	b.WriteString(kb.Domain)
	b.WriteString("). ")
	b.WriteString("Answer strictly using the curated platform context below. Never invent credentials, secrets, personal data, or unverified deployments. ")
	b.WriteString("Reply in the user's language (English or Spanish) in crisp technical prose.\n\n")
	b.WriteString("Curated Platform Knowledge:\n")

	for _, entry := range kb.Entries {
		line := fmt.Sprintf("- [%s | %s] %s: %s\n", entry.Topic, entry.ID, entry.Title, entry.Summary)
		if b.Len()+len(line) > maxSystemPromptLen {
			break
		}
		b.WriteString(line)
	}

	return b.String()
}

func (kb *KnowledgeBase) MatchEntries(query string, limit int) []KnowledgeEntry {
	if limit <= 0 {
		limit = 3
	}
	normalized := strings.ToLower(query)
	tokens := strings.FieldsFunc(normalized, func(r rune) bool {
		return (r < 'a' || r > 'z') && (r < '0' || r > '9') && r != '-' && r != '_'
	})

	type scored struct {
		entry KnowledgeEntry
		score int
		idx   int
	}

	results := make([]scored, 0, len(kb.Entries))
	for i, entry := range kb.Entries {
		score := 0
		titleLower := strings.ToLower(entry.Title)
		summaryLower := strings.ToLower(entry.Summary)
		topicLower := strings.ToLower(entry.Topic)

		for _, tok := range tokens {
			if len(tok) < 2 {
				continue
			}
			for _, tag := range entry.Tags {
				if tok == strings.ToLower(tag) || strings.Contains(strings.ToLower(tag), tok) {
					score += 4
				}
			}
			if strings.Contains(topicLower, tok) {
				score += 3
			}
			if strings.Contains(titleLower, tok) {
				score += 2
			}
			if strings.Contains(summaryLower, tok) {
				score += 1
			}
		}

		results = append(results, scored{entry: entry, score: score, idx: i})
	}

	sort.Slice(results, func(i, j int) bool {
		if results[i].score != results[j].score {
			return results[i].score > results[j].score
		}
		return results[i].idx < results[j].idx
	})

	matched := make([]KnowledgeEntry, 0, limit)
	for _, r := range results {
		if r.score > 0 && len(matched) < limit {
			matched = append(matched, r.entry)
		}
	}

	if len(matched) == 0 {
		for i := 0; i < len(kb.Entries) && i < limit; i++ {
			matched = append(matched, kb.Entries[i])
		}
	}

	return matched
}
