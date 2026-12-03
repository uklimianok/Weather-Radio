-- Only moderators and admins may format messages (BB-code). The server decides
-- this when a message is sent and stores it, so later role changes don't
-- reformat or unformat old messages.
ALTER TABLE chat_messages ADD COLUMN formatted boolean NOT NULL DEFAULT false;

-- Existing messages: keep formatting for those written by today's moderators/admins.
UPDATE chat_messages m SET formatted = true
  FROM users u
 WHERE u.id = m.user_id AND u.role IN ('moderator', 'admin');
