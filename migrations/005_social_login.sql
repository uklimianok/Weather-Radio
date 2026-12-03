-- Sign in with Google, X or Telegram.
--
-- X and Telegram don't give an e-mail, and social accounts have no password,
-- so both columns become optional. (The unique index on lower(email) still
-- allows any number of NULLs.)
ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;

-- One row per "this Google/X/Telegram account belongs to this user".
-- A user can connect each provider once; a provider account belongs to one user.
CREATE TABLE user_identities (
    provider          text        NOT NULL CHECK (provider IN ('google', 'x', 'telegram')),
    provider_user_id  text        NOT NULL,
    user_id           bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at        timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (provider, provider_user_id),
    UNIQUE (user_id, provider)
);
