package postgres

import (
	"context"
	"errors"

	"github.com/domyshev-labs/health-hub/api/internal/health"
	"github.com/jackc/pgx/v5/pgconn"
)

const foodPauseColumns = `id, started_at, ended_at, time_zone`

func scanFoodPause(row journalScanner) (health.FoodPause, error) {
	var pause health.FoodPause
	err := row.Scan(&pause.ID, &pause.StartedAt, &pause.EndedAt, &pause.TimeZone)
	pause.StartedAt = pause.StartedAt.UTC()
	if pause.EndedAt != nil {
		end := pause.EndedAt.UTC()
		pause.EndedAt = &end
	}
	return pause, journalRecordError(err)
}

func (s *Store) GetFoodPause(ctx context.Context, userID, id string) (health.FoodPause, error) {
	return scanFoodPause(s.pool.QueryRow(ctx, `SELECT `+foodPauseColumns+` FROM food_pauses WHERE user_id = $1 AND id = $2`, userID, id))
}

func (s *Store) ListFoodPauses(ctx context.Context, userID string, window health.JournalRange) ([]health.FoodPause, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+foodPauseColumns+` FROM food_pauses WHERE user_id = $1
		AND ($2::timestamptz IS NULL OR started_at >= $2)
		AND ($3::timestamptz IS NULL OR started_at < $3)
		ORDER BY started_at DESC, id DESC LIMIT $4 OFFSET $5`,
		userID, window.From, window.Before, window.Limit, window.Offset)
	if err != nil {
		return nil, err
	}
	return collectJournalRows(rows, scanFoodPause)
}

func (s *Store) SaveFoodPause(ctx context.Context, userID, id string, input health.FoodPauseInput) (health.FoodPause, error) {
	if err := input.Validate(); err != nil {
		return health.FoodPause{}, err
	}
	if id == "" {
		pause, err := scanFoodPause(s.pool.QueryRow(ctx, `INSERT INTO food_pauses (user_id, started_at, ended_at, time_zone)
			VALUES ($1, $2, $3, $4) RETURNING `+foodPauseColumns,
			userID, input.StartedAt, input.EndedAt, input.TimeZone))
		var pgError *pgconn.PgError
		if errors.As(err, &pgError) && pgError.ConstraintName == "food_pauses_one_open_per_user_idx" {
			return health.FoodPause{}, health.ErrFoodPauseAlreadyOpen
		}
		return pause, err
	}
	return scanFoodPause(s.pool.QueryRow(ctx, `UPDATE food_pauses SET started_at = $3, ended_at = $4, time_zone = $5
		WHERE user_id = $1 AND id = $2 RETURNING `+foodPauseColumns,
		userID, id, input.StartedAt, input.EndedAt, input.TimeZone))
}

func (s *Store) DeleteFoodPause(ctx context.Context, userID, id string) error {
	return journalDeleteResult(s.pool.Exec(ctx, `DELETE FROM food_pauses WHERE user_id = $1 AND id = $2`, userID, id))
}
