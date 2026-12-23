package postgres

import (
	"context"
	"errors"

	"github.com/domyshev-labs/health-hub/api/internal/assistant"
	"github.com/domyshev-labs/health-hub/api/internal/health"
	"github.com/jackc/pgx/v5"
)

func (s *Store) StartAssistantTurn(ctx context.Context, userID, requestID, message string) (bool, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `UPDATE assistant_turns SET state = 'failed'
		WHERE user_id = $1 AND state = 'pending' AND expires_at <= now()`, userID); err != nil {
		return false, err
	}
	tag, err := tx.Exec(ctx, `INSERT INTO assistant_turns (user_id, request_id, message, expires_at)
		VALUES ($1, $2, $3, now() + $4 * interval '1 second') ON CONFLICT DO NOTHING`,
		userID, requestID, message, int(assistant.TurnTimeout.Seconds())+15)
	if err != nil {
		return false, err
	}
	created := tag.RowsAffected() == 1
	if !created {
		var exists bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM assistant_turns WHERE user_id = $1 AND request_id = $2)`, userID, requestID).Scan(&exists); err != nil {
			return false, err
		}
		if !exists {
			return false, assistant.ErrTurnPending
		}
	}
	return created, tx.Commit(ctx)
}

func (s *Store) FinishAssistantTurn(ctx context.Context, userID, requestID, state string, reply *string) error {
	_, err := s.pool.Exec(ctx, `UPDATE assistant_turns SET state = $3, reply = COALESCE($4, reply)
		WHERE user_id = $1 AND request_id = $2 AND state = 'pending'`, userID, requestID, state, reply)
	return err
}

func (s *Store) SaveAssistantMeal(ctx context.Context, userID, requestID, mealID string, input health.MealInput) (health.Meal, error) {
	if err := input.Validate(); err != nil {
		return health.Meal{}, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return health.Meal{}, err
	}
	defer tx.Rollback(ctx)
	tag, err := tx.Exec(ctx, `UPDATE assistant_turns SET changed_meals = true,
		reply = 'Meal changes were saved to your journal.'
		WHERE user_id = $1 AND request_id = $2 AND state = 'pending' AND expires_at > now()`, userID, requestID)
	if err != nil {
		return health.Meal{}, err
	}
	if tag.RowsAffected() == 0 {
		return health.Meal{}, health.ErrNotFound
	}
	meal, err := saveMeal(ctx, tx, userID, mealID, input)
	if err != nil {
		return health.Meal{}, err
	}
	return meal, tx.Commit(ctx)
}

const assistantColumns = `id, request_id, message,
	CASE WHEN state = 'pending' AND expires_at <= now() THEN 'failed' ELSE state END,
	reply, changed_meals`

func (s *Store) ListAssistantTurns(ctx context.Context, userID string, before int64, limit int) ([]assistant.Turn, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+assistantColumns+` FROM assistant_turns
		WHERE user_id = $1 AND id < $2 ORDER BY id DESC LIMIT $3`, userID, before, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (assistant.Turn, error) {
		return scanAssistantTurn(row)
	})
}

func (s *Store) GetAssistantTurn(ctx context.Context, userID, requestID string) (assistant.Turn, error) {
	turn, err := scanAssistantTurn(s.pool.QueryRow(ctx, `SELECT `+assistantColumns+` FROM assistant_turns
		WHERE user_id = $1 AND request_id = $2`, userID, requestID))
	if errors.Is(err, pgx.ErrNoRows) {
		err = health.ErrNotFound
	}
	return turn, err
}

func scanAssistantTurn(row rowScanner) (assistant.Turn, error) {
	var turn assistant.Turn
	err := row.Scan(&turn.ID, &turn.RequestID, &turn.Message, &turn.State, &turn.Reply, &turn.ChangedMeals)
	return turn, err
}
