CREATE TABLE food_pauses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    started_at TIMESTAMPTZ NOT NULL,
    ended_at TIMESTAMPTZ NOT NULL,
    time_zone TEXT NOT NULL CHECK (char_length(time_zone) BETWEEN 1 AND 100),
    CHECK (ended_at > started_at)
);

CREATE INDEX food_pauses_user_time_idx ON food_pauses (user_id, started_at DESC, id DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON food_pauses TO health_hub_api;
