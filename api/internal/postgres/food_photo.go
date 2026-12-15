package postgres

import (
	"context"

	"github.com/domyshev-labs/health-hub/api/internal/health"
)

func (s *Store) GetFoodPhoto(ctx context.Context, userID string, target health.FoodPhotoTarget) (health.FoodPhoto, error) {
	var photo health.FoodPhoto
	var err error
	switch target.Kind {
	case "catalog":
		err = s.pool.QueryRow(ctx, `SELECT photo, extra_photos FROM food_catalog
			WHERE (user_id = $1 OR shared) AND id = $2 AND photo IS NOT NULL`, userID, target.ID).Scan(&photo.Data, &photo.Additional)
	case "ingredient":
		err = s.pool.QueryRow(ctx, `SELECT i.photo, i.extra_photos FROM food_recipe_ingredients i JOIN food_catalog f ON f.id = i.food_id
			WHERE (f.user_id = $1 OR f.shared) AND f.id = $2 AND i.position = $3 AND i.photo IS NOT NULL`, userID, target.ID, target.Position).Scan(&photo.Data, &photo.Additional)
	case "meal":
		err = s.pool.QueryRow(ctx, `SELECT photo, extra_photos FROM meals WHERE user_id = $1 AND id = $2 AND photo IS NOT NULL`, userID, target.ID).Scan(&photo.Data, &photo.Additional)
	case "portion":
		err = s.pool.QueryRow(ctx, `SELECT i.photo, i.extra_photos FROM meal_items i JOIN meals m ON m.id = i.meal_id
			WHERE m.user_id = $1 AND m.id = $2 AND i.position = $3 AND i.photo IS NOT NULL`, userID, target.ID, target.Position).Scan(&photo.Data, &photo.Additional)
	default:
		err = health.ErrNotFound
	}
	return photo, journalRecordError(err)
}

func (s *Store) SaveFoodPhoto(ctx context.Context, userID string, target health.FoodPhotoTarget, photo health.FoodPhoto) error {
	switch target.Kind {
	case "catalog":
		return journalDeleteResult(s.pool.Exec(ctx, `UPDATE food_catalog SET photo = $3, extra_photos = $4 WHERE user_id = $1 AND id = $2`, userID, target.ID, photo.Data, photo.Additional))
	case "ingredient":
		return journalDeleteResult(s.pool.Exec(ctx, `UPDATE food_recipe_ingredients i SET photo = $4, extra_photos = $5 FROM food_catalog f
			WHERE f.user_id = $1 AND f.id = $2 AND f.id = i.food_id AND i.position = $3`, userID, target.ID, target.Position, photo.Data, photo.Additional))
	case "meal":
		return journalDeleteResult(s.pool.Exec(ctx, `UPDATE meals SET photo = $3, extra_photos = $4 WHERE user_id = $1 AND id = $2`, userID, target.ID, photo.Data, photo.Additional))
	case "portion":
		return journalDeleteResult(s.pool.Exec(ctx, `UPDATE meal_items i SET photo = $4, extra_photos = $5 FROM meals m
			WHERE m.user_id = $1 AND m.id = $2 AND m.id = i.meal_id AND i.position = $3`, userID, target.ID, target.Position, photo.Data, photo.Additional))
	default:
		return health.ErrNotFound
	}
}
