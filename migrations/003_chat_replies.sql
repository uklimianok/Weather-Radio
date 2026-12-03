-- Replies: a message can answer another message in the same room.
-- If the original is ever removed for real, the reply stays (reply_to becomes NULL).
ALTER TABLE chat_messages
    ADD COLUMN reply_to bigint REFERENCES chat_messages (id) ON DELETE SET NULL;
