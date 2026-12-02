-- Weather Radio 2.0 — initial schema.
-- Compared with v1: real foreign keys, constraints in the database itself,
-- timestamps with time zone, and a many-to-many table for stations.

CREATE TABLE users (
    id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    login          text        NOT NULL,
    email          text        NOT NULL,
    password_hash  text        NOT NULL,
    role           text        NOT NULL DEFAULT 'user'
                   CHECK (role IN ('user', 'moderator', 'admin')),
    created_at     timestamptz NOT NULL DEFAULT now(),
    last_seen_at   timestamptz
);
-- Case-insensitive uniqueness: "Vlad" and "vlad" are the same login.
CREATE UNIQUE INDEX users_login_key ON users (lower(login));
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

-- Login sessions. Only a SHA-256 hash of the cookie token is stored,
-- so a leaked database does not leak usable sessions.
CREATE TABLE sessions (
    token_hash  text        PRIMARY KEY,
    user_id     bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at  timestamptz NOT NULL DEFAULT now(),
    expires_at  timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

CREATE TABLE chat_messages (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     bigint      REFERENCES users (id) ON DELETE SET NULL,  -- NULL = system message
    text        text        NOT NULL CHECK (char_length(text) BETWEEN 1 AND 500),
    sent_at     timestamptz NOT NULL DEFAULT now(),
    deleted_at  timestamptz,                                           -- soft delete, like v1
    deleted_by  bigint      REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX chat_messages_visible_idx ON chat_messages (sent_at DESC) WHERE deleted_at IS NULL;

CREATE TABLE bans (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    reason      text        NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 200),
    created_by  bigint      REFERENCES users (id) ON DELETE SET NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    expires_at  timestamptz NOT NULL,
    revoked_at  timestamptz
);
CREATE INDEX bans_active_idx ON bans (user_id, expires_at) WHERE revoked_at IS NULL;

-- ---------------------------------------------------------------- music

CREATE TABLE stations (
    id          text PRIMARY KEY,
    title       text NOT NULL,
    sort_order  int  NOT NULL
);
INSERT INTO stations (id, title, sort_order) VALUES
    ('sun',          'Sunny day',    1),
    ('clouds-day',   'Cloudy day',   2),
    ('moon',         'Clear night',  3),
    ('clouds-night', 'Cloudy night', 4),
    ('rain',         'Rain',         5),
    ('storm',        'Thunderstorm', 6);

CREATE TABLE tracks (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    file_path     text        NOT NULL UNIQUE,   -- relative to MUSIC_DIR, always with "/"
    artist        text        NOT NULL,
    title         text        NOT NULL,
    duration_sec  real        NOT NULL CHECK (duration_sec > 0),
    explicit      boolean     NOT NULL DEFAULT false,
    added_at      timestamptz NOT NULL DEFAULT now()
);

-- Which track plays on which station. One track can be on several stations.
-- source = 'folder': comes from the station folder the file sits in (managed by "music scan")
-- source = 'manual': added by "music assign" and never touched by a scan
CREATE TABLE station_tracks (
    station_id  text   NOT NULL REFERENCES stations (id) ON DELETE CASCADE,
    track_id    bigint NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
    source      text   NOT NULL CHECK (source IN ('folder', 'manual')),
    PRIMARY KEY (station_id, track_id)
);
CREATE INDEX station_tracks_track_idx ON station_tracks (track_id);

-- "Recently played" — the feature that was commented out in v1.
CREATE TABLE play_history (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    station_id  text        NOT NULL REFERENCES stations (id) ON DELETE CASCADE,
    track_id    bigint      REFERENCES tracks (id) ON DELETE SET NULL,
    artist      text        NOT NULL,
    title       text        NOT NULL,
    played_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX play_history_station_idx ON play_history (station_id, played_at DESC);
