ALTER TABLE food_catalog
    ADD COLUMN details JSONB CHECK (jsonb_typeof(details) = 'object'),
    ADD COLUMN extra_photos BYTEA[] CHECK (cardinality(extra_photos) <= 5);
ALTER TABLE food_recipe_ingredients ADD COLUMN extra_photos BYTEA[] CHECK (cardinality(extra_photos) <= 5);
ALTER TABLE meals ADD COLUMN extra_photos BYTEA[] CHECK (cardinality(extra_photos) <= 5);
ALTER TABLE meal_items ADD COLUMN extra_photos BYTEA[] CHECK (cardinality(extra_photos) <= 5);
