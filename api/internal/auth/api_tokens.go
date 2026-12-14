package auth

import (
	"context"
	"fmt"
	"time"
)

const (
	ScopeRead          = "read"
	ScopeJournalWrite  = "journal:write"
	ScopeWeighInIngest = "weigh_ins:ingest"
)

const apiTokenPrefix = "bt_"

type APIToken struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Scopes    []string  `json:"scopes"`
	CreatedAt time.Time `json:"createdAt"`
	ExpiresAt time.Time `json:"expiresAt"`
}

type APITokenRepository interface {
	CreateAPIToken(context.Context, string, string, []byte, []string, time.Time) (APIToken, error)
	ListAPITokens(context.Context, string) ([]APIToken, error)
	RevokeAPIToken(context.Context, string, string) (bool, error)
	AuthenticateAPIToken(context.Context, []byte) (User, []string, error)
}

func GenerateAPIToken() (string, []byte, error) {
	random, _, err := GenerateSessionToken(nil)
	if err != nil {
		return "", nil, fmt.Errorf("generate API token: %w", err)
	}
	token := apiTokenPrefix + random
	return token, HashSessionToken(token), nil
}

func APITokenHash(token string) []byte {
	// API tokens are distinct from session cookies and contain 32 random bytes.
	if len(token) != len(apiTokenPrefix)+43 || token[:len(apiTokenPrefix)] != apiTokenPrefix {
		return nil
	}
	return HashSessionToken(token)
}

func ValidAPITokenScope(scope string) bool {
	switch scope {
	case ScopeRead, ScopeJournalWrite, ScopeWeighInIngest:
		return true
	default:
		return false
	}
}
