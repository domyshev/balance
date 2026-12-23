package postgres

import (
	"context"
	"errors"
	"fmt"

	"github.com/domyshev-labs/health-hub/api/internal/health"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type journalScanner interface {
	Scan(...any) error
}

type catalogReader interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

const catalogSelect = `
	SELECT f.id, f.user_id = $1, f.shared, f.name, f.energy, f.recipe_yield, f.photo IS NOT NULL, f.details,
		COALESCE((SELECT jsonb_agg(i.snapshot || jsonb_build_object('hasPhoto', i.photo IS NOT NULL) ORDER BY i.position)
			FROM food_recipe_ingredients i WHERE i.food_id = f.id), '[]'::jsonb)
	FROM food_catalog f
	WHERE (f.user_id = $1 OR f.shared)`

func scanCatalog(row journalScanner) (health.CatalogItem, error) {
	var food health.CatalogItem
	var yield *health.Quantity
	var ingredients []health.Portion
	err := row.Scan(&food.ID, &food.Owned, &food.Shared, &food.Name, &food.Energy, &yield, &food.HasPhoto, &food.Details, &ingredients)
	if yield != nil {
		food.Recipe = &health.RecipeSnapshot{Yield: *yield, Ingredients: ingredients}
	}
	return food, journalRecordError(err)
}

func (s *Store) GetCatalogItem(ctx context.Context, userID, id string) (health.CatalogItem, error) {
	return readCatalogItem(ctx, s.pool, userID, id)
}

func readCatalogItem(ctx context.Context, db catalogReader, userID, id string) (health.CatalogItem, error) {
	return scanCatalog(db.QueryRow(ctx, catalogSelect+` AND f.id = $2`, userID, id))
}

func (s *Store) ListCatalog(ctx context.Context, userID, search, scope string, page health.JournalPage) ([]health.CatalogItem, error) {
	rows, err := s.pool.Query(ctx, catalogSelect+`
		AND strpos(lower(f.name), lower($2)) > 0
		AND ($3 <> 'shared' OR f.shared) AND ($3 <> 'mine' OR f.user_id = $1)
		ORDER BY lower(f.name), f.id LIMIT $4 OFFSET $5`, userID, search, scope, page.Limit, page.Offset)
	if err != nil {
		return nil, err
	}
	return collectJournalRows(rows, scanCatalog)
}

func (s *Store) SaveCatalogItem(ctx context.Context, userID, id string, input health.CatalogInput) (health.CatalogItem, error) {
	if err := input.FoodInput.Validate(); err != nil {
		return health.CatalogItem{}, err
	}
	if err := input.Details.Validate(); err != nil {
		return health.CatalogItem{}, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return health.CatalogItem{}, err
	}
	defer tx.Rollback(ctx)

	var yield *health.Quantity
	if input.Recipe != nil {
		yield = &input.Recipe.Yield
	}
	food := health.CatalogItem{Owned: true, Shared: input.Shared}
	if id == "" {
		err = tx.QueryRow(ctx, `INSERT INTO food_catalog (user_id, name, shared, energy, recipe_yield, details)
			VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, photo IS NOT NULL, details`,
			userID, input.Name, input.Shared, input.Energy, yield, input.Details).Scan(&food.ID, &food.HasPhoto, &food.Details)
	} else {
		err = tx.QueryRow(ctx, `UPDATE food_catalog SET name = $3, shared = $4, energy = $5, recipe_yield = $6, details = COALESCE($7::jsonb, details)
			WHERE user_id = $1 AND id = $2 RETURNING id, photo IS NOT NULL, details`,
			userID, id, input.Name, input.Shared, input.Energy, yield, input.Details).Scan(&food.ID, &food.HasPhoto, &food.Details)
	}
	if err != nil {
		return health.CatalogItem{}, journalRecordError(err)
	}
	food.FoodSnapshot, err = resolveFood(ctx, tx, userID, input.FoodInput, input.Shared)
	if err != nil {
		return health.CatalogItem{}, err
	}
	if id != "" {
		ingredientCount := 0
		if food.Recipe != nil {
			ingredientCount = len(food.Recipe.Ingredients)
		}
		if _, err := tx.Exec(ctx, `DELETE FROM food_recipe_ingredients WHERE food_id = $1 AND position >= $2`, id, ingredientCount); err != nil {
			return health.CatalogItem{}, err
		}
	}
	if food.Recipe != nil {
		for position, ingredient := range food.Recipe.Ingredients {
			if err := tx.QueryRow(ctx, `INSERT INTO food_recipe_ingredients (food_id, position, snapshot) VALUES ($1, $2, $3)
				ON CONFLICT (food_id, position) DO UPDATE SET snapshot = EXCLUDED.snapshot,
					photo = CASE WHEN `+samePhotoFood("food_recipe_ingredients")+` THEN food_recipe_ingredients.photo END,
					extra_photos = CASE WHEN `+samePhotoFood("food_recipe_ingredients")+` THEN food_recipe_ingredients.extra_photos END
				RETURNING photo IS NOT NULL`, food.ID, position, ingredient).Scan(&food.Recipe.Ingredients[position].HasPhoto); err != nil {
				return health.CatalogItem{}, err
			}
		}
	}
	return food, tx.Commit(ctx)
}

func resolveFood(ctx context.Context, db catalogReader, userID string, input health.FoodInput, sharing bool) (health.FoodSnapshot, error) {
	food := health.FoodSnapshot{SimpleFood: input.SimpleFood}
	if input.Recipe == nil {
		return food, nil
	}
	recipe := &health.RecipeSnapshot{Yield: input.Recipe.Yield, Ingredients: make([]health.Portion, 0, len(input.Recipe.Ingredients))}
	for index, item := range input.Recipe.Ingredients {
		var ingredient health.FoodSnapshot
		sourceID := item.CatalogItemID
		if sourceID != "" {
			source, err := readCatalogItem(ctx, db, userID, sourceID)
			if err != nil {
				return health.FoodSnapshot{}, catalogReferenceError(err)
			}
			if source.Recipe != nil {
				return health.FoodSnapshot{}, fmt.Errorf("%w: ingredient %d must be a simple food", health.ErrInvalidJournal, index+1)
			}
			if sharing && !source.Shared {
				sourceID = ""
			}
			ingredient = source.FoodSnapshot
		} else {
			ingredient.SimpleFood = *item.Food
		}
		calories, err := health.PortionCalories(ingredient, item.Quantity)
		if err != nil {
			return health.FoodSnapshot{}, fmt.Errorf("ingredient %d: %w", index+1, err)
		}
		recipe.Ingredients = append(recipe.Ingredients, health.Portion{
			CatalogItemID: sourceID, Food: ingredient, Quantity: item.Quantity, Calories: calories,
		})
	}
	food.Recipe = recipe
	return food, nil
}

func (s *Store) SaveCatalogDetails(ctx context.Context, userID, id string, details health.CatalogDetails) error {
	if err := details.Validate(); err != nil {
		return err
	}
	return journalDeleteResult(s.pool.Exec(ctx, `UPDATE food_catalog SET details = $3 WHERE user_id = $1 AND id = $2`, userID, id, details))
}

func (s *Store) DeleteCatalogItem(ctx context.Context, userID, id string) error {
	return journalDeleteResult(s.pool.Exec(ctx, `DELETE FROM food_catalog WHERE user_id = $1 AND id = $2`, userID, id))
}

const mealSelect = `
	SELECT m.id, m.eaten_at, m.name, m.photo IS NOT NULL,
		COALESCE((SELECT jsonb_agg(i.snapshot || jsonb_build_object('hasPhoto', i.photo IS NOT NULL) ORDER BY i.position)
			FROM meal_items i WHERE i.meal_id = m.id), '[]'::jsonb)
	FROM meals m WHERE m.user_id = $1`

func scanMeal(row journalScanner) (health.Meal, error) {
	var meal health.Meal
	err := row.Scan(&meal.ID, &meal.EatenAt, &meal.Name, &meal.HasPhoto, &meal.Items)
	meal.Calories = health.SumCalories(meal.Items)
	meal.EatenAt = meal.EatenAt.UTC()
	return meal, journalRecordError(err)
}

func (s *Store) GetMeal(ctx context.Context, userID, id string) (health.Meal, error) {
	return scanMeal(s.pool.QueryRow(ctx, mealSelect+` AND m.id = $2`, userID, id))
}

func (s *Store) ListMeals(ctx context.Context, userID string, window health.JournalRange) ([]health.Meal, error) {
	rows, err := s.pool.Query(ctx, mealSelect+`
		AND ($2::timestamptz IS NULL OR m.eaten_at >= $2)
		AND ($3::timestamptz IS NULL OR m.eaten_at < $3)
		ORDER BY m.eaten_at DESC, m.id DESC LIMIT $4 OFFSET $5`,
		userID, window.From, window.Before, window.Limit, window.Offset)
	if err != nil {
		return nil, err
	}
	return collectJournalRows(rows, scanMeal)
}

func (s *Store) SaveMeal(ctx context.Context, userID, id string, input health.MealInput) (health.Meal, error) {
	if err := input.Validate(); err != nil {
		return health.Meal{}, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return health.Meal{}, err
	}
	defer tx.Rollback(ctx)
	meal, err := saveMeal(ctx, tx, userID, id, input)
	if err != nil {
		return health.Meal{}, err
	}
	return meal, tx.Commit(ctx)
}

func saveMeal(ctx context.Context, tx pgx.Tx, userID, id string, input health.MealInput) (health.Meal, error) {
	meal := health.Meal{Name: input.Name, EatenAt: input.EatenAt.UTC(), Items: make([]health.Portion, 0, len(input.Items))}
	var err error
	if id == "" {
		err = tx.QueryRow(ctx, `INSERT INTO meals (user_id, eaten_at, name) VALUES ($1, $2, $3) RETURNING id, eaten_at, photo IS NOT NULL`,
			userID, meal.EatenAt, meal.Name).Scan(&meal.ID, &meal.EatenAt, &meal.HasPhoto)
	} else {
		err = tx.QueryRow(ctx, `UPDATE meals SET eaten_at = $3, name = $4
			WHERE user_id = $1 AND id = $2 RETURNING id, eaten_at, photo IS NOT NULL`,
			userID, id, meal.EatenAt, meal.Name).Scan(&meal.ID, &meal.EatenAt, &meal.HasPhoto)
	}
	if err != nil {
		return health.Meal{}, journalRecordError(err)
	}
	meal.EatenAt = meal.EatenAt.UTC()
	if id != "" {
		if _, err := tx.Exec(ctx, `DELETE FROM meal_items WHERE meal_id = $1 AND position >= $2`, id, len(input.Items)); err != nil {
			return health.Meal{}, err
		}
	}
	for index, item := range input.Items {
		var food health.FoodSnapshot
		if item.CatalogItemID != "" {
			source, err := readCatalogItem(ctx, tx, userID, item.CatalogItemID)
			if err != nil {
				return health.Meal{}, catalogReferenceError(err)
			}
			food = source.FoodSnapshot
		} else {
			var err error
			food, err = resolveFood(ctx, tx, userID, *item.Food, false)
			if err != nil {
				return health.Meal{}, fmt.Errorf("meal item %d: %w", index+1, err)
			}
		}
		calories, err := health.PortionCalories(food, item.Quantity)
		if err != nil {
			return health.Meal{}, fmt.Errorf("meal item %d: %w", index+1, err)
		}
		portion := health.Portion{CatalogItemID: item.CatalogItemID, Food: food, Quantity: item.Quantity, Calories: calories}
		if err := tx.QueryRow(ctx, `INSERT INTO meal_items (meal_id, position, snapshot) VALUES ($1, $2, $3)
			ON CONFLICT (meal_id, position) DO UPDATE SET snapshot = EXCLUDED.snapshot,
				photo = CASE WHEN `+samePhotoFood("meal_items")+` THEN meal_items.photo END,
				extra_photos = CASE WHEN `+samePhotoFood("meal_items")+` THEN meal_items.extra_photos END
			RETURNING photo IS NOT NULL`, meal.ID, index, portion).Scan(&portion.HasPhoto); err != nil {
			return health.Meal{}, err
		}
		meal.Items = append(meal.Items, portion)
	}
	meal.Calories = health.SumCalories(meal.Items)
	return meal, nil
}

func samePhotoFood(table string) string {
	return table + `.snapshot #>> '{food,name}' = EXCLUDED.snapshot #>> '{food,name}' AND ` +
		table + `.snapshot ->> 'catalogItemId' IS NOT DISTINCT FROM EXCLUDED.snapshot ->> 'catalogItemId'`
}

func (s *Store) DeleteMeal(ctx context.Context, userID, id string) error {
	return journalDeleteResult(s.pool.Exec(ctx, `DELETE FROM meals WHERE user_id = $1 AND id = $2`, userID, id))
}

const weighInColumns = `id, measured_at, weight_kg, composition, source, COALESCE(source_event_id, ''), comment`

func scanWeighIn(row journalScanner) (health.WeighIn, error) {
	var item health.WeighIn
	err := row.Scan(&item.ID, &item.MeasuredAt, &item.WeightKg, &item.Composition, &item.Source, &item.SourceEventID, &item.Comment)
	item.MeasuredAt = item.MeasuredAt.UTC()
	return item, journalRecordError(err)
}

func (s *Store) GetWeighIn(ctx context.Context, userID, id string) (health.WeighIn, error) {
	return scanWeighIn(s.pool.QueryRow(ctx, `SELECT `+weighInColumns+` FROM weigh_ins WHERE user_id = $1 AND id = $2`, userID, id))
}

func (s *Store) ListWeighIns(ctx context.Context, userID, source string, window health.JournalRange) ([]health.WeighIn, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+weighInColumns+` FROM weigh_ins WHERE user_id = $1
		AND ($2::timestamptz IS NULL OR measured_at >= $2)
		AND ($3::timestamptz IS NULL OR measured_at < $3)
		AND ($4 = '' OR source = $4)
		ORDER BY measured_at DESC, id DESC LIMIT $5 OFFSET $6`,
		userID, window.From, window.Before, source, window.Limit, window.Offset)
	if err != nil {
		return nil, err
	}
	return collectJournalRows(rows, scanWeighIn)
}

