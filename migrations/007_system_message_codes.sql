-- System messages (ban notices…) remember WHAT happened, not only English text,
-- so every reader sees them in their own language:
--   {"code": "sys.banned", "params": {"target": "spam", "mod": "mia", "duration": 60, "reason": "flood"}}
-- The text column keeps the English version for old clients and the database.
ALTER TABLE chat_messages ADD COLUMN system jsonb;
