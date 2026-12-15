ALTER TABLE food_catalog ADD COLUMN photo BYTEA CHECK (octet_length(photo) <= 600000);
ALTER TABLE food_recipe_ingredients ADD COLUMN photo BYTEA CHECK (octet_length(photo) <= 600000);
ALTER TABLE meals ADD COLUMN photo BYTEA CHECK (octet_length(photo) <= 600000);
ALTER TABLE meal_items ADD COLUMN photo BYTEA CHECK (octet_length(photo) <= 600000);
