-- Private reports and suggestions from listeners. They are e-mailed to the
-- owner AND kept here, so nothing is lost if e-mail is not set up or fails.
CREATE TABLE feedback (
    id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id        bigint      REFERENCES users (id) ON DELETE SET NULL,  -- NULL = a guest
    category       text        NOT NULL CHECK (category IN ('bug', 'suggestion', 'other')),
    message        text        NOT NULL CHECK (char_length(message) BETWEEN 5 AND 2000),
    contact_email  text,
    language       text,
    created_at     timestamptz NOT NULL DEFAULT now(),
    emailed_at     timestamptz                                           -- NULL = not (yet) e-mailed
);
CREATE INDEX feedback_created_idx ON feedback (created_at DESC);
