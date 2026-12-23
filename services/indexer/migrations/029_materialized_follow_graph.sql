-- Materialize both directions of the follow graph for efficient list queries
-- and keep profile counters available without an aggregate join.

CREATE TABLE IF NOT EXISTS followers (
    followee   TEXT    NOT NULL,
    follower   TEXT    NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (followee, follower)
);

CREATE TABLE IF NOT EXISTS following (
    follower   TEXT    NOT NULL,
    followee   TEXT    NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (follower, followee)
);

CREATE INDEX IF NOT EXISTS idx_followers_page
    ON followers (followee, created_at DESC, follower ASC);
CREATE INDEX IF NOT EXISTS idx_following_page
    ON following (follower, created_at DESC, followee ASC);

ALTER TABLE profiles
    ADD COLUMN IF NOT EXISTS follower_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS following_count INTEGER NOT NULL DEFAULT 0;

-- Backfill both directional tables and profile counters from the canonical
-- follows relation before enabling the synchronization triggers.
INSERT INTO followers (followee, follower, created_at)
SELECT followee, follower, created_at FROM follows
ON CONFLICT (followee, follower) DO NOTHING;

INSERT INTO following (follower, followee, created_at)
SELECT follower, followee, created_at FROM follows
ON CONFLICT (follower, followee) DO NOTHING;

UPDATE profiles p
SET follower_count = counts.followers_count,
    following_count = counts.following_count
FROM (
    SELECT address,
           (SELECT COUNT(*)::int FROM follows WHERE followee = address) AS followers_count,
           (SELECT COUNT(*)::int FROM follows WHERE follower = address) AS following_count
    FROM profiles
) counts
WHERE p.address = counts.address;

CREATE OR REPLACE FUNCTION maintain_materialized_follow_graph()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO followers (followee, follower, created_at)
        VALUES (NEW.followee, NEW.follower, NEW.created_at)
        ON CONFLICT (followee, follower) DO UPDATE SET created_at = EXCLUDED.created_at;

        INSERT INTO following (follower, followee, created_at)
        VALUES (NEW.follower, NEW.followee, NEW.created_at)
        ON CONFLICT (follower, followee) DO UPDATE SET created_at = EXCLUDED.created_at;

        UPDATE profiles SET following_count = following_count + 1
        WHERE address = NEW.follower;
        UPDATE profiles SET follower_count = follower_count + 1
        WHERE address = NEW.followee;
        RETURN NEW;
    ELSIF TG_OP = 'DELETE' THEN
        DELETE FROM followers
        WHERE followee = OLD.followee AND follower = OLD.follower;
        DELETE FROM following
        WHERE follower = OLD.follower AND followee = OLD.followee;

        UPDATE profiles SET following_count = GREATEST(following_count - 1, 0)
        WHERE address = OLD.follower;
        UPDATE profiles SET follower_count = GREATEST(follower_count - 1, 0)
        WHERE address = OLD.followee;
        RETURN OLD;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE TRIGGER maintain_materialized_follow_graph_trigger
AFTER INSERT OR DELETE ON follows
FOR EACH ROW EXECUTE FUNCTION maintain_materialized_follow_graph();