func (s *Store) ListWeighInStatistics(ctx context.Context, userID, source, interval, timeZone string) ([]health.WeighInStatisticsBucket, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT to_char(date_trunc($3, measured_at AT TIME ZONE $4), 'YYYY-MM-DD') AS bucket,
		       avg(weight_kg)
		FROM weigh_ins
		WHERE user_id = $1 AND ($2 = '' OR source = $2)
		GROUP BY bucket
		ORDER BY bucket`, userID, source, interval, timeZone)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]health.WeighInStatisticsBucket, 0)
	for rows.Next() {
		var item health.WeighInStatisticsBucket
		if err := rows.Scan(&item.Start, &item.WeightKg); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (s *Store) CreateWeighIn(ctx context.Context, userID string, input health.WeighInInput) (health.WeighIn, bool, error) {
	if err := input.Validate(); err != nil {
		return health.WeighIn{}, false, err
	}
	item, err := scanWeighIn(s.pool.QueryRow(ctx, `
		INSERT INTO weigh_ins (user_id, measured_at, weight_kg, composition, source, source_event_id, comment)
		SELECT u.id, $2, $3, $4, $5, NULLIF($6, ''), $7
		FROM users u WHERE u.id = $1 AND u.status = 'active'
		ON CONFLICT (user_id, source, source_event_id) DO NOTHING
		RETURNING `+weighInColumns, userID, input.MeasuredAt, input.WeightKg, input.Composition, input.Source, input.SourceEventID, input.Comment))
	if errors.Is(err, health.ErrNotFound) {
		item, err = scanWeighIn(s.pool.QueryRow(ctx, `SELECT `+weighInColumns+` FROM weigh_ins
			WHERE user_id = $1 AND source = $2 AND source_event_id = $3
			AND EXISTS (SELECT 1 FROM users WHERE id = $1 AND status = 'active')`, userID, input.Source, input.SourceEventID))
		return item, false, err
	}
	return item, err == nil, err
}

func (s *Store) SaveManualMeasurement(ctx context.Context, userID, id string, measurement health.ManualMeasurement) (health.WeighIn, error) {
	current, err := s.GetWeighIn(ctx, userID, id)
	if err != nil {
		return health.WeighIn{}, err
	}
	if current.Source != "manual" {
		return health.WeighIn{}, health.ErrNotFound
	}
	current.MeasuredAt = measurement.MeasuredAt
	current.WeightKg = measurement.WeightKg
	if err := current.WeighInInput.Validate(); err != nil {
		return health.WeighIn{}, err
	}
	return scanWeighIn(s.pool.QueryRow(ctx, `UPDATE weigh_ins SET measured_at = $3, weight_kg = $4
		WHERE user_id = $1 AND id = $2 AND source = 'manual' RETURNING `+weighInColumns,
		userID, id, measurement.MeasuredAt, measurement.WeightKg))
}

func (s *Store) SaveWeighInComment(ctx context.Context, userID, id, comment string) (health.WeighIn, error) {
	if err := health.ValidateWeighInComment(comment); err != nil {
		return health.WeighIn{}, err
	}
	return scanWeighIn(s.pool.QueryRow(ctx, `UPDATE weigh_ins SET comment = $3
		WHERE user_id = $1 AND id = $2 RETURNING `+weighInColumns, userID, id, comment))
}

func (s *Store) DeleteWeighIn(ctx context.Context, userID, id string) error {
	return journalDeleteResult(s.pool.Exec(ctx, `DELETE FROM weigh_ins WHERE user_id = $1 AND id = $2`, userID, id))
}

func collectJournalRows[T any](rows pgx.Rows, scan func(journalScanner) (T, error)) ([]T, error) {
	defer rows.Close()
	items := make([]T, 0)
	for rows.Next() {
		item, err := scan(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func journalRecordError(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return health.ErrNotFound
	}
	return err
}

func journalDeleteResult(result pgconn.CommandTag, err error) error {
	if err == nil && result.RowsAffected() == 0 {
		return health.ErrNotFound
	}
	return err
}

func catalogReferenceError(err error) error {
	if errors.Is(err, health.ErrNotFound) {
		return fmt.Errorf("%w: catalog item is unavailable", health.ErrInvalidJournal)
	}
	return err
}
