/**
 * Unit tests for analytics-oracle SQL aggregation queries (#2090).
 *
 * Runs every aggregation query against a real PostgreSQL database fixture
 * loaded with the Linkora indexer schema (`profiles`, `posts`, `follows`,
 * `tips`, `likes`) and representative event sets.
 *
 * Covers:
 *  - Exact tip totals, unique tipper counts, post counts, and follower deltas
 *    in `fetchCreatorStats`
 *  - Exact reaction totals, unique reactors, and reacted posts in
 *    `fetchCreatorReactions`
 *  - Exact window boundary behavior (inclusive start/end, exclusive outside,
 *    half-open `[start, end)` daily windows, empty windows, consecutive
 *    partitioned windows with zero double-counting or gaps)
 *  - Creator earnings dashboard queries (`queryTipsSince`, `queryTopTippers`,
 *    `queryEarningsByDay`) and weekly leaderboard (`queryWeeklyLeaderboard`)
 *  - Soft-deleted post handling
 */

import {
  fetchCreatorReactions,
  fetchCreatorStats,
  fetchDailyCreatorTips,
} from "../db.js";
import {
  queryEarningsByDay,
  queryTipsSince,
  queryTopTippers,
} from "../routes/earnings.js";
import { queryWeeklyLeaderboard } from "../routes/leaderboard.js";
import { createTestDatabase, type TestDbFixture } from "./helpers/test-db.js";

// Valid 56-char Stellar G-addresses for representative creators & participants
const ALICE = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN";
const BOB = "GBZAZSCCXRMPB4XZLT5K6VYA2PFUIAMH3HLJTXUHPOIFAXDEQECAVXZF";
const CHARLIE = "GC5SIC4E3V56VOHJ3LEIL5SJNVSYPBLOFV4AF76F4W5S7X45P7T24M2M";
const TIPPER_1 = "GDQOE23CFSUMSVQK4Y5JHPPYK73VYCNHZHA7ENKCV37P6SUEO6XQBKPP";
const TIPPER_2 = "GD5DJQDDBKGAYNEAXU562HYGOOSYAEOO6AS53PZXBOZGCP5M2OPGMZV3";
const TIPPER_3 = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";

