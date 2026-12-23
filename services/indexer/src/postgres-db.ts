import { Pool } from "pg";
import {
  Database,
  Profile,
  Follow,
  Post,
  Like,
  Tip,
  Pool as PoolModel,
  GovernanceProposal,
  GovernanceVote,
} from "./db";
import { followCountDriftTotal } from "./metrics";

/** Escape LIKE/ILIKE wildcards so user input is matched literally. */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

/** Wallets that joined the pool in the enclosing `FROM pools` query. */
const POOL_MEMBER_COUNT_SQL =
  "(SELECT COUNT(*) FROM pool_members m WHERE m.pool_id = pools.pool_id)::int AS member_count";

export class PostgresDatabase implements Database {
  private pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  // ───────────────────────────────── Profiles ─────────────────────────────────

  async upsertProfile(profile: Profile): Promise<void> {
    await this.pool.query(
      `
      INSERT INTO profiles (address, username, creator_token, updated_ledger, follower_count, following_count)
      VALUES (
        $1, $2, $3, $4,
        COALESCE((SELECT followers_count FROM follow_counts WHERE user_address = $1), 0),
        COALESCE((SELECT following_count FROM follow_counts WHERE user_address = $1), 0)
      )
      ON CONFLICT (address)
      DO UPDATE SET
        username = EXCLUDED.username,
        creator_token = EXCLUDED.creator_token,
        updated_ledger = EXCLUDED.updated_ledger
      `,
      [profile.address, profile.username, profile.creator_token, profile.updated_ledger]
    );
  }

  async deleteProfile(address: string): Promise<void> {
    await this.pool.query(`DELETE FROM profiles WHERE address = $1`, [address]);
  }
  async getProfile(address: string): Promise<Profile | null> {
    const res = await this.pool.query(
      `
      SELECT address, username, creator_token, updated_ledger, follower_count, following_count
      FROM profiles
      WHERE address = $1
      `,
      [address]
    );
    const row = res.rows[0];
    return row
      ? {
          ...row,
          updated_ledger: Number(row.updated_ledger),
          follower_count: Number(row.follower_count ?? 0),
          following_count: Number(row.following_count ?? 0),
        }
      : null;
  }

  async searchProfiles(filters: {
    q: string;
    limit: number;
    offset: number;
  }): Promise<{ profiles: Profile[]; total: number }> {
    const { q, limit, offset } = filters;
    const trimmed = q.trim();
    if (!trimmed) return { profiles: [], total: 0 };

    const pattern = `%${escapeLikePattern(trimmed)}%`;
    const prefix = `${escapeLikePattern(trimmed)}%`;

    const totalRes = await this.pool.query(
      `
      SELECT COUNT(*)::int AS total
      FROM profiles
      WHERE username ILIKE $1 ESCAPE '\\'
        OR address ILIKE $1 ESCAPE '\\'
      `,
      [pattern]
    );
    const total = totalRes.rows[0]?.total ?? 0;

    const res = await this.pool.query(
      `
      SELECT
        p.address,
        p.username,
        p.creator_token,
        p.updated_ledger,
        p.follower_count,
        p.following_count
      FROM profiles p
      WHERE p.username ILIKE $1 ESCAPE '\\'
        OR p.address ILIKE $1 ESCAPE '\\'
      ORDER BY
        (LOWER(p.username) = LOWER($2)) DESC,
        (LOWER(p.username) LIKE LOWER($3) ESCAPE '\\') DESC,
        p.follower_count DESC,
        p.username ASC
      OFFSET $4 LIMIT $5
      `,
      [pattern, trimmed, prefix, offset, limit]
    );

    const profiles: Profile[] = res.rows.map((row) => ({
      address: row.address,
      username: row.username,
      creator_token: row.creator_token,
      updated_ledger: Number(row.updated_ledger),
      follower_count: Number(row.follower_count ?? 0),
      following_count: Number(row.following_count ?? 0),
    }));

    return { profiles, total };
  }

  // ───────────────────────────────── Follows ──────────────────────────────────

  async insertFollow(follow: Follow): Promise<void> {
    await this.pool.query(
      `
      INSERT INTO follows (follower, followee, created_at)
      VALUES ($1, $2, $3)
      ON CONFLICT (follower, followee) DO NOTHING
      `,
      [follow.follower, follow.followee, follow.ledger]
    );
  }

  async deleteFollow(follower: string, followee: string): Promise<void> {
    await this.pool.query(
      `
      DELETE FROM follows
      WHERE follower = $1 AND followee = $2
      `,
      [follower, followee]
    );
  }

  /** Rebuild trigger-maintained counts from the authoritative follows table. */
  async reconcileFollowCounts(): Promise<number> {
    const result = await this.pool.query<{ drifted: number | string }>(`
      WITH expected AS (
        SELECT address AS user_address,
               (SELECT COUNT(*) FROM follows WHERE follower = address)::int AS following_count,
               (SELECT COUNT(*) FROM follows WHERE followee = address)::int AS followers_count
        FROM profiles
        UNION
        SELECT follower, COUNT(*)::int, (SELECT COUNT(*) FROM follows WHERE followee = follower)::int
        FROM follows GROUP BY follower
        UNION
        SELECT followee, (SELECT COUNT(*) FROM follows WHERE follower = followee)::int, COUNT(*)::int
        FROM follows GROUP BY followee
      ), drift AS (
        SELECT e.user_address
        FROM expected e
        FULL OUTER JOIN follow_counts c USING (user_address)
        WHERE COALESCE(e.followers_count, 0) <> COALESCE(c.followers_count, 0)
           OR COALESCE(e.following_count, 0) <> COALESCE(c.following_count, 0)
      ), upsert AS (
        INSERT INTO follow_counts (user_address, followers_count, following_count)
        SELECT user_address, followers_count, following_count FROM expected
        ON CONFLICT (user_address) DO UPDATE SET
          followers_count = EXCLUDED.followers_count,
          following_count = EXCLUDED.following_count
      ), profile_sync AS (
        UPDATE profiles p
        SET follower_count = e.followers_count,
            following_count = e.following_count
        FROM expected e
        WHERE p.address = e.user_address
      )
      SELECT COUNT(*)::int AS drifted FROM drift
    `);
    const drifted = Number(result.rows[0]?.drifted ?? 0);
    if (drifted > 0) followCountDriftTotal.inc(drifted);
    return drifted;
  }

  async getFollowers(
    address: string,
    limit: number,
    offset: number
  ): Promise<{ followers: string[]; total: number }> {
    const totalRes = await this.pool.query(
      `SELECT COUNT(*)::int AS total FROM followers WHERE followee = $1`,
      [address]
    );
    const total = totalRes.rows[0]?.total ?? 0;

    const res = await this.pool.query(
      `
      SELECT follower
      FROM followers
      WHERE followee = $1
      ORDER BY created_at DESC, follower ASC
      OFFSET $2 LIMIT $3
      `,
      [address, offset, limit]
    );

    return { followers: res.rows.map((r) => r.follower as string), total };
  }

