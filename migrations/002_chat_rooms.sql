-- Chat rooms: one room per station, so people chat with those who
-- listen to the same music. Older messages go to the "sun" room.

ALTER TABLE chat_messages
    ADD COLUMN room text NOT NULL DEFAULT 'sun' REFERENCES stations (id) ON DELETE CASCADE;

-- From now on every new message must say which room it belongs to.
ALTER TABLE chat_messages ALTER COLUMN room DROP DEFAULT;

DROP INDEX chat_messages_visible_idx;
CREATE INDEX chat_messages_room_idx ON chat_messages (room, sent_at DESC) WHERE deleted_at IS NULL;