describe("analytics-oracle SQL aggregation queries (#2090)", () => {
  let fixture: TestDbFixture;

  beforeAll(async () => {
    fixture = await createTestDatabase();
  }, 30_000);

  afterAll(async () => {
    if (fixture) {
      await fixture.close();
    }
  }, 15_000);

  beforeEach(async () => {
    await fixture.reset();
  });

  // ── Ledger-window creator stats (posts, tips, follows) ────────────────────

  describe("fetchCreatorStats — tips, posts, follows & ledger window boundaries", () => {
    it("asserts exact aggregate totals for tips, posts, unique tippers, and follows", async () => {
      const { pool } = fixture;

      // Window under test: [1000, 2000] inclusive.
      // Posts use to_timestamp(ledger) per indexer convention.
      await pool.query(
        `INSERT INTO posts (id, author, content, created_at) VALUES
          (1, $1, 'alice before window',    to_timestamp(999)),
          (2, $1, 'alice at window start',  to_timestamp(1000)),
          (3, $1, 'alice inside window',    to_timestamp(1500)),
          (4, $1, 'alice at window end',    to_timestamp(2000)),
          (5, $1, 'alice after window',     to_timestamp(2001)),
          (6, $2, 'bob inside window',      to_timestamp(1250)),
          (7, $3, 'charlie no tips post',   to_timestamp(1800))`,
        [ALICE, BOB, CHARLIE]
      );

      // Tips:
      // - Post 1 (outside window): 9999 -> MUST NOT count in [1000, 2000]
      // - Post 2 (at start): TIPPER_1 sends 1000 and 2500 (same tipper twice!)
      // - Post 3 (inside): TIPPER_2 sends 4000, TIPPER_1 sends 500
      // - Post 4 (at end): no tips
      // - Post 5 (after end): 7777 -> MUST NOT count
      // - Post 6 (Bob): TIPPER_3 sends 12345
      // - Post 7 (Charlie): no tips -> totalTips = 0, uniqueTippers = 0
      await pool.query(
        `INSERT INTO tips (post_id, tipper, amount, fee, created_at, tx_hash) VALUES
          (1, $1, 9999,  10, to_timestamp(999),  'tx-before'),
          (2, $1, 1000,  10, to_timestamp(1001), 'tx-a1'),
          (2, $1, 2500,  25, to_timestamp(1002), 'tx-a2'),
          (3, $2, 4000,  40, to_timestamp(1505), 'tx-a3'),
          (3, $1, 500,   5,  to_timestamp(1510), 'tx-a4'),
          (5, $2, 7777,  77, to_timestamp(2001), 'tx-after'),
          (6, $3, 12345, 12, to_timestamp(1260), 'tx-b1')`,
        [TIPPER_1, TIPPER_2, TIPPER_3]
      );

      // Follows: created_at is INTEGER ledger sequence
      // Alice: 999 (out), 1000 (in), 1500 (in), 2000 (in), 2001 (out) => 3
      // Bob: 1000 (in) => 1
      // Charlie: none => 0
      await pool.query(
        `INSERT INTO follows (follower, followee, created_at) VALUES
          ('f-out-low',  $1, 999),
          ('f-start',    $1, 1000),
          ('f-mid',      $1, 1500),
          ('f-end',      $1, 2000),
          ('f-out-high', $1, 2001),
          ('f-bob-1',    $2, 1000)`,
        [ALICE, BOB]
      );

      const stats = await fetchCreatorStats(pool, 1000n, 2000n);
      const byCreator = new Map(stats.map((s) => [s.creatorAddress, s]));

      expect(stats).toHaveLength(3);

      // Alice: 3 posts in window (ids 2, 3, 4), totalTips = 1000 + 2500 + 4000 + 500 = 8000,
      // 2 distinct tippers (TIPPER_1, TIPPER_2), 3 follows in [1000, 2000].
      expect(byCreator.get(ALICE)).toEqual({
        creatorAddress: ALICE,
        totalTips: 8000n,
        postCount: 3n,
        followerDelta: 3n,
        uniqueTippers: 2,
      });

      // Bob: 1 post, 12345 tips, 1 unique tipper, 1 follow
      expect(byCreator.get(BOB)).toEqual({
        creatorAddress: BOB,
        totalTips: 12345n,
        postCount: 1n,
        followerDelta: 1n,
        uniqueTippers: 1,
      });

      // Charlie: 1 post, 0 tips, 0 unique tippers, 0 follows
      expect(byCreator.get(CHARLIE)).toEqual({
        creatorAddress: CHARLIE,
        totalTips: 0n,
        postCount: 1n,
        followerDelta: 0n,
        uniqueTippers: 0,
      });
    });

    it("partitions consecutive non-overlapping ledger windows cleanly without double-counting or gaps", async () => {
      const { pool } = fixture;

      await pool.query(
        `INSERT INTO posts (id, author, content, created_at) VALUES
          (10, $1, 'p1', to_timestamp(1000)),
          (11, $1, 'p2', to_timestamp(1500)),
          (12, $1, 'p3', to_timestamp(1501)),
          (13, $1, 'p4', to_timestamp(2000))`,
        [ALICE]
      );

      await pool.query(
        `INSERT INTO tips (post_id, tipper, amount, fee, created_at, tx_hash) VALUES
          (10, $1, 100, 1, to_timestamp(1000), 'tx-w1'),
          (11, $1, 200, 2, to_timestamp(1500), 'tx-w2'),
          (12, $2, 300, 3, to_timestamp(1501), 'tx-w3'),
          (13, $2, 400, 4, to_timestamp(2000), 'tx-w4')`,
        [TIPPER_1, TIPPER_2]
      );

      await pool.query(
        `INSERT INTO follows (follower, followee, created_at) VALUES
          ('f1', $1, 1000),
          ('f2', $1, 1500),
          ('f3', $1, 1501),
          ('f4', $1, 2000)`,
        [ALICE]
      );

      const [w1] = await fetchCreatorStats(pool, 1000n, 1500n);
      const [w2] = await fetchCreatorStats(pool, 1501n, 2000n);
      const [full] = await fetchCreatorStats(pool, 1000n, 2000n);

      expect(w1).toMatchObject({ totalTips: 300n, postCount: 2n, followerDelta: 2n });
      expect(w2).toMatchObject({ totalTips: 700n, postCount: 2n, followerDelta: 2n });
      expect(w1!.totalTips + w2!.totalTips).toBe(full!.totalTips);
      expect(w1!.postCount + w2!.postCount).toBe(full!.postCount);
      expect(w1!.followerDelta + w2!.followerDelta).toBe(full!.followerDelta);

      // Empty window returns []
      expect(await fetchCreatorStats(pool, 5000n, 6000n)).toEqual([]);
    });
  });

  // ── Reactions (`likes`) aggregation & boundaries ──────────────────────────

  describe("fetchCreatorReactions — reactions, unique reactors & window boundaries", () => {
    it("asserts exact reaction counts, unique reactors, and excludes soft-deleted posts and out-of-window reactions", async () => {
      const { pool } = fixture;

      await pool.query(
        `INSERT INTO posts (id, author, content, created_at, deleted_at) VALUES
          (1, $1, 'alice post 1',       to_timestamp(500),  NULL),
          (2, $1, 'alice post 2',       to_timestamp(600),  NULL),
          (3, $1, 'alice deleted post', to_timestamp(700),  to_timestamp(900)),
          (4, $2, 'bob post 1',         to_timestamp(800),  NULL)`,
        [ALICE, BOB]
      );

      // Reactions for Alice:
      // - Post 1: TIPPER_1 at 999 (before window -> excluded), TIPPER_2 at 1000 (start -> included),
      //           TIPPER_3 at 2000 (end -> included)
      // - Post 2: TIPPER_2 at 1500 (same reactor on a second post -> counts as reaction, NOT new unique reactor!),
      //           TIPPER_1 at 2001 (after window -> excluded)
      // - Post 3 (deleted): TIPPER_1 at 1200 -> MUST BE EXCLUDED
      // Reactions for Bob:
      // - Post 4: TIPPER_1 at 1100 -> 1 reaction, 1 unique reactor, 1 reacted post
      await pool.query(
        `INSERT INTO likes (post_id, user_address, created_at, tx_hash) VALUES
          (1, $1, to_timestamp(999),  'lk-before'),
          (1, $2, to_timestamp(1000), 'lk-a-start'),
          (1, $3, to_timestamp(2000), 'lk-a-end'),
          (2, $2, to_timestamp(1500), 'lk-a-repeat-user'),
          (2, $1, to_timestamp(2001), 'lk-after'),
          (3, $1, to_timestamp(1200), 'lk-deleted-post'),
          (4, $1, to_timestamp(1100), 'lk-bob-1')`,
        [TIPPER_1, TIPPER_2, TIPPER_3]
      );

      const reactions = await fetchCreatorReactions(pool, 1000n, 2000n);
      expect(reactions).toEqual([
        {
          creatorAddress: ALICE,
          reactionCount: 3n,
          uniqueReactors: 2, // TIPPER_2 and TIPPER_3
          reactedPosts: 2n, // post 1 and post 2
        },
        {
          creatorAddress: BOB,
          reactionCount: 1n,
          uniqueReactors: 1,
          reactedPosts: 1n,
        },
      ]);

      // Non-overlapping consecutive windows partition reactions cleanly
      const part1 = await fetchCreatorReactions(pool, 1000n, 1500n);
      const part2 = await fetchCreatorReactions(pool, 1501n, 2000n);
      const aliceP1 = part1.find((r) => r.creatorAddress === ALICE)?.reactionCount ?? 0n;
      const aliceP2 = part2.find((r) => r.creatorAddress === ALICE)?.reactionCount ?? 0n;
      expect(aliceP1).toBe(2n);
      expect(aliceP2).toBe(1n);
      expect(aliceP1 + aliceP2).toBe(3n);
    });
  });

  // ── Half-open daily tip windows (`fetchDailyCreatorTips`) ─────────────────

  describe("fetchDailyCreatorTips — half-open [start, end) time windows", () => {
    it("includes start boundary, excludes end boundary, and excludes soft-deleted posts", async () => {
      const { pool } = fixture;

      const day1Start = new Date("2026-12-10T00:00:00.000Z");
      const day2Start = new Date("2026-12-11T00:00:00.000Z");
      const day3Start = new Date("2026-12-12T00:00:00.000Z");

      await pool.query(
        `INSERT INTO posts (id, author, content, created_at, deleted_at) VALUES
          (1, $1, 'alice active',  '2026-12-09T12:00:00Z', NULL),
          (2, $1, 'alice deleted', '2026-12-09T12:00:00Z', '2026-12-09T18:00:00Z'),
          (3, $2, 'bob active',    '2026-12-09T12:00:00Z', NULL)`,
        [ALICE, BOB]
      );

      await pool.query(
        `INSERT INTO tips (post_id, tipper, amount, fee, created_at, tx_hash) VALUES
          (1, $1, 100,  1, '2026-12-09T23:59:59.999Z', 't-before'),
          (1, $1, 500,  5, '2026-12-10T00:00:00.000Z', 't-d1-start'),
          (1, $2, 700,  7, '2026-12-10T23:59:59.999Z', 't-d1-end-minus-1ms'),
          (1, $1, 900,  9, '2026-12-11T00:00:00.000Z', 't-d2-start'),
          (2, $1, 9999, 9, '2026-12-10T12:00:00.000Z', 't-deleted-post'),
          (3, $2, 300,  3, '2026-12-10T06:00:00.000Z', 't-bob-d1')`,
        [TIPPER_1, TIPPER_2]
      );

      const day1 = await fetchDailyCreatorTips(pool, day1Start, day2Start);
      const day2 = await fetchDailyCreatorTips(pool, day2Start, day3Start);

      expect(day1).toEqual([
        { creatorAddress: ALICE, tipsReceived: 1200n, tipCount: 2 },
        { creatorAddress: BOB, tipsReceived: 300n, tipCount: 1 },
      ]);

      expect(day2).toEqual([
        { creatorAddress: ALICE, tipsReceived: 900n, tipCount: 1 },
        { creatorAddress: BOB, tipsReceived: 0n, tipCount: 0 },
      ]);

      // Sum across adjacent half-open windows equals full two-day window with zero boundary overlap
      const twoDay = await fetchDailyCreatorTips(pool, day1Start, day3Start);
      const aliceTwoDay = twoDay.find((r) => r.creatorAddress === ALICE)!;
      expect(aliceTwoDay.tipsReceived).toBe(2100n);
      expect(aliceTwoDay.tipCount).toBe(3);
    });
  });

  // ── Earnings dashboard & weekly leaderboard queries ───────────────────────

  describe("earnings and weekly leaderboard SQL queries", () => {
    it("computes exact 7d/30d/all-time tips, top tippers, daily buckets, and weekly leaderboard", async () => {
      const { pool } = fixture;

      // Reference time: Wednesday 2026-12-16T12:00:00Z
      // ISO week start (Monday): 2026-12-14T00:00:00Z
      const refNow = new Date("2026-12-16T12:00:00.000Z");

      await pool.query(
        `INSERT INTO profiles (address, username) VALUES
          ($1, 'tipper_one'),
          ($2, 'tipper_two')`,
        [TIPPER_1, TIPPER_2]
      );

      await pool.query(
        `INSERT INTO posts (id, author, content, created_at, deleted_at) VALUES
          (1, $1, 'active post',  '2026-10-01T00:00:00Z', NULL),
          (2, $1, 'deleted post', '2026-10-01T00:00:00Z', '2026-11-01T00:00:00Z')`,
        [ALICE]
      );

      await pool.query(
        `INSERT INTO tips (post_id, tipper, amount, fee, created_at, tx_hash) VALUES
          (1, $1, 1000, 10, '2026-10-15T10:00:00Z', 'e-alltime'),
          (1, $1, 2000, 20, '2026-11-25T10:00:00Z', 'e-30d'),
          (1, $2, 3000, 30, '2026-12-13T23:59:59Z', 'e-7d-lastweek'),
          (1, $2, 1500, 15, '2026-12-14T00:00:00Z', 'e-thisweek-1'),
          (1, $1, 1500, 15, '2026-12-15T08:00:00Z', 'e-thisweek-2'),
          (1, $1, 500,  5,  '2026-12-15T18:00:00Z', 'e-thisweek-3'),
          (1, $3, 400,  4,  '2026-12-16T01:00:00Z', 'e-thisweek-4'),
          (2, $3, 9999, 99, '2026-12-15T12:00:00Z', 'e-deleted')`,
        [TIPPER_1, TIPPER_2, TIPPER_3]
      );

      // Earnings tips by period
      const tips7d = await queryTipsSince(pool, ALICE, new Date("2026-12-09T00:00:00Z"));
      const tips30d = await queryTipsSince(pool, ALICE, new Date("2026-11-16T00:00:00Z"));
      const tipsAll = await queryTipsSince(pool, ALICE, new Date(0));

      expect(tips7d).toBe("6900"); // 3000 + 1500 + 1500 + 500 + 400 (deleted post excluded)
      expect(tips30d).toBe("8900"); // 2000 + 6900
      expect(tipsAll).toBe("9900"); // 1000 + 8900

      // Top tippers ordered descending by totalAmount (deleted post excluded)
      const topTippers = await queryTopTippers(pool, ALICE);
      expect(topTippers).toEqual([
        { address: TIPPER_1, totalAmount: "5000", tipCount: 4 },
        { address: TIPPER_2, totalAmount: "4500", tipCount: 2 },
        { address: TIPPER_3, totalAmount: "400", tipCount: 1 },
      ]);

      // Daily tip buckets over last 30 days (grouped by UTC day ascending)
      const byDay = await queryEarningsByDay(pool, ALICE, refNow);
      expect(byDay).toEqual([
        { date: "2026-11-25", amount: "2000" },
        { date: "2026-12-13", amount: "3000" },
        { date: "2026-12-14", amount: "1500" },
        { date: "2026-12-15", amount: "2000" },
        { date: "2026-12-16", amount: "400" },
      ]);

      // Weekly leaderboard since Monday 2026-12-14T00:00:00Z:
      // - TIPPER_3: 400 + 9999 = 10399 (2 tips; leaderboard queries tips directly), handle=null
      // - TIPPER_1: 1500 + 500 = 2000 (2 tips), handle='tipper_one'
      // - TIPPER_2: 1500 (1 tip; 2026-12-13T23:59:59Z excluded as prior week!), handle='tipper_two'
      const leaderboard = await queryWeeklyLeaderboard(pool, refNow);
      expect(leaderboard).toEqual([
        { address: TIPPER_3, handle: null, total_xlm: "10399", tip_count: 2 },
        { address: TIPPER_1, handle: "tipper_one", total_xlm: "2000", tip_count: 2 },
        { address: TIPPER_2, handle: "tipper_two", total_xlm: "1500", tip_count: 1 },
      ]);
    });
  });
});
