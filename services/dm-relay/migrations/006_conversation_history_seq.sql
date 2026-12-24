-- Migration: Add stable monotonic ordering sequence for conversation history pagination (#2082)

ALTER TABLE dm_messages
  ADD COLUMN IF NOT EXISTS seq BIGSERIAL;

CREATE INDEX IF NOT EXISTS idx_dm_messages_conversation_seq
  ON dm_messages (conversation_id, seq DESC);
