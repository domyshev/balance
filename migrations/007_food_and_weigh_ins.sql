CREATE TABLE food_catalog (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
    shared BOOLEAN NOT NULL DEFAULT false,
    energy JSONB,
    recipe_yield JSONB,
    CHECK (energy IS NULL OR recipe_yield IS NULL)
);

CREATE INDEX food_catalog_user_idx ON food_catalog (user_id, lower(name), id);
CREATE INDEX food_catalog_shared_idx ON food_catalog (lower(name), id) WHERE shared;

CREATE TABLE food_recipe_ingredients (
    food_id UUID NOT NULL REFERENCES food_catalog(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 0),
    snapshot JSONB NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
    PRIMARY KEY (food_id, position)
);

CREATE TABLE meals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    eaten_at TIMESTAMPTZ NOT NULL,
    name TEXT NOT NULL DEFAULT '' CHECK (char_length(name) <= 200)
);

CREATE INDEX meals_user_time_idx ON meals (user_id, eaten_at DESC, id DESC);

CREATE TABLE meal_items (
    meal_id UUID NOT NULL REFERENCES meals(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 0),
    snapshot JSONB NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
    PRIMARY KEY (meal_id, position)
);

CREATE TABLE weigh_ins (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    measured_at TIMESTAMPTZ NOT NULL,
    weight_kg DOUBLE PRECISION NOT NULL CHECK (weight_kg > 0 AND weight_kg <= 1000),
    composition JSONB NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(composition) = 'object'),
    source TEXT NOT NULL CHECK (source IN ('manual', 'home_assistant')),
    source_event_id TEXT CHECK (char_length(btrim(source_event_id)) BETWEEN 1 AND 200),
    CHECK ((source = 'manual' AND source_event_id IS NULL)
        OR (source = 'home_assistant' AND source_event_id IS NOT NULL)),
    UNIQUE (user_id, source, source_event_id)
);

CREATE INDEX weigh_ins_user_time_idx ON weigh_ins (user_id, measured_at DESC, id DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON
    food_catalog, food_recipe_ingredients, meals, meal_items, weigh_ins
TO health_hub_api;
