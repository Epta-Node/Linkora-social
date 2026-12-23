/**
 * Example: walking two consecutive pages of a cursor-paginated list.
 *
 * Uses the SDK's `fetchPageWithCursor` helper so callers never handle raw
 * numeric offsets. Each call takes the opaque `nextCursor` from the previous
 * page and returns the next page plus a new cursor; when `nextCursor` is
 * undefined the list is exhausted (the terminal cursor).
 *
 * Run from the repo root (after build/setup):
 *   node --loader ts-node/esm examples/sdk/pagination-example.ts
 *
 * Defaults target the Stellar testnet, so no edits are required to run.
 */
import { LinkoraClient, fetchPageWithCursor } from "../../packages/sdk/src/index.js";

const CONFIG = {
  rpcUrl: process.env.STELLAR_RPC_URL || "https://soroban-testnet.stellar.org",
  networkPassphrase: process.env.STELLAR_NETWORK_PASSPHRASE || "Test SDF Network ; September 2015",
  contractId:
    process.env.LINKORA_CONTRACT_ID ||
    "CDLDVFKHEZ2RVB3NG4UQA4VPD3TSHV6XMHXMHP2BSGCJ2IIWVTOHGDSG",
};

const USER = process.env.USER_ADDRESS || "GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZ";
const PAGE_SIZE = 2;

const client = new LinkoraClient(CONFIG);

/** Fetch one page from the on-chain follower list for `USER`. */
async function fetchFollowerPage(offset: number, limit: number): Promise<string[]> {
  return client.getFollowers(USER, offset, limit);
}

/** Local fallback data so the two-page cursor walk is always demonstrable. */
const SAMPLE_FOLLOWERS = [
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
  "GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
  "GCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC",
  "GDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD",
  "GEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE",
];

async function walkTwoPages(
  label: string,
  fetchPage: (offset: number, limit: number) => Promise<string[]>
): Promise<void> {
  console.log(`\n=== ${label} (pageSize=${PAGE_SIZE}) ===`);

  let cursor: string | undefined;
  for (let pageIndex = 1; pageIndex <= 2; pageIndex++) {
    const page = await fetchPageWithCursor<string>({
      cursor,
      pageSize: PAGE_SIZE,
      fetchPage,
    });

    console.log(`Page ${pageIndex}:`);
    console.log(`  Range: ${(pageIndex - 1) * PAGE_SIZE}..${(pageIndex - 1) * PAGE_SIZE + page.items.length - 1}`);
    console.log(`  Items: ${page.items.length}`);
    for (const item of page.items) {
      console.log(`    - ${item}`);
    }

    // The final cursor is undefined when no further pages exist.
    cursor = page.nextCursor;
    console.log(`  Next cursor: ${cursor ?? "(none — terminal cursor)"}`);
    if (cursor === undefined) break;
  }

  console.log(`Terminal cursor: ${cursor ?? "(none — list exhausted)"}`);
}

async function main(): Promise<void> {
  console.log(`RPC:      ${CONFIG.rpcUrl}`);
  console.log(`Contract: ${CONFIG.contractId}`);
  console.log(`User:     ${USER}`);

  try {
    const first = await fetchPageWithCursor<string>({
      pageSize: PAGE_SIZE,
      fetchPage: fetchFollowerPage,
    });
    if (first.items.length < PAGE_SIZE) {
      throw new Error("no multi-page follower data on the default testnet contract");
    }
    await walkTwoPages("Testnet follower pages", fetchFollowerPage);
  } catch (err) {
    console.log(
      `\nLive testnet follower data is unavailable (${(err as Error).message}); ` +
        "demonstrating the same two-page cursor walk on sample data."
    );
    await walkTwoPages("Sample follower pages", async (offset, limit) =>
      SAMPLE_FOLLOWERS.slice(offset, offset + limit)
    );
  }
}

main().catch((err) => {
  console.error("Pagination example failed:", err);
  process.exit(1);
});
