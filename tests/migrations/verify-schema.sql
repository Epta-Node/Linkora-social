-- Schema verification for the migrated database.
--
-- Every check RAISEs an exception on failure; run this file with
-- `psql -v ON_ERROR_STOP=1` so the first failed assertion aborts the script
-- with a non-zero exit code. These assertions encode the intended final state
-- and would have caught every bug the original migrations shipped with
-- (MySQL-style inline INDEX syntax, the indexer_state name collision, and the
-- foreign key to a non-unique column).

\set ON_ERROR_STOP on

DO $$
DECLARE
    expected_tables TEXT[] := ARRAY[
        'profiles', 'posts', 'follows', 'followers', 'following', 'follow_counts', 'tips', 'likes', 'pools',
        'indexer_cursor', 'indexer_state', 'raw_events', 'device_tokens',
        'sent_notifications', 'governance_proposals', 'governance_votes',
        'reports', 'blocks', 'dm_keys', 'notification_preferences', 'pool_members'
    ];
    t TEXT;
BEGIN
    -- 1. Every expected base table must exist.
    FOREACH t IN ARRAY expected_tables LOOP
        IF to_regclass('public.' || t) IS NULL THEN
            RAISE EXCEPTION 'missing expected table: %', t;
        END IF;
    END LOOP;

    -- 2. The post_scores materialized view must exist.
    IF NOT EXISTS (SELECT 1 FROM pg_matviews WHERE matviewname = 'post_scores') THEN
        RAISE EXCEPTION 'missing materialized view: post_scores';
    END IF;

    -- 3. indexer_state must be the STATE-ROOT table, not the cursor. This guards
    --    the 007_indexer_state.sql / 008_raw_events.sql name-collision regression.
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'indexer_state' AND column_name = 'state_root'
    ) THEN
        RAISE EXCEPTION 'indexer_state is missing the state_root column (name collision with the cursor table?)';
    END IF;
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'indexer_state' AND column_name = 'processed_cursor'
    ) THEN
        RAISE EXCEPTION 'indexer_state unexpectedly has processed_cursor; the cursor belongs in indexer_cursor';
    END IF;

    -- 4. The ingestion cursor lives in indexer_cursor.
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'indexer_cursor' AND column_name = 'processed_cursor'
    ) THEN
        RAISE EXCEPTION 'indexer_cursor is missing the processed_cursor column';
    END IF;

    -- 5. raw_events.id must be covered by a unique index so that foreign keys
    --    can reference it.  Before migration 017 this is a single-column unique
    --    index on raw_events(id).  After migration 017 raw_events is a
    --    partitioned table (whose unique index must include the partition key),
    --    so the single-column unique index lives on raw_events_legacy instead.
    --    Accept either: a unique index on id in raw_events, OR a unique index
    --    on id in raw_events_legacy (when that table exists).
    IF NOT EXISTS (
        SELECT 1
        FROM pg_index i
        JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
        WHERE i.indrelid IN (
                'raw_events'::regclass,
                COALESCE(
                    (SELECT oid FROM pg_class
                     WHERE relname = 'raw_events_legacy'
                       AND relkind = 'r'
                       AND relnamespace = 'public'::regnamespace
                     LIMIT 1),
                    'raw_events'::regclass   -- fallback keeps the ANY valid
                )
              )
          AND i.indisunique
          AND a.attname = 'id'
    ) THEN
        RAISE EXCEPTION 'raw_events.id must have a unique index';
    END IF;

    -- 6. sent_notifications.event_id must reference raw_events (before migration
    --    017) or raw_events_legacy (after migration 017 re-points the FK).
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint c
        JOIN pg_class ref ON ref.oid = c.confrelid
        WHERE c.conrelid = 'sent_notifications'::regclass
          AND c.contype  = 'f'
          AND ref.relname IN ('raw_events', 'raw_events_legacy')
    ) THEN
        RAISE EXCEPTION 'sent_notifications is missing its foreign key to raw_events';
    END IF;

    -- 7. Full-text search column added by 013_posts_fts.sql must be present.
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'posts' AND column_name = 'content_tsv'
    ) THEN
        RAISE EXCEPTION 'posts.content_tsv (full-text search) column is missing';
    END IF;

    -- 8. The reports updated_at trigger must exist.
    IF NOT EXISTS (
        SELECT 1 FROM pg_trigger
        WHERE tgrelid = 'reports'::regclass AND tgname = 'reports_updated_at_trigger'
    ) THEN
        RAISE EXCEPTION 'reports_updated_at_trigger is missing';
    END IF;

    -- 9. The MySQL-style inline indexes must have materialised as real indexes.
    IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_posts_author') THEN
        RAISE EXCEPTION 'idx_posts_author index is missing';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_tips_post_id') THEN
        RAISE EXCEPTION 'idx_tips_post_id index is missing';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_reports_status') THEN
        RAISE EXCEPTION 'idx_reports_status index is missing';
    END IF;

    -- 10. The materialized follow lists and profile counters are queryable.
    IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_followers_page') THEN
        RAISE EXCEPTION 'idx_followers_page index is missing';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_following_page') THEN
        RAISE EXCEPTION 'idx_following_page index is missing';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'profiles' AND column_name = 'follower_count'
    ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'profiles' AND column_name = 'following_count'
    ) THEN
        RAISE EXCEPTION 'profiles is missing denormalized follow counters';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_trigger
        WHERE tgrelid = 'follows'::regclass
          AND tgname = 'maintain_materialized_follow_graph_trigger'
    ) THEN
        RAISE EXCEPTION 'materialized follow graph trigger is missing';
    END IF;

    RAISE NOTICE 'schema verification passed: % base tables, post_scores view, all constraints present',
        array_length(expected_tables, 1);
END $$;
