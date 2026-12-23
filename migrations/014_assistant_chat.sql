CREATE TABLE assistant_turns (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    request_id UUID NOT NULL,
    message TEXT NOT NULL CHECK (char_length(message) BETWEEN 1 AND 4000),
    state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'complete', 'failed')),
    reply TEXT,
    changed_meals BOOLEAN NOT NULL DEFAULT false,
    expires_at TIMESTAMPTZ NOT NULL,
    UNIQUE (user_id, request_id)
);

CREATE INDEX assistant_turns_history_idx ON assistant_turns (user_id, id DESC);
CREATE UNIQUE INDEX assistant_turns_pending_user_idx ON assistant_turns (user_id) WHERE state = 'pending';
GRANT SELECT, INSERT, UPDATE ON assistant_turns TO health_hub_api;
