\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
    alice TEXT := 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAALICE';
    bob   TEXT := 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABOB';
    carol TEXT := 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAROL';
BEGIN
    IF (SELECT count(*) FROM followers WHERE followee = 'G_BACKFILL_TARGET') <> 2
       OR (SELECT count(*) FROM following WHERE follower = 'G_BACKFILL_ONE') <> 2 THEN
        RAISE EXCEPTION 'pre-migration follow rows were not backfilled';
    END IF;
    IF (SELECT follower_count FROM profiles WHERE address = 'G_BACKFILL_TARGET') <> 2
       OR (SELECT following_count FROM profiles WHERE address = 'G_BACKFILL_ONE') <> 2
       OR (SELECT follower_count FROM profiles WHERE address = 'G_BACKFILL_TWO') <> 1 THEN
        RAISE EXCEPTION 'pre-migration profile counters were not backfilled';
    END IF;

    IF (SELECT count(*) FROM followers WHERE followee = alice) <> 2 THEN
        RAISE EXCEPTION 'seed followers are missing from the materialized relation';
    END IF;
    IF (SELECT count(*) FROM following WHERE follower = bob) <> 1 THEN
        RAISE EXCEPTION 'seed following rows are missing from the materialized relation';
    END IF;
    IF (SELECT follower_count FROM profiles WHERE address = alice) <> 2
       OR (SELECT following_count FROM profiles WHERE address = bob) <> 1 THEN
        RAISE EXCEPTION 'seed profile follow counters are incorrect';
    END IF;

    INSERT INTO follows (follower, followee, created_at)
    VALUES (bob, carol, 120)
    ON CONFLICT (follower, followee) DO NOTHING;

    IF NOT EXISTS (SELECT 1 FROM followers WHERE followee = carol AND follower = bob)
       OR NOT EXISTS (SELECT 1 FROM following WHERE follower = bob AND followee = carol) THEN
        RAISE EXCEPTION 'follow insert did not materialize both graph directions';
    END IF;
    IF (SELECT following_count FROM profiles WHERE address = bob) <> 2
       OR (SELECT follower_count FROM profiles WHERE address = carol) <> 1 THEN
        RAISE EXCEPTION 'follow insert did not update profile counters';
    END IF;

    -- A duplicate edge must not inflate counts or duplicate either graph row.
    INSERT INTO follows (follower, followee, created_at)
    VALUES (bob, carol, 121)
    ON CONFLICT (follower, followee) DO NOTHING;
    IF (SELECT following_count FROM profiles WHERE address = bob) <> 2
       OR (SELECT follower_count FROM profiles WHERE address = carol) <> 1 THEN
        RAISE EXCEPTION 'duplicate follow changed profile counters';
    END IF;

    DELETE FROM follows WHERE follower = bob AND followee = carol;
    IF EXISTS (SELECT 1 FROM followers WHERE followee = carol AND follower = bob)
       OR EXISTS (SELECT 1 FROM following WHERE follower = bob AND followee = carol) THEN
        RAISE EXCEPTION 'unfollow did not remove both graph directions';
    END IF;
    IF (SELECT following_count FROM profiles WHERE address = bob) <> 1
       OR (SELECT follower_count FROM profiles WHERE address = carol) <> 0 THEN
        RAISE EXCEPTION 'unfollow did not update profile counters';
    END IF;
END $$;

ROLLBACK;