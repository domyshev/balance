package httpapi

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/domyshev-labs/health-hub/api/internal/auth"
)

const apiTokenContextKey contextKey = "api-token"

func (s *Server) requireTokenOrSession(scope string, next http.Handler) http.Handler {
	session := s.requireAuth(next)
	bearer := s.requireBearer(scope, next)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") == "" {
			session.ServeHTTP(w, r)
			return
		}
		bearer.ServeHTTP(w, r)
	})
}

func (s *Server) requireBearer(scope string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		scheme, token, ok := strings.Cut(r.Header.Get("Authorization"), " ")
		hash := auth.APITokenHash(token)
		if !ok || !strings.EqualFold(scheme, "Bearer") || hash == nil || s.apiTokens == nil {
			s.invalidAPIToken(w, r)
			return
		}
		user, scopes, err := s.apiTokens.AuthenticateAPIToken(r.Context(), hash)
		if errors.Is(err, auth.ErrUnauthenticated) {
			s.invalidAPIToken(w, r)
			return
		}
		if err != nil {
			s.serviceUnavailable(w, r)
			return
		}
		if !slices.Contains(scopes, scope) {
			s.writeError(w, r, http.StatusForbidden, "insufficient_scope", "The API token does not have the required permission")
			return
		}
		ctx := context.WithValue(r.Context(), userContextKey, user)
		ctx = context.WithValue(ctx, apiTokenContextKey, true)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func (s *Server) invalidAPIToken(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("WWW-Authenticate", `Bearer realm="balance-of-thoughts"`)
	s.writeError(w, r, http.StatusUnauthorized, "invalid_token", "A valid API token is required")
}

func (s *Server) handleAPITokens(w http.ResponseWriter, r *http.Request) {
	if s.apiTokens == nil {
		s.serviceUnavailable(w, r)
		return
	}
	ctx := r.Context()
	userID := userFromContext(ctx).ID
	switch r.Method {
	case http.MethodGet, http.MethodHead:
		items, err := s.apiTokens.ListAPITokens(ctx, userID)
		if err != nil {
			s.serviceUnavailable(w, r)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"items": items})
	case http.MethodPost:
		if !s.requireAllowedOrigin(w, r) {
			return
		}
		s.createAPIToken(w, r, userID)
	case http.MethodDelete:
		if !s.requireAllowedOrigin(w, r) {
			return
		}
		id := r.PathValue("id")
		if !validUUID(id) {
			s.writeError(w, r, http.StatusBadRequest, "invalid_request", "Invalid API token ID")
			return
		}
		deleted, err := s.apiTokens.RevokeAPIToken(ctx, userID, id)
		if err != nil {
			s.serviceUnavailable(w, r)
			return
		}
		if !deleted {
			s.writeError(w, r, http.StatusNotFound, "not_found", "API token not found")
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func (s *Server) createAPIToken(w http.ResponseWriter, r *http.Request, userID string) {
	var input struct {
		Name          string   `json:"name"`
		Scopes        []string `json:"scopes"`
		ExpiresInDays int      `json:"expiresInDays"`
	}
	if !s.decodeJSON(w, r, &input) {
		return
	}
	input.Name = strings.TrimSpace(input.Name)
	if n := utf8.RuneCountInString(input.Name); n == 0 || n > 100 || strings.ContainsRune(input.Name, 0) {
		s.writeError(w, r, http.StatusBadRequest, "invalid_request", "The API token name must contain 1 to 100 characters")
		return
	}
	if input.ExpiresInDays < 1 || input.ExpiresInDays > 365 {
		s.writeError(w, r, http.StatusBadRequest, "invalid_request", "The API token lifetime must be between 1 and 365 days")
		return
	}
	seen := make(map[string]bool)
	for _, scope := range input.Scopes {
		if !auth.ValidAPITokenScope(scope) || seen[scope] {
			s.writeError(w, r, http.StatusBadRequest, "invalid_request", "API token permissions must be unique and supported")
			return
		}
		seen[scope] = true
	}
	if len(seen) == 0 {
		s.writeError(w, r, http.StatusBadRequest, "invalid_request", "Select at least one API token permission")
		return
	}
	token, hash, err := auth.GenerateAPIToken()
	if err != nil {
		s.serviceUnavailable(w, r)
		return
	}
	expiresAt := time.Now().UTC().Add(time.Duration(input.ExpiresInDays) * 24 * time.Hour)
	saved, err := s.apiTokens.CreateAPIToken(r.Context(), userID, input.Name, hash, input.Scopes, expiresAt)
	if err != nil {
		s.serviceUnavailable(w, r)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusCreated, struct {
		auth.APIToken
		Token string `json:"token"`
	}{APIToken: saved, Token: token})
}
