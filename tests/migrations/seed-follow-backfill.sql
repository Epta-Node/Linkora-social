-- Legacy follow rows used to verify migration 029 backfills both graph tables
-- and profile counters rather than only maintaining rows inserted afterward.
INSERT INTO profiles (address, username, creator_token, updated_ledger) VALUES
    ('G_BACKFILL_TARGET', 'backfill-target', '', 1),
    ('G_BACKFILL_ONE', 'backfill-one', '', 1),
    ('G_BACKFILL_TWO', 'backfill-two', '', 1)
ON CONFLICT (address) DO NOTHING;

INSERT INTO follows (follower, followee, created_at) VALUES
    ('G_BACKFILL_ONE', 'G_BACKFILL_TARGET', 10),
    ('G_BACKFILL_TWO', 'G_BACKFILL_TARGET', 11),
    ('G_BACKFILL_ONE', 'G_BACKFILL_TWO', 12)
ON CONFLICT (follower, followee) DO NOTHING;
