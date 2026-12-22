/**
 * Per-route first-load JS budgets for the Linkora web app (#2063).
 *
 * Edit this file to adjust or add budgets.  The check script
 * (scripts/check-bundle-budget.mjs) reads these values and fails CI
 * when any route exceeds its budget.
 *
 * Values are in bytes.  Use `null` to skip enforcement for a route.
 * The special key "*" sets the ceiling for every unmatched route.
 *
 * How to find realistic starting values:
 *   ANALYZE=true pnpm --filter apps-web build
 *   # then inspect .next/analyze/client.html
 *
 * @type {Record<string, number | null>}
 */
export const ROUTE_BUDGETS = {
  // Landing / root shell
  "/": 300_000,

  // Feed is the hot path — keep it lean
  "/feed": 350_000,

  // Profile pages load recharts + avatar; allow a bit more
  "/profile/[address]": 400_000,

  // Post detail — same as profile
  "/posts/[id]": 400_000,

  // Settings, governance, pools are rarely hit cold — softer budget
  "/settings": 450_000,
  "/governance": 450_000,
  "/pools": 450_000,
  "/pools/[id]": 450_000,

  // Dashboard bundles recharts; give it room
  "/dashboard": 500_000,

  // DM uses e2ee crypto; crypto payload is acceptable
  "/dm": 450_000,
  "/dm/[address]": 450_000,

  // Onboarding / connect flows are standalone — keep tight
  "/onboarding": 350_000,
  "/connect": 300_000,

  // Catch-all default for any route not listed above (500 kB hard ceiling)
  "*": 500_000,
};

/**
 * Print the full size table even when all routes pass.
 * Set to false to suppress output on green runs.
 */
export const ALWAYS_PRINT_TABLE = true;
