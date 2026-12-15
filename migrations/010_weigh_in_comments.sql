ALTER TABLE weigh_ins
    ADD COLUMN comment TEXT NOT NULL DEFAULT '' CHECK (char_length(comment) <= 4000);
