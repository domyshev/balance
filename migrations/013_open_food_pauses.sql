ALTER TABLE food_pauses ALTER COLUMN ended_at DROP NOT NULL;
CREATE UNIQUE INDEX food_pauses_one_open_per_user_idx
    ON food_pauses (user_id) WHERE ended_at IS NULL;
