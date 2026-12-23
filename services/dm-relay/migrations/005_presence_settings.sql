-- Migration: Presence opt-in settings (issue #2081)
-- Description: Per-address flag controlling whether the relay may emit that
--              address's online/offline transitions to their conversation
--              peers. The row is absent by default, which reads as opted OUT:
--              privacy is the default, and presence is never shared until the
--              address owner explicitly enables it over the settings route.

CREATE TABLE IF NOT EXISTS dm_presence_settings (
  address        VARCHAR(56) PRIMARY KEY,
  share_presence BOOLEAN     NOT NULL DEFAULT FALSE,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
