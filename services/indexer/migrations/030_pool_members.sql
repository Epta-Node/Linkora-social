-- Migration 030: pool membership
--
-- One row per wallet that joined a pool on-chain (PoolJoinedEvent). The
-- contract has no "leave" entry point, so rows are only ever inserted and the
-- member count of a pool is the number of its rows.
--
-- pool_id deliberately has no foreign key to pools: a join must not abort the
-- ingest batch when the pool's own creation event was never indexed.

CREATE TABLE IF NOT EXISTS pool_members (
    pool_id       TEXT    NOT NULL,
    member        TEXT    NOT NULL,
    joined_ledger INTEGER NOT NULL,
    PRIMARY KEY (pool_id, member)
);
