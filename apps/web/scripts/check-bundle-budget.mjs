#!/usr/bin/env node
/**
 * scripts/check-bundle-budget.mjs
 *
 * Reads the Next.js build output and computes the first-load JS size for every
 * route.  Compares each route against the per-route budget defined in
 * ../bundle-budgets.mjs and exits with code 1 if any budget is exceeded, so CI
 * fails fast with a clear message.
 *
 * Usage (called by `pnpm check:bundle` in apps/web):
 *   node scripts/check-bundle-budget.mjs [--build-dir <path>]
 *
 * The --build-dir flag defaults to .next relative to the apps/web root.
 *
 * Override the budget config at any time by editing apps/web/bundle-budgets.mjs.
 * To suppress the size table on green runs set ALWAYS_PRINT_TABLE=false there.
 */

import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(__dirname, "..");

// ── CLI flags ────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
let buildDir = resolve(webRoot, ".next");
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--build-dir" && args[i + 1]) {
    buildDir = resolve(args[i + 1]);
    i++;
  }
}

// ── Load budgets ─────────────────────────────────────────────────────────────

const { ROUTE_BUDGETS, ALWAYS_PRINT_TABLE } = await import(
  resolve(webRoot, "bundle-budgets.mjs")
);

// ── Helpers ──────────────────────────────────────────────────────────────────

function readJson(path) {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function fmt(bytes) {
  return `${(bytes / 1024).toFixed(1)} kB`;
}

/**
 * Returns the budget for a route: exact match wins, then glob prefix match,
 * then "*" catch-all.
 */
function budgetFor(route) {
  if (route in ROUTE_BUDGETS) return ROUTE_BUDGETS[route];
  // Longest prefix wins (e.g. "/profile" matches "/profile/[address]")
  let best = null;
  let bestLen = 0;
  for (const [pattern, budget] of Object.entries(ROUTE_BUDGETS)) {
    if (pattern === "*") continue;
    if (route.startsWith(pattern) && pattern.length > bestLen) {
      best = budget;
      bestLen = pattern.length;
    }
  }
  if (best !== null) return best;
  return ROUTE_BUDGETS["*"] ?? null;
}

// ── Read Next.js build manifest ──────────────────────────────────────────────

const manifestPath = resolve(buildDir, "build-manifest.json");
const manifest = readJson(manifestPath);

if (!manifest) {
  console.error(
    `\n❌  bundle-budget: could not read ${manifestPath}\n` +
      `    Run \`pnpm build\` first, then re-run this check.\n`
  );
  process.exit(1);
}

// ── Read page stats for chunk sizes ─────────────────────────────────────────
// Next 15 writes per-build stats into .next/server/pages-manifest.json and
// also includes chunk hashes in build-manifest.json.  For first-load JS we
// need the actual gzipped + parsed sizes; those live in
// .next/build-stats.json (created since Next 13.4 when turboPack/SWC build
// is used) or we fall back to reading chunk file sizes from disk.

const statsPath = resolve(buildDir, "build-stats.json");
const buildStats = readJson(statsPath);

// .next/static/chunks directory contains the JS chunks.
// build-manifest.json maps each page to its chunk files:
//   { pages: { "/": ["static/chunks/…", …], … } }
// We sum the file sizes for each page's chunks.

function chunkSize(chunkPath) {
  // chunkPath is relative to .next, e.g. "static/chunks/foo.js"
  const full = resolve(buildDir, chunkPath);
  if (!existsSync(full)) return 0;
  try {
    return readFileSync(full).length;
  } catch {
    return 0;
  }
}

// If build-stats.json has firstLoadJs per route, prefer that.
function firstLoadFromStats(route) {
  if (!buildStats) return null;
  // Next writes: { pageStats: { "/": { firstLoadJS: 123456 }, … } }
  const stats = buildStats.pageStats ?? buildStats.pages ?? {};
  return stats[route]?.firstLoadJS ?? null;
}

// ── Compute first-load JS per route ─────────────────────────────────────────

const { pages = {}, devFiles = [], ampFirstPageScript = [] } = manifest;

// Shared chunks that every page loads (from __APP, _app, etc.)
const sharedChunks = new Set([
  ...(pages["/_app"] ?? []),
  ...(pages["/_document"] ?? []),
  ...devFiles,
  ...ampFirstPageScript,
]);

const sharedSize = [...sharedChunks].reduce((sum, c) => sum + chunkSize(c), 0);

// App Router routes appear in .next/app-build-manifest.json
const appManifestPath = resolve(buildDir, "app-build-manifest.json");
const appManifest = readJson(appManifestPath);
const appPages = appManifest?.pages ?? {};

// Merge pages router + app router routes
const allRoutes = {
  ...Object.fromEntries(Object.entries(pages).filter(([r]) => !r.startsWith("/_"))),
  ...appPages,
};

const results = [];

for (const [route, chunks] of Object.entries(allRoutes)) {
  // Prefer pre-computed stats when available
  const fromStats = firstLoadFromStats(route);
  let size;
  if (fromStats !== null) {
    size = fromStats;
  } else {
    const pageChunks = new Set(chunks);
    sharedChunks.forEach((c) => pageChunks.add(c));
    size = [...pageChunks].reduce((sum, c) => sum + chunkSize(c), 0);
  }
  results.push({ route, size });
}

results.sort((a, b) => b.size - a.size);

// ── Compare against budgets ──────────────────────────────────────────────────

let breaches = 0;
const rows = [];

for (const { route, size } of results) {
  const budget = budgetFor(route);
  if (budget === null) {
    rows.push({ route, size, budget: "—", status: "skip" });
    continue;
  }
  const over = size > budget;
  if (over) breaches++;
  rows.push({ route, size, budget, status: over ? "FAIL" : "pass" });
}

// ── Print table ──────────────────────────────────────────────────────────────

const shouldPrint = ALWAYS_PRINT_TABLE || breaches > 0;

if (shouldPrint) {
  const col = (s, n) => String(s).padEnd(n);
  const rcol = (s, n) => String(s).padStart(n);
  const W = [42, 12, 12, 6];
  const header = [col("Route", W[0]), rcol("Size", W[1]), rcol("Budget", W[2]), col("", W[3])].join(
    "  "
  );
  const sep = "-".repeat(header.length);

  console.log(`\n📦  First-load JS per route\n${sep}`);
  console.log(header);
  console.log(sep);

  for (const { route, size, budget, status } of rows) {
    const sizeStr = rcol(fmt(size), W[1]);
    const budgetStr = rcol(budget === "—" ? "—" : fmt(budget), W[2]);
    const icon =
      status === "FAIL" ? "❌ OVER" : status === "skip" ? "   —  " : "✅    ";
    console.log([col(route, W[0]), sizeStr, budgetStr, icon].join("  "));
  }
  console.log(sep);
}

// ── Exit ─────────────────────────────────────────────────────────────────────

if (breaches > 0) {
  console.error(
    `\n❌  ${breaches} route${breaches > 1 ? "s" : ""} exceed${breaches === 1 ? "s" : ""} ` +
      `the first-load JS budget.\n` +
      `   Adjust the budgets in apps/web/bundle-budgets.mjs or reduce the bundle size.\n` +
      `   To investigate, run:  ANALYZE=true pnpm --filter apps-web build\n`
  );
  process.exit(1);
} else {
  if (shouldPrint) {
    console.log(`\n✅  All routes within budget.\n`);
  }
  process.exit(0);
}
