/**
 * Real PostgreSQL test database fixture for analytics-oracle aggregation tests (#2090).
 *
 * Strategy:
 *   1. If `TEST_DATABASE_URL` is set (e.g. from the GitHub Actions PostgreSQL
 *      service container in `.github/workflows/ci.yml`), connect to that
 *      instance and isolate the test suite inside a dedicated temporary schema.
 *   2. Otherwise, spin up a throwaway ephemeral PostgreSQL instance in
 *      `os.tmpdir()` using the locally installed `initdb` + `pg_ctl` binaries
 *      bound to a free loopback port.
 *
 * In both cases, the real indexer SQL migrations (profiles, posts, follows,
 * tips, likes) are executed so every aggregation query in the oracle runs
 * against genuine PostgreSQL SQL semantics — never mocked SQL results.
 */

import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import type { Pool as PgPool } from "pg";

const { Pool } = pg;

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = resolve(__dirname, "../../../../indexer/migrations");

const CORE_MIGRATIONS = [
  "001_profiles.sql",
  "002_posts.sql",
  "003_follows.sql",
  "004_tips_likes.sql",
];

export interface TestDbFixture {
  pool: PgPool;
  /** Truncate all domain tables between test cases. */
  reset(): Promise<void>;
  /** Close pool and tear down schema / ephemeral Postgres instance. */
  close(): Promise<void>;
}

function findPostgresBinDir(): string | null {
  try {
    execFileSync("which", ["initdb"], { stdio: "ignore" });
    execFileSync("which", ["pg_ctl"], { stdio: "ignore" });
    return "";
  } catch {
    // Check standard Debian/Ubuntu PostgreSQL locations (e.g. GitHub runners)
    const pgRoot = "/usr/lib/postgresql";
    if (existsSync(pgRoot)) {
      const versions = readdirSync(pgRoot).sort().reverse();
      for (const ver of versions) {
        const binDir = join(pgRoot, ver, "bin");
        if (existsSync(join(binDir, "initdb")) && existsSync(join(binDir, "pg_ctl"))) {
          return binDir;
        }
      }
    }
    return null;
  }
}

function getFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close();
        reject(new Error("Could not acquire ephemeral port"));
        return;
      }
      const { port } = addr;
      server.close(() => resolvePort(port));
    });
  });
}

async function applyMigrations(pool: PgPool): Promise<void> {
  for (const filename of CORE_MIGRATIONS) {
    const fullPath = join(MIGRATIONS_DIR, filename);
    const sql = readFileSync(fullPath, "utf8");
    await pool.query(sql);
  }
}

/**
 * Stand up an isolated real PostgreSQL database loaded with the Linkora
 * indexer schema (`profiles`, `posts`, `follows`, `tips`, `likes`).
 */
export async function createTestDatabase(): Promise<TestDbFixture> {
  const externalUrl = process.env["TEST_DATABASE_URL"];

  if (externalUrl) {
    const schemaName = `oracle_test_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const adminPool = new Pool({ connectionString: externalUrl });
    await adminPool.query(`CREATE SCHEMA "${schemaName}"`);

    const pool = new Pool({
      connectionString: externalUrl,
      options: `-c search_path=${schemaName},public -c TimeZone=UTC`,
    });

    await applyMigrations(pool);

    return {
      pool,
      async reset() {
        await pool.query("TRUNCATE TABLE likes, tips, follows, posts, profiles RESTART IDENTITY CASCADE");
      },
      async close() {
        await pool.end();
        await adminPool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
        await adminPool.end();
      },
    };
  }

  // Fallback: ephemeral local PostgreSQL instance
  const binDir = findPostgresBinDir();
  if (binDir === null) {
    throw new Error(
      "Neither TEST_DATABASE_URL nor local PostgreSQL binaries (initdb/pg_ctl) are available. " +
        "Set TEST_DATABASE_URL to a running PostgreSQL database."
    );
  }

  const initdbBin = binDir ? join(binDir, "initdb") : "initdb";
  const pgCtlBin = binDir ? join(binDir, "pg_ctl") : "pg_ctl";

  const dataDir = mkdtempSync(join(tmpdir(), "oracle-pg-data-"));
  const socketDir = mkdtempSync(join(tmpdir(), "oracle-pg-sock-"));
  const logFile = join(dataDir, "postgres.log");
  const port = await getFreePort();

  try {
    execFileSync(
      initdbBin,
      ["-D", dataDir, "--auth=trust", "--username=postgres", "--encoding=UTF8", "--no-locale"],
      { stdio: "pipe" }
    );

    execFileSync(
      pgCtlBin,
      [
        "-D",
        dataDir,
        "-l",
        logFile,
        "-o",
        `-h 127.0.0.1 -p ${port} -k ${socketDir} -c fsync=off -c synchronous_commit=off`,
        "-w",
        "start",
      ],
      { stdio: "pipe" }
    );
  } catch (err) {
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(socketDir, { recursive: true, force: true });
    throw err;
  }

  const pool = new Pool({
    host: "127.0.0.1",
    port,
    user: "postgres",
    database: "postgres",
    options: "-c TimeZone=UTC",
  });

  try {
    await applyMigrations(pool);
  } catch (err) {
    await pool.end();
    try {
      execFileSync(pgCtlBin, ["-D", dataDir, "-m", "immediate", "stop"], { stdio: "pipe" });
    } catch {
      // ignore cleanup error
    }
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(socketDir, { recursive: true, force: true });
    throw err;
  }

  return {
    pool,
    async reset() {
      await pool.query("TRUNCATE TABLE likes, tips, follows, posts, profiles RESTART IDENTITY CASCADE");
    },
    async close() {
      await pool.end();
      try {
        execFileSync(pgCtlBin, ["-D", dataDir, "-m", "fast", "stop"], { stdio: "pipe" });
      } catch {
        // ignore stop failure
      }
      rmSync(dataDir, { recursive: true, force: true });
      rmSync(socketDir, { recursive: true, force: true });
    },
  };
}
