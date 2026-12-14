package postgres

import (
	"context"
	"errors"
	"time"

	"github.com/domyshev-labs/health-hub/api/internal/auth"
	"github.com/jackc/pgx/v5"
)

func (s *Store) CreateAPIToken(ctx context.Context, userID, name string, hash []byte, scopes []string, expiresAt time.Time) (auth.APIToken, error) {
	var token auth.APIToken
	err := s.pool.QueryRow(ctx, `
		INSERT INTO api_tokens (user_id, name, token_hash, scopes, expires_at)
		SELECT id, $2, $3, $4, $5 FROM users WHERE id = $1 AND status = 'active'
		RETURNING id, name, scopes, created_at, expires_at`, userID, name, hash, scopes, expiresAt).
		Scan(&token.ID, &token.Name, &token.Scopes, &token.CreatedAt, &token.ExpiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return auth.APIToken{}, auth.ErrUnauthenticated
	}
	token.CreatedAt = token.CreatedAt.UTC()
	token.ExpiresAt = token.ExpiresAt.UTC()
	return token, err
}

func (s *Store) ListAPITokens(ctx context.Context, userID string) ([]auth.APIToken, error) {
	rows, err := s.pool.Query(ctx, `SELECT id, name, scopes, created_at, expires_at
		FROM api_tokens WHERE user_id = $1 ORDER BY created_at DESC, id DESC`, userID)
	if err != nil {
		return nil, err
	}
	return collectJournalRows(rows, func(row journalScanner) (auth.APIToken, error) {
		var token auth.APIToken
		err := row.Scan(&token.ID, &token.Name, &token.Scopes, &token.CreatedAt, &token.ExpiresAt)
		token.CreatedAt = token.CreatedAt.UTC()
		token.ExpiresAt = token.ExpiresAt.UTC()
		return token, err
	})
}

func (s *Store) RevokeAPIToken(ctx context.Context, userID, id string) (bool, error) {
	command, err := s.pool.Exec(ctx, "DELETE FROM api_tokens WHERE user_id = $1 AND id = $2", userID, id)
	return command.RowsAffected() == 1, err
}

func (s *Store) AuthenticateAPIToken(ctx context.Context, hash []byte) (auth.User, []string, error) {
	var user auth.User
	var scopes []string
	err := s.pool.QueryRow(ctx, `
		SELECT u.id, u.email::text, COALESCE(u.display_name, ''), u.role, u.status, t.scopes
		FROM api_tokens t JOIN users u ON u.id = t.user_id
		WHERE t.token_hash = $1 AND t.expires_at > now() AND u.status = 'active'`, hash).
		Scan(&user.ID, &user.Email, &user.DisplayName, &user.Role, &user.Status, &scopes)
	if errors.Is(err, pgx.ErrNoRows) {
		return auth.User{}, nil, auth.ErrUnauthenticated
	}
	return user, scopes, err
}