  async getFollowing(
    address: string,
    limit: number,
    offset: number
  ): Promise<{ following: string[]; total: number }> {
    const totalRes = await this.pool.query(
      `SELECT COUNT(*)::int AS total FROM following WHERE follower = $1`,
      [address]
    );
    const total = totalRes.rows[0]?.total ?? 0;

    const res = await this.pool.query(
      `
      SELECT followee
      FROM following
      WHERE follower = $1
      ORDER BY created_at DESC, followee ASC
      OFFSET $2 LIMIT $3
      `,
      [address, offset, limit]
    );

    return { following: res.rows.map((r) => r.followee as string), total };
  }

  // ───────────────────────────────── Posts ────────────────────────────────────

  async insertPost(post: Post): Promise<void> {
    const content = (post as { content?: string }).content ?? "";
    const tags = Array.from(new Set((content.match(/#[\w]+/g) || []).map((t) => t.toLowerCase())));

    await this.pool.query(
      `
      INSERT INTO posts (id, author, content, tip_total, like_count, created_at, deleted_at, tags)
      VALUES ($1, $2, $3, $4, $5, to_timestamp($6), NULL, $7)
      ON CONFLICT (id) DO NOTHING
      `,
      [
        post.id.toString(),
        post.author,
        content,
        post.tip_total.toString(),
        post.like_count.toString(),
        post.created_ledger,
        tags,
      ]
    );
  }

  async markPostDeleted(post_id: bigint, deleted_ledger: number): Promise<void> {
    await this.pool.query(
      `
      UPDATE posts
      SET deleted_at = to_timestamp($2)
      WHERE id = $1 AND deleted_at IS NULL

      `,
      [post_id.toString(), deleted_ledger]
    );
  }

  async incrementPostLikeCount(post_id: bigint): Promise<void> {
    await this.pool.query(
      `
      UPDATE posts
      SET like_count = like_count + 1
      WHERE id = $1 AND deleted_at IS NULL
      `,
      [post_id.toString()]
    );
  }

  async addPostTipTotal(post_id: bigint, net_amount: bigint): Promise<void> {
    await this.pool.query(
      `
      UPDATE posts
      SET tip_total = tip_total + $1
      WHERE id = $2 AND deleted_at IS NULL
      `,
      [net_amount.toString(), post_id.toString()]
    );
  }

  async getPost(post_id: bigint): Promise<Post | null> {
    const res = await this.pool.query(
      `
      SELECT
        id,
        author,
        content,
        deleted_at IS NOT NULL AS deleted,
        tip_total,
        like_count,
        extract(epoch from created_at)::bigint AS created_ledger,
        CASE WHEN deleted_at IS NULL THEN NULL ELSE extract(epoch from deleted_at)::bigint END AS deleted_ledger
      FROM posts
      WHERE id = $1
      `,
      [post_id.toString()]
    );

    if (res.rows.length === 0) return null;
    const row = res.rows[0];

    return {
      id: BigInt(row.id),
      author: row.author,
      content: row.content,
      deleted: row.deleted,
      tip_total: BigInt(row.tip_total),
      like_count: BigInt(row.like_count),
      created_ledger: Number(row.created_ledger),
      deleted_ledger: row.deleted_ledger === null ? null : Number(row.deleted_ledger),
    };
  }

  async getPostTipCount(post_id: bigint): Promise<number> {
    const res = await this.pool.query(
      `SELECT COUNT(*)::int AS count FROM tips WHERE post_id = $1`,
      [post_id.toString()]
    );
    return Number(res.rows[0]?.count ?? 0);
  }

  async listPosts(filters: {
    author?: string;
    limit: number;
    offset: number;
  }): Promise<{ posts: Post[]; total: number }> {
    const { author, limit, offset } = filters;

    const totalRes = await this.pool.query(
      `
      SELECT COUNT(*)::int AS total
      FROM posts
      WHERE ($1::text IS NULL OR author = $1)
      `,
      [author ?? null]
    );
    const total = totalRes.rows[0]?.total ?? 0;

    const res = await this.pool.query(
      `
      SELECT
        id,
        author,
        content,
        deleted_at IS NOT NULL AS deleted,
        tip_total,
        like_count,
        extract(epoch from created_at)::bigint AS created_ledger,
        CASE WHEN deleted_at IS NULL THEN NULL ELSE extract(epoch from deleted_at)::bigint END AS deleted_ledger
      FROM posts
      WHERE ($1::text IS NULL OR author = $1)
      ORDER BY created_at DESC
      OFFSET $2 LIMIT $3
      `,
      [author ?? null, offset, limit]
    );

    const posts: Post[] = res.rows.map((row) => ({
      id: BigInt(row.id),
      author: row.author,
      content: row.content,
      deleted: row.deleted,
      tip_total: BigInt(row.tip_total),
      like_count: BigInt(row.like_count),
      created_ledger: Number(row.created_ledger),
      deleted_ledger: row.deleted_ledger === null ? null : Number(row.deleted_ledger),
    }));

    return { posts, total };
  }

  async searchPosts(filters: {
    q?: string;
    tag?: string;
    limit: number;
    offset: number;
  }): Promise<{ posts: Post[]; total: number }> {
    const { q, tag, limit, offset } = filters;

    if (tag || (q && q.startsWith("#"))) {
      const searchTag = (tag || q!).toLowerCase();

      const totalRes = await this.pool.query(
        `
        SELECT COUNT(*)::int AS total
        FROM posts
        WHERE deleted_at IS NULL
          AND $1 = ANY(tags)
        `,
        [searchTag]
      );
      const total = totalRes.rows[0]?.total ?? 0;

      const res = await this.pool.query(
        `
        SELECT
          id,
          author,
          content,
          tags,
          deleted_at IS NOT NULL AS deleted,
          tip_total,
          like_count,
          extract(epoch from created_at)::bigint AS created_ledger,
          CASE WHEN deleted_at IS NULL THEN NULL ELSE extract(epoch from deleted_at)::bigint END AS deleted_ledger
        FROM posts
        WHERE deleted_at IS NULL
          AND $1 = ANY(tags)
        ORDER BY created_at DESC
        OFFSET $2 LIMIT $3
        `,
        [searchTag, offset, limit]
      );

      const posts: Post[] = res.rows.map((row) => ({
        id: BigInt(row.id),
        author: row.author,
        content: row.content,
        tags: row.tags || [],
        deleted: row.deleted,
        tip_total: BigInt(row.tip_total),
        like_count: BigInt(row.like_count),
        created_ledger: Number(row.created_ledger),
        deleted_ledger: row.deleted_ledger === null ? null : Number(row.deleted_ledger),
      }));

      return { posts, total };
    }

    const sanitised = (q || "")
      .trim()
      .replace(/[^\w\s]/gu, " ")
      .trim();

    if (!sanitised) {
      return { posts: [], total: 0 };
    }

    const tsQuery = sanitised
      .split(/\s+/)
      .filter(Boolean)
      .map((t) => `${t}:*`)
      .join(" & ");

    const totalRes = await this.pool.query(
      `
      SELECT COUNT(*)::int AS total
      FROM posts
      WHERE deleted_at IS NULL
        AND content_tsv @@ to_tsquery('english', $1)
      `,
      [tsQuery]
    );
    const total = totalRes.rows[0]?.total ?? 0;

    const res = await this.pool.query(
      `
      SELECT
        id,
        author,
        content,
        tags,
        deleted_at IS NOT NULL AS deleted,
        tip_total,
        like_count,
        extract(epoch from created_at)::bigint AS created_ledger,
        CASE WHEN deleted_at IS NULL THEN NULL ELSE extract(epoch from deleted_at)::bigint END AS deleted_ledger,
        ts_rank(content_tsv, to_tsquery('english', $1)) AS rank
      FROM posts
      WHERE deleted_at IS NULL
        AND content_tsv @@ to_tsquery('english', $1)
      ORDER BY rank DESC, created_at DESC
      OFFSET $2 LIMIT $3
      `,
      [tsQuery, offset, limit]
    );

    const posts: Post[] = res.rows.map((row) => ({
      id: BigInt(row.id),
      author: row.author,
      content: row.content,
      tags: row.tags || [],
      deleted: row.deleted,
      tip_total: BigInt(row.tip_total),
      like_count: BigInt(row.like_count),
      created_ledger: Number(row.created_ledger),
      deleted_ledger: row.deleted_ledger === null ? null : Number(row.deleted_ledger),
    }));

    return { posts, total };
  }

  /**
   * Cursor-based post list using a composite (created_at, id) keyset.
   *
   * The opaque cursor is `base64("isoTimestamp|id")`.  Using a composite key
   * prevents duplicates/skips when rows share a `created_at` value (e.g.
   * multiple posts ingested in the same ledger).  Fetches `limit + 1` rows so
   * we can cheaply detect whether a next page exists without a COUNT query.
   */
  async listPostsCursor(filters: {
    author?: string;
    limit: number;
    cursor?: string;
    q?: string;
  }): Promise<{ posts: Post[]; nextCursor: string | null }> {
    const { author, limit, cursor, q } = filters;

    const params: unknown[] = [author ?? null];
    let whereExtra = "";
    let qParamIndex: number | undefined;

    if (q && q.trim().length > 0) {
      params.push(q.trim());
      qParamIndex = params.length;
      whereExtra += ` AND (search_vector @@ plainto_tsquery('english', $${qParamIndex}) OR content ILIKE '%' || $${qParamIndex} || '%')`;
    }

    if (cursor !== undefined) {
      let decoded: string;
      try {
        decoded = Buffer.from(cursor, "base64").toString("utf-8");
      } catch {
        decoded = "";
      }
      const sep = decoded.lastIndexOf("|");
      if (sep > 0 && sep < decoded.length - 1) {
        const tsValue = decoded.slice(0, sep);
        const idValue = decoded.slice(sep + 1);
        const tsDate = new Date(tsValue);
        if (!Number.isNaN(tsDate.getTime()) && /^\d+$/.test(idValue)) {
          // Composite keyset: (created_at, id) < (cursorTs, cursorId)
          // — strictly ordered even when created_at ties.
          params.push(tsDate.toISOString(), idValue);
          whereExtra = ` AND (created_at, id) < ($2::timestamptz, $3::bigint)`;
        }
      }
    }

    params.push(limit + 1);
    const limitParam = `$${params.length}`;

    const res = await this.pool.query(
      `
      SELECT
        id,
        author,
        content,
        created_at,
        deleted_at IS NOT NULL AS deleted,
        tip_total,
        like_count,
        extract(epoch from created_at)::bigint AS created_ledger,
        CASE WHEN deleted_at IS NULL THEN NULL
             ELSE extract(epoch from deleted_at)::bigint
        END AS deleted_ledger
      FROM posts
      WHERE ($1::text IS NULL OR author = $1)
      ${whereExtra}
      ${qParamIndex ? `ORDER BY ts_rank(search_vector, plainto_tsquery('english', $${qParamIndex})) DESC, created_at DESC, id DESC` : `ORDER BY created_at DESC, id DESC`}
      LIMIT ${limitParam}
      `,
      params
    );

    const hasMore = res.rows.length > limit;
    const rows = hasMore ? res.rows.slice(0, limit) : res.rows;

    const posts: Post[] = rows.map((row) => ({
      id: BigInt(row.id),
      author: row.author,
      content: row.content,
      deleted: row.deleted,
      tip_total: BigInt(row.tip_total),
      like_count: BigInt(row.like_count),
      created_ledger: Number(row.created_ledger),
      deleted_ledger: row.deleted_ledger === null ? null : Number(row.deleted_ledger),
    }));

    let nextCursor: string | null = null;
    if (hasMore && rows.length > 0) {
      const last = rows[rows.length - 1];
      const ts =
        last.created_at instanceof Date ? last.created_at.toISOString() : String(last.created_at);
      nextCursor = Buffer.from(`${ts}|${last.id}`, "utf-8").toString("base64");
    }

    return { posts, nextCursor };
  }

  /**
   * Cursor-based governance proposal list sorted by proposal_id DESC.
   *
   * The opaque cursor is `base64("proposalId|proposalId")`.  Using proposal_id
   * as both the sort column and the tie-breaker keeps the implementation
   * consistent with the composite keyset pattern while remaining simple since
   * proposal_id is already unique.
   */
  async listGovernanceProposalsCursor(filters: {
    limit: number;
    cursor?: string;
  }): Promise<{ proposals: GovernanceProposal[]; nextCursor: string | null }> {
    const { limit, cursor } = filters;

    const params: unknown[] = [];
    let whereClause = "WHERE 1=1";

    if (cursor !== undefined) {
      let decoded: string;
      try {
        decoded = Buffer.from(cursor, "base64").toString("utf-8");
      } catch {
        decoded = "";
      }
      const sep = decoded.lastIndexOf("|");
      if (sep > 0 && sep < decoded.length - 1) {
        const idValue = decoded.slice(0, sep);
        if (/^\d+$/.test(idValue)) {
          params.push(idValue);
          whereClause = `WHERE proposal_id < $1::bigint`;
        }
      }
    }

    params.push(limit + 1);
    const limitParam = `$${params.length}`;

    const res = await this.pool.query(
      `
      SELECT proposal_id, proposer, parameter, new_value, votes_for, votes_against,
             status, created_ledger, updated_ledger
      FROM governance_proposals
      ${whereClause}
      ORDER BY proposal_id DESC
      LIMIT ${limitParam}
      `,
      params
    );

    const hasMore = res.rows.length > limit;
    const rows = hasMore ? res.rows.slice(0, limit) : res.rows;

    const proposals: GovernanceProposal[] = rows.map((row) => ({
      proposal_id: BigInt(row.proposal_id),
      proposer: row.proposer,
      parameter: row.parameter,
      new_value: BigInt(row.new_value),
      votes_for: BigInt(row.votes_for),
      votes_against: BigInt(row.votes_against),
      status: row.status,
      created_ledger: row.created_ledger,
      updated_ledger: row.updated_ledger,
    }));

    let nextCursor: string | null = null;
    if (hasMore && rows.length > 0) {
      const last = rows[rows.length - 1];
      nextCursor = Buffer.from(`${last.proposal_id}|${last.proposal_id}`, "utf-8").toString(
        "base64"
      );
    }

    return { proposals, nextCursor };
  }

  /**
   * Cursor-based pool list sorted by created_ledger DESC, pool_id DESC.
   *
   * The opaque cursor is `base64("createdLedger|pool_id")`.
   */
  async listPoolsCursor(filters: {
    limit: number;
    cursor?: string;
  }): Promise<{ pools: PoolModel[]; nextCursor: string | null }> {
    const { limit, cursor } = filters;

    const params: unknown[] = [];
    let whereExtra = "";

    if (cursor !== undefined) {
      let decoded: string;
      try {
        decoded = Buffer.from(cursor, "base64").toString("utf-8");
      } catch {
        decoded = "";
      }
      const sep = decoded.lastIndexOf("|");
      if (sep > 0 && sep < decoded.length - 1) {
        const ledgerValue = decoded.slice(0, sep);
        const poolIdValue = decoded.slice(sep + 1);
        if (/^\d+$/.test(ledgerValue)) {
          params.push(ledgerValue, poolIdValue);
          whereExtra = `WHERE (created_ledger, pool_id) < ($1::bigint, $2::text)`;
        }
      }
    }

    params.push(limit + 1);
    const limitParam = `$${params.length}`;

    const res = await this.pool.query(
      `
      SELECT pool_id, token, balance, admins, threshold, created_ledger, updated_ledger,
        ${POOL_MEMBER_COUNT_SQL}
      FROM pools
      ${whereExtra}
      ORDER BY created_ledger DESC, pool_id DESC
      LIMIT ${limitParam}
      `,
      params
    );

    const hasMore = res.rows.length > limit;
    const rows = hasMore ? res.rows.slice(0, limit) : res.rows;

    const pools: PoolModel[] = rows.map((row) => ({
      pool_id: row.pool_id,
      token: row.token,
      balance: BigInt(row.balance),
      admins: row.admins ?? [],
      threshold: Number(row.threshold),
      created_ledger: Number(row.created_ledger),
      updated_ledger: Number(row.updated_ledger),
      member_count: Number(row.member_count ?? 0),
    }));

    let nextCursor: string | null = null;
    if (hasMore && rows.length > 0) {
      const last = rows[rows.length - 1];
      nextCursor = Buffer.from(`${last.created_ledger}|${last.pool_id}`, "utf-8").toString(
        "base64"
      );
    }

    return { pools, nextCursor };
  }

  /**
   * Cursor-based profiles list sorted by updated_ledger DESC, address DESC.
   *
   * The opaque cursor is `base64("updatedLedger|address")`.
   */
  async listProfilesCursor(filters: {
    limit: number;
    cursor?: string;
  }): Promise<{ profiles: import("./db").Profile[]; nextCursor: string | null }> {
    const { limit, cursor } = filters;

    const params: unknown[] = [];
    let whereExtra = "";

    if (cursor !== undefined) {
      let decoded: string;
      try {
        decoded = Buffer.from(cursor, "base64").toString("utf-8");
      } catch {
        decoded = "";
      }
      const sep = decoded.lastIndexOf("|");
      if (sep > 0 && sep < decoded.length - 1) {
        const ledgerValue = decoded.slice(0, sep);
        const addrValue = decoded.slice(sep + 1);
        if (/^\d+$/.test(ledgerValue)) {
          params.push(ledgerValue, addrValue);
          whereExtra = `WHERE (updated_ledger, address) < ($1::bigint, $2::text)`;
        }
      }
    }

    params.push(limit + 1);
    const limitParam = `$${params.length}`;

    const res = await this.pool.query(
      `
      SELECT address, username, creator_token, updated_ledger, follower_count, following_count
      FROM profiles
      ${whereExtra}
      ORDER BY updated_ledger DESC, address DESC
      LIMIT ${limitParam}
      `,
      params
    );

    const hasMore = res.rows.length > limit;
    const rows = hasMore ? res.rows.slice(0, limit) : res.rows;

    const profiles: import("./db").Profile[] = rows.map((row) => ({
      address: row.address,
      username: row.username,
      creator_token: row.creator_token,
      updated_ledger: Number(row.updated_ledger),
      follower_count: Number(row.follower_count ?? 0),
      following_count: Number(row.following_count ?? 0),
    }));

    let nextCursor: string | null = null;
    if (hasMore && rows.length > 0) {
      const last = rows[rows.length - 1];
      nextCursor = Buffer.from(`${last.updated_ledger}|${last.address}`, "utf-8").toString(
        "base64"
      );
    }

    return { profiles, nextCursor };
  }

  // ───────────────────────────────── Likes ────────────────────────────────────

  async upsertLike(like: Like): Promise<boolean> {
    const res = await this.pool.query(
      `
      INSERT INTO likes (post_id, user_address, created_at, tx_hash)
      VALUES ($1, $2, to_timestamp($3), '')
      ON CONFLICT (post_id, user_address) DO NOTHING
      RETURNING post_id
      `,
      [like.post_id.toString(), like.user, like.ledger]
    );
    return (res.rowCount ?? 0) > 0;
  }

  // Note: Like handler in this repo uses the raw handlers (pg Pool directly),
  // and this method exists mainly to satisfy the Database interface.

  // ───────────────────────────────── Tips ─────────────────────────────────────


  /**
   * Cursor-based tips list sorted by (created_at DESC, id DESC).
   * Cursor encodes "isoTimestamp|id".
   */
  async listTipsCursor(filters: {
    limit: number;
    cursor?: string;
    post_id?: bigint;
    tipper?: string;
  }): Promise<{ tips: import("./db").Tip[]; nextCursor: string | null }> {
    const { limit, cursor, post_id, tipper } = filters;
    const params: unknown[] = [];
    const conditions: string[] = [];

    if (post_id !== undefined) {
      params.push(post_id.toString());
      conditions.push(`post_id = $${params.length}::bigint`);
    }
    if (tipper !== undefined) {
      params.push(tipper);
      conditions.push(`tipper = $${params.length}`);
    }

    if (cursor !== undefined) {
      let decoded: string;
      try {
        decoded = Buffer.from(cursor, "base64").toString("utf-8");
      } catch {
        decoded = "";
      }
      const sep = decoded.lastIndexOf("|");
      if (sep > 0 && sep < decoded.length - 1) {
        const tsValue = decoded.slice(0, sep);
        const idValue = decoded.slice(sep + 1);
        const tsDate = new Date(tsValue);
        if (!Number.isNaN(tsDate.getTime()) && /^\d+$/.test(idValue)) {
          params.push(tsDate.toISOString(), idValue);
          conditions.push(`(created_at, id) < ($${params.length - 1}::timestamptz, $${params.length}::int)`);
        }
      }
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    params.push(limit + 1);
    const limitParam = `$${params.length}`;

    const res = await this.pool.query(
      `
      SELECT id, post_id, tipper, amount, fee, created_at, tx_hash
      FROM tips
      ${whereClause}
      ORDER BY created_at DESC, id DESC
      LIMIT ${limitParam}
      `,
      params
    );

    const hasMore = res.rows.length > limit;
    const rows = hasMore ? res.rows.slice(0, limit) : res.rows;
    const tips = rows.map((row) => ({
      id: Number(row.id),
      post_id: BigInt(row.post_id),
      tipper: row.tipper,
      amount: BigInt(row.amount),
      fee: BigInt(row.fee),
      ledger: 0,
      tx_hash: row.tx_hash,
    }));

    let nextCursor: string | null = null;
    if (hasMore && rows.length > 0) {
      const last = rows[rows.length - 1];
      const ts = last.created_at instanceof Date ? last.created_at.toISOString() : String(last.created_at);
      nextCursor = Buffer.from(`${ts}|${last.id}`, "utf-8").toString("base64");
    }
    return { tips, nextCursor };
  }
  async insertTip(tip: Tip): Promise<void> {
    await this.pool.query(
      `
      INSERT INTO tips (post_id, tipper, amount, fee, created_at, tx_hash)
      VALUES ($1, $2, $3, $4, to_timestamp($5), $6)
      ON CONFLICT (tx_hash) DO NOTHING
      `,
      [
        tip.post_id.toString(),
        tip.tipper,
        tip.amount.toString(),
        tip.fee.toString(),
        tip.ledger,
        tip.tx_hash,
      ]
    );
  }

  // ───────────────────────────────── Pools ────────────────────────────────────

  async upsertPool(pool: PoolModel): Promise<void> {
    await this.pool.query(
      `
      INSERT INTO pools (pool_id, token, balance, admins, threshold, created_ledger, updated_ledger)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (pool_id) DO UPDATE SET
        token = EXCLUDED.token,
        balance = EXCLUDED.balance,
        admins = EXCLUDED.admins,
        threshold = EXCLUDED.threshold,
        created_ledger = EXCLUDED.created_ledger,
        updated_ledger = EXCLUDED.updated_ledger
      `,
      [
        pool.pool_id,
        pool.token,
        pool.balance.toString(),
        pool.admins,
        pool.threshold,
        pool.created_ledger,
        pool.updated_ledger,
      ]
    );
  }

  async adjustPoolBalance(pool_id: string, delta: bigint, ledger: number): Promise<void> {
    await this.pool.query(
      `
      UPDATE pools
      SET balance = balance + $1, updated_ledger = $3
      WHERE pool_id = $2
      `,
      [delta.toString(), pool_id, ledger]
    );
  }

  async insertPool(pool: PoolModel): Promise<void> {
    await this.pool.query(
      `
      INSERT INTO pools (pool_id, token, balance, admins, threshold, created_ledger, updated_ledger)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (pool_id) DO NOTHING
      `,
      [
        pool.pool_id,
        pool.token,
        pool.balance.toString(),
        pool.admins,
        pool.threshold,
        pool.created_ledger,
        pool.updated_ledger,
      ]
    );
  }

  async getPool(pool_id: string): Promise<PoolModel | null> {
    const res = await this.pool.query(
      `
      SELECT pool_id, token, balance, admins, threshold, created_ledger, updated_ledger,
        ${POOL_MEMBER_COUNT_SQL}
      FROM pools
      WHERE pool_id = $1
      `,
      [pool_id]
    );
    const row = res.rows[0];
    if (!row) return null;

    return {
      pool_id: row.pool_id,
      token: row.token,
      balance: BigInt(row.balance),
      admins: row.admins ?? [],
      threshold: Number(row.threshold),
      created_ledger: Number(row.created_ledger),
      updated_ledger: Number(row.updated_ledger),
      member_count: Number(row.member_count ?? 0),
    };
  }

  async listPools(): Promise<PoolModel[]> {
    const res = await this.pool.query(
      `
      SELECT pool_id, token, balance, admins, threshold, created_ledger, updated_ledger
      FROM pools
      ORDER BY created_ledger DESC
      `
    );
    return res.rows.map((row) => ({
      pool_id: row.pool_id,
      token: row.token,
      balance: BigInt(row.balance),
      admins: row.admins ?? [],
      threshold: Number(row.threshold),
      created_ledger: Number(row.created_ledger),
      updated_ledger: Number(row.updated_ledger),
    }));
  }

  async searchPools(filters: {
    q: string;
    limit: number;
    offset: number;
  }): Promise<{ pools: PoolModel[]; total: number }> {
    const { q, limit, offset } = filters;
    const trimmed = q.trim();
    if (!trimmed) return { pools: [], total: 0 };

    const pattern = `%${escapeLikePattern(trimmed)}%`;

    const totalRes = await this.pool.query(
      `
      SELECT COUNT(*)::int AS total
      FROM pools
      WHERE pool_id ILIKE $1 ESCAPE '\\'
        OR token ILIKE $1 ESCAPE '\\'
      `,
      [pattern]
    );
    const total = totalRes.rows[0]?.total ?? 0;

    const res = await this.pool.query(
      `
      SELECT pool_id, token, balance, admins, threshold, created_ledger, updated_ledger,
        ${POOL_MEMBER_COUNT_SQL}
      FROM pools
      WHERE pool_id ILIKE $1 ESCAPE '\\'
        OR token ILIKE $1 ESCAPE '\\'
      ORDER BY
        (LOWER(pool_id) = LOWER($2)) DESC,
        balance DESC,
        created_ledger DESC
      OFFSET $3 LIMIT $4
      `,
      [pattern, trimmed, offset, limit]
    );

    const pools: PoolModel[] = res.rows.map((row) => ({
      pool_id: row.pool_id,
      token: row.token,
      balance: BigInt(row.balance),
      admins: row.admins ?? [],
      threshold: Number(row.threshold),
      created_ledger: Number(row.created_ledger),
      updated_ledger: Number(row.updated_ledger),
      member_count: Number(row.member_count ?? 0),
    }));

    return { pools, total };
  }

  async getPoolAnalytics(pool_id: string): Promise<import("./db").PoolAnalytics> {
    const eventsRes = await this.pool.query(
      `
      SELECT
        type,
        address,
        amount,
        ledger,
        created_at,
        COALESCE(SUM(CASE WHEN type = 'deposit' AND created_at >= NOW() - INTERVAL '7 days' THEN amount ELSE 0 END) OVER (), 0) AS volume_7d,
        COALESCE(SUM(CASE WHEN type = 'deposit' AND created_at >= NOW() - INTERVAL '30 days' THEN amount ELSE 0 END) OVER (), 0) AS volume_30d,
        COALESCE(SUM(CASE WHEN type = 'deposit' THEN amount ELSE 0 END) OVER (), 0) AS total_deposited,
        COALESCE(SUM(CASE WHEN type = 'withdraw' THEN amount ELSE 0 END) OVER (), 0) AS total_withdrawn
      FROM pool_events
      WHERE pool_id = $1
      ORDER BY ledger DESC
      LIMIT 50
      `,
      [pool_id]
    );

    const events = eventsRes.rows.map((row) => ({
      type: row.type as "deposit" | "withdraw",
      address: row.address,
      amount: String(row.amount),
      ledger: Number(row.ledger),
      timestamp: row.created_at?.toISOString?.() ?? "",
    }));

    const deposits = events.filter((e) => e.type === "deposit");
    const withdrawals = events.filter((e) => e.type === "withdraw");

    const totalDeposited = deposits.reduce((sum, e) => sum + BigInt(e.amount), BigInt(0));
    const totalWithdrawn = withdrawals.reduce((sum, e) => sum + BigInt(e.amount), BigInt(0));
    const volume7d =
      BigInt(eventsRes.rows[0]?.volume_7d ?? "0") ||
      deposits
        .filter((e) => new Date(e.timestamp).getTime() >= Date.now() - 7 * 24 * 60 * 60 * 1000)
        .reduce((sum, e) => sum + BigInt(e.amount), BigInt(0));
    const volume30d =
      BigInt(eventsRes.rows[0]?.volume_30d ?? "0") ||
      deposits
        .filter((e) => new Date(e.timestamp).getTime() >= Date.now() - 30 * 24 * 60 * 60 * 1000)
        .reduce((sum, e) => sum + BigInt(e.amount), BigInt(0));

    const uniqueContributors = new Set(events.map((e) => e.address));

    return {
      total_deposited: totalDeposited.toString(),
      total_withdrawn: totalWithdrawn.toString(),
      contributor_count: uniqueContributors.size,
      recent_events: events.slice(0, 20),
      volume_7d: volume7d.toString(),
      volume_30d: volume30d.toString(),
    };
  }

  async addPoolAdmin(pool_id: string, admin: string, ledger: number): Promise<void> {
    await this.pool.query(
      `
      UPDATE pools
      SET admins = (
        SELECT jsonb_agg(DISTINCT elem)
        FROM jsonb_array_elements_text(admins || to_jsonb(ARRAY[$1::text])) AS elem
      ),
      updated_ledger = $2
      WHERE pool_id = $3
      `,
      [admin, ledger, pool_id]
    );
  }

  async removePoolAdmin(pool_id: string, admin: string, ledger: number): Promise<void> {
    await this.pool.query(
      `
      UPDATE pools
      SET admins = (
        SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
        FROM jsonb_array_elements_text(admins) AS elem
        WHERE elem <> $1
      ),
      updated_ledger = $2
      WHERE pool_id = $3

      `,
      [admin, ledger, pool_id]
    );
  }

  // ────────────────────────────── Governance ──────────────────────────────────

  async upsertGovernanceProposal(
    proposal: Omit<GovernanceProposal, "votes_for" | "votes_against">
  ): Promise<void> {
    await this.pool.query(
      `
      INSERT INTO governance_proposals (proposal_id, proposer, parameter, new_value, status, created_ledger, updated_ledger)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (proposal_id) DO UPDATE SET
        proposer = EXCLUDED.proposer,
        parameter = EXCLUDED.parameter,
        new_value = EXCLUDED.new_value,
        status = EXCLUDED.status,
        updated_ledger = EXCLUDED.updated_ledger
      `,
      [
        proposal.proposal_id.toString(),
        proposal.proposer,
        proposal.parameter,
        proposal.new_value.toString(),
        proposal.status,
        proposal.created_ledger,
        proposal.updated_ledger,
      ]
    );
  }

  // ───────────────────────────────── Reports ───────────────────────────────────

  async insertReport(report: import("./db").Report): Promise<void> {
    await this.pool.query(
      `
      INSERT INTO reports (post_id, reporter_address, reason, status)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (post_id, reporter_address) WHERE status = 'pending' DO NOTHING
      `,
      [
        report.post_id.toString(),
        report.reporter_address,
        report.reason,
        report.status || "pending",
      ]
    );
  }

  async updateGovernanceProposalStatus(
    proposal_id: bigint,
    status: string,
    ledger: number
  ): Promise<void> {
    await this.pool.query(
      `
      UPDATE governance_proposals
      SET status = $1, updated_ledger = $2
      WHERE proposal_id = $3
      `,
      [status, ledger, proposal_id.toString()]
    );
  }

  async insertGovernanceVote(vote: GovernanceVote): Promise<boolean> {
    const res = await this.pool.query(
      `
      WITH inserted AS (
        INSERT INTO governance_votes (proposal_id, voter, support, ledger)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (proposal_id, voter) DO NOTHING
        RETURNING proposal_id, support
      )
      UPDATE governance_proposals gp
      SET
        votes_for = gp.votes_for + (
          SELECT COUNT(*)::int
          FROM inserted
          WHERE inserted.proposal_id = gp.proposal_id AND inserted.support = TRUE
        ),
        votes_against = gp.votes_against + (
          SELECT COUNT(*)::int
          FROM inserted
          WHERE inserted.proposal_id = gp.proposal_id AND inserted.support = FALSE
        ),
        updated_ledger = $5
      WHERE gp.proposal_id = $6
      RETURNING gp.proposal_id
      `,
      [
        vote.proposal_id.toString(),
        vote.voter,
        vote.support,
        vote.ledger,
        vote.ledger,
        vote.proposal_id.toString(),
      ]
    );

    return (res.rowCount ?? 0) > 0;
  }

  async listGovernanceProposals(filters: {
    limit: number;
    offset: number;
  }): Promise<{ proposals: GovernanceProposal[]; total: number }> {
    const { limit, offset } = filters;
    const totalRes = await this.pool.query(
      `SELECT COUNT(*)::int AS total FROM governance_proposals`
    );
    const total = totalRes.rows[0]?.total ?? 0;

    const res = await this.pool.query(
      `
      SELECT proposal_id, proposer, parameter, new_value, votes_for, votes_against, status, created_ledger, updated_ledger
      FROM governance_proposals
      ORDER BY proposal_id DESC
      OFFSET $1 LIMIT $2
      `,
      [offset, limit]
    );

    const proposals: GovernanceProposal[] = res.rows.map((row) => ({
      proposal_id: BigInt(row.proposal_id),
      proposer: row.proposer,
      parameter: row.parameter,
      new_value: BigInt(row.new_value),
      votes_for: BigInt(row.votes_for),
      votes_against: BigInt(row.votes_against),
      status: row.status,
      created_ledger: row.created_ledger,
      updated_ledger: row.updated_ledger,
    }));

    return { proposals, total };
  }

  async updateReportStatus(
    post_id: bigint,
    reporter_address: string,
    status: "dismissed" | "action_taken",
    moderator_address?: string,
    moderator_notes?: string
  ): Promise<void> {
    const query = `
      UPDATE reports
      SET status = $1,
          moderator_address = $2,
          moderator_notes = $3
      WHERE post_id = $4 AND reporter_address = $5 AND status = 'pending'
    `;

    await this.pool.query(query, [
      status,
      moderator_address || null,
      moderator_notes || null,
      post_id.toString(),
      reporter_address,
    ]);
  }

  async getPostReports(post_id: bigint): Promise<import("./db").Report[]> {
    const res = await this.pool.query(
      `
      SELECT
        id,
        post_id,
        reporter_address,
        reason,
        status,
        moderator_address,
        moderator_notes,
        created_at,
        updated_at
      FROM reports
      WHERE post_id = $1
      ORDER BY created_at DESC
      `,
      [post_id.toString()]
    );

    return res.rows.map((row) => ({
      id: row.id,
      post_id: BigInt(row.post_id),
      reporter_address: row.reporter_address,
      reason: row.reason,
      status: row.status,
      moderator_address: row.moderator_address,
      moderator_notes: row.moderator_notes,
      created_at: row.created_at,
      updated_at: row.updated_at,
    }));
  }

  // ───────────────────────────────── Blocks ───────────────────────────────────

  async insertBlock(block: { blocker: string; blocked: string }): Promise<void> {
    await this.pool.query(
      `
      INSERT INTO blocks (blocker, blocked)
      VALUES ($1, $2)
      ON CONFLICT (blocker, blocked) DO NOTHING
      `,
      [block.blocker, block.blocked]
    );
  }

  async deleteBlock(blocker: string, blocked: string): Promise<void> {
    await this.pool.query(
      `
      DELETE FROM blocks
      WHERE blocker = $1 AND blocked = $2
      `,
      [blocker, blocked]
    );
  }

  async getBlockedUsers(
    address: string,
    limit: number,
    offset: number
  ): Promise<{ blocked: string[]; total: number }> {
    const totalRes = await this.pool.query(
      `SELECT COUNT(*)::int AS total FROM blocks WHERE blocker = $1`,
      [address]
    );
    const total = totalRes.rows[0]?.total ?? 0;

    const res = await this.pool.query(
      `
      SELECT blocked
      FROM blocks
      WHERE blocker = $1
      ORDER BY blocked ASC
      OFFSET $2 LIMIT $3
      `,
      [address, offset, limit]
    );

    return { blocked: res.rows.map((r) => r.blocked as string), total };
  }

  // ───────────────────────────────── DM Keys ──────────────────────────────────

  async upsertDmKey(dmKey: { address: string; x25519_pubkey: string }): Promise<void> {
    await this.pool.query(
      `
      INSERT INTO dm_keys (address, x25519_pubkey, updated_at)
      VALUES ($1, $2, NOW())
      ON CONFLICT (address)
      DO UPDATE SET
        x25519_pubkey = EXCLUDED.x25519_pubkey,
        updated_at = EXCLUDED.updated_at
      `,
      [dmKey.address, dmKey.x25519_pubkey]
    );
  }

  async getDmKey(address: string): Promise<string | null> {
    const res = await this.pool.query(
      `
      SELECT x25519_pubkey
      FROM dm_keys
      WHERE address = $1
      `,
      [address]
    );
    return res.rows[0]?.x25519_pubkey ?? null;
  }

  // ─────────────────────────── Chain Events (raw_events) ──────────────────────

  /**
   * Cursor-based on-chain event list sorted by (ledger_sequence DESC, event_index DESC).
   *
   * The opaque cursor is `base64("ledgerSequence|eventIndex")`. Both fields
   * are numeric. The composite keyset avoids skipping or duplicating events
   * that share the same ledger when new events are ingested between pages.
   *
   * Optional filters:
   *  - `contract_id` — restricts results to a single contract.
   *  - `topic` — restricts results to events whose first topic matches the
   *    value (case-sensitive exact match against `topic[1]`).
   */
  async listEventsCursor(filters: {
    limit: number;
    cursor?: string;
    contract_id?: string;
    topic?: string;
    type?: string;
  }): Promise<{ events: import("./db").ChainEvent[]; nextCursor: string | null }> {
    const { limit, cursor, contract_id, topic, type } = filters;

    const params: unknown[] = [];
    const conditions: string[] = [];

    if (cursor !== undefined) {
      let decoded: string;
      try {
        decoded = Buffer.from(cursor, "base64").toString("utf-8");
      } catch {
        decoded = "";
      }
      const sep = decoded.lastIndexOf("|");
      if (sep > 0 && sep < decoded.length - 1) {
        const ledgerValue = decoded.slice(0, sep);
        const indexValue = decoded.slice(sep + 1);
        if (/^\d+$/.test(ledgerValue) && /^\d+$/.test(indexValue)) {
          params.push(ledgerValue, indexValue);
          // Composite keyset: strictly ordered even when ledger_sequence ties.
          conditions.push(
            `(ledger_sequence, event_index) < ($${params.length - 1}::bigint, $${params.length}::int)`
          );
        }
      }
    }

    if (contract_id !== undefined) {
      params.push(contract_id);
      conditions.push(`contract_id = $${params.length}`);
    }

    const topicFilter = topic ?? type;
    if (topicFilter !== undefined) {
      params.push(topicFilter);
      conditions.push(`topic[1] = $${params.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    params.push(limit + 1);
    const limitParam = `$${params.length}`;

    const res = await this.pool.query(
      `
      SELECT id, ledger_sequence, event_index, contract_id, topic, data, processed_at
      FROM raw_events
      ${whereClause}
      ORDER BY ledger_sequence DESC, event_index DESC
      LIMIT ${limitParam}
      `,
      params
    );

    const hasMore = res.rows.length > limit;
    const rows = hasMore ? res.rows.slice(0, limit) : res.rows;

    const events: import("./db").ChainEvent[] = rows.map((row) => ({
      id: BigInt(row.id),
      ledger_sequence: Number(row.ledger_sequence),
      event_index: Number(row.event_index),
      contract_id: row.contract_id,
      topic: row.topic ?? [],
      data: row.data ?? {},
      processed_at: row.processed_at ?? null,
    }));

    let nextCursor: string | null = null;
    if (hasMore && rows.length > 0) {
      const last = rows[rows.length - 1];
      nextCursor = Buffer.from(`${last.ledger_sequence}|${last.event_index}`, "utf-8").toString(
        "base64"
      );
    }

    return { events, nextCursor };
  }

  async search(filters: {
    q: string;
    type?: "posts" | "profiles" | "pools" | "all";
    limit: number;
    offset: number;
  }): Promise<{
    posts?: Post[];
    profiles?: Profile[];
    pools?: Pool[];
    total: number;
  }> {
    const { q, type = "all", limit, offset } = filters;
    if (!q || !q.trim()) {
      return { total: 0 };
    }

    const searchType = type;
    const result: any = { total: 0 };

    // Use websearch_to_tsquery style - try websearch_to_tsquery, fallback to to_tsquery
    let tsQuery: string | null = null;
    try {
      const tsRes = await this.pool.query("SELECT websearch_to_tsquery('english', $1) AS q", [q]);
      tsQuery = tsRes.rows[0]?.q?.toString() || null;
    } catch (e) {
      // fallback
      const sanitised = q
        .trim()
        .replace(/[^\w\s]/gu, " ")
        .trim();
      if (!sanitised) return { total: 0 };
      tsQuery = sanitised
        .split(/\s+/)
        .filter(Boolean)
        .map((t) => `${t}:*`)
        .join(" & ");
    }

    if (!tsQuery) return { total: 0 };

    if (searchType === "posts" || searchType === "all") {
      try {
        const totalRes = await this.pool.query(
          `
          SELECT COUNT(*)::int AS total
          FROM posts
          WHERE deleted_at IS NULL
            AND content_tsv @@ to_tsquery('english', $1)
          `,
          [tsQuery]
        );
        const total = totalRes.rows[0]?.total ?? 0;
        const res = await this.pool.query(
          `
          SELECT
            id,
            author,
            content,
            tags,
            deleted_at IS NOT NULL AS deleted,
            tip_total,
            like_count,
            extract(epoch from created_at)::bigint AS created_ledger,
            CASE WHEN deleted_at IS NULL THEN NULL ELSE extract(epoch from deleted_at)::bigint END AS deleted_ledger,
            ts_rank_cd(content_tsv, to_tsquery('english', $1)) AS rank
          FROM posts
          WHERE deleted_at IS NULL
            AND content_tsv @@ to_tsquery('english', $1)
          ORDER BY rank DESC, created_at DESC
          OFFSET $2 LIMIT $3
          `,
          [tsQuery, offset, limit]
        );
        const posts: Post[] = res.rows.map((row) => ({
          id: BigInt(row.id),
          author: row.author,
          content: row.content,
          tags: row.tags || [],
          deleted: row.deleted,
          tip_total: BigInt(row.tip_total),
          like_count: BigInt(row.like_count),
          created_ledger: Number(row.created_ledger),
          deleted_ledger: row.deleted_ledger === null ? null : Number(row.deleted_ledger),
        }));
        result.posts = posts;
        result.total += total;
      } catch (e) {
        // If content_tsv doesn't exist, try ILIKE fallback
        try {
          const likeQ = `%${q}%`;
          const totalRes = await this.pool.query(
            `SELECT COUNT(*)::int AS total FROM posts WHERE deleted_at IS NULL AND content ILIKE $1`,
            [likeQ]
          );
          const total = totalRes.rows[0]?.total ?? 0;
          const res = await this.pool.query(
            `SELECT id, author, content, tags, deleted_at IS NOT NULL AS deleted, tip_total, like_count,
                    extract(epoch from created_at)::bigint AS created_ledger,
                    CASE WHEN deleted_at IS NULL THEN NULL ELSE extract(epoch from deleted_at)::bigint END AS deleted_ledger
             FROM posts WHERE deleted_at IS NULL AND content ILIKE $1
             ORDER BY created_at DESC OFFSET $2 LIMIT $3`,
            [likeQ, offset, limit]
          );
          const posts: Post[] = res.rows.map((row) => ({
            id: BigInt(row.id),
            author: row.author,
            content: row.content,
            tags: row.tags || [],
            deleted: row.deleted,
            tip_total: BigInt(row.tip_total),
            like_count: BigInt(row.like_count),
            created_ledger: Number(row.created_ledger),
            deleted_ledger: row.deleted_ledger === null ? null : Number(row.deleted_ledger),
          }));
          result.posts = posts;
          result.total += total;
        } catch (e2) {
          // ignore
        }
      }
    }

    if (searchType === "profiles" || searchType === "all") {
      try {
        // Try with profile_tsv first
        const totalRes = await this.pool.query(
          `
          SELECT COUNT(*)::int AS total
          FROM profiles
          WHERE profile_tsv @@ to_tsquery('english', $1)
             OR username ILIKE '%' || $2 || '%'
             OR handle ILIKE '%' || $2 || '%'
          `,
          [tsQuery, q]
        );
        const total = totalRes.rows[0]?.total ?? 0;
        const res = await this.pool.query(
          `
          SELECT address, username, creator_token, updated_ledger,
                 COALESCE(ts_rank_cd(profile_tsv, to_tsquery('english', $1)), 0) +
                 CASE WHEN username ILIKE $2 OR handle ILIKE $2 THEN 10 ELSE 0 END +
                 CASE WHEN similarity(COALESCE(handle,''), $2) > 0.3 THEN similarity(COALESCE(handle,''), $2)*5 ELSE 0 END AS rank
          FROM profiles
          WHERE profile_tsv @@ to_tsquery('english', $1)
             OR username ILIKE '%' || $2 || '%'
             OR handle ILIKE '%' || $2 || '%'
          ORDER BY rank DESC, username ASC
          OFFSET $3 LIMIT $4
          `,
          [tsQuery, q, offset, limit]
        );
        const profiles: Profile[] = res.rows.map((row) => ({
          address: row.address,
          username: row.username || row.handle || "",
          creator_token: row.creator_token || "",
          updated_ledger: Number(row.updated_ledger || 0),
        }));
        result.profiles = profiles;
        if (searchType === "profiles") result.total = total;
        else if (searchType === "all") result.total += total;
      } catch (e) {
        try {
          const likeQ = `%${q}%`;
          const totalRes = await this.pool.query(
            `SELECT COUNT(*)::int AS total FROM profiles WHERE username ILIKE $1 OR COALESCE(handle,'') ILIKE $1 OR COALESCE(bio,'') ILIKE $1`,
            [likeQ]
          );
          const total = totalRes.rows[0]?.total ?? 0;
          const res = await this.pool.query(
            `SELECT address, username, creator_token, updated_ledger FROM profiles WHERE username ILIKE $1 OR COALESCE(handle,'') ILIKE $1 OR COALESCE(bio,'') ILIKE $1 ORDER BY username ASC OFFSET $2 LIMIT $3`,
            [likeQ, offset, limit]
          );
          const profiles: Profile[] = res.rows.map((row) => ({
            address: row.address,
            username: row.username || "",
            creator_token: row.creator_token || "",
            updated_ledger: Number(row.updated_ledger || 0),
          }));
          result.profiles = profiles;
          if (searchType === "profiles") result.total = total;
          else if (searchType === "all") result.total += total;
        } catch (e2) {}
      }
    }

    if (searchType === "pools" || searchType === "all") {
      try {
        const likeQ = `%${q}%`;
        const totalRes = await this.pool.query(
          `SELECT COUNT(*)::int AS total FROM pools WHERE pool_id ILIKE $1 OR token ILIKE $1`,
          [likeQ]
        );
        const total = totalRes.rows[0]?.total ?? 0;
        const res = await this.pool.query(
          `SELECT pool_id, token, balance, admins, threshold, created_ledger, updated_ledger FROM pools WHERE pool_id ILIKE $1 OR token ILIKE $1 ORDER BY created_ledger DESC OFFSET $2 LIMIT $3`,
          [likeQ, offset, limit]
        );
        const pools: Pool[] = res.rows.map((row) => ({
          pool_id: row.pool_id,
          token: row.token,
          balance: BigInt(row.balance),
          admins: row.admins || [],
          threshold: row.threshold,
          created_ledger: row.created_ledger,
          updated_ledger: row.updated_ledger,
        }));
        result.pools = pools;
        if (searchType === "pools") result.total = total;
        else if (searchType === "all") result.total += total;
      } catch (e) {}
    }

    return result;
  }
}
