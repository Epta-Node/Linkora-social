/**
 * Ingest health metrics (issue #2042).
 *
 * - The cursor-vs-tip lag gauge follows a simulated ledger progression, both
 *   through `recordLedgerProgress` directly and end-to-end through the real
 *   `streamEvents` loop driven by a fake RPC.
 * - `/metrics` text is valid Prometheus exposition format.
 */

import { streamEvents, RawEvent } from "../stream";
import { TokenBucket } from "../ratelimit";
import {
  cursorLedger,
  eventParseFailuresTotal,
  eventsIngestedTotal,
  ingestLagLedgers,
  metricsText,
  recordLedgerProgress,
  recordProcessingLag,
  resetLedgerProgress,
  sanitizeMetricName,
  tipLedger,
} from "../metrics";

function rpcResult(events: Array<Partial<RawEvent>>, latestLedger: number): Response {
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    json: async () => ({ result: { events, latestLedger } }),
  } as unknown as Response;
}

function eventsAt(ledgers: number[]): Array<Partial<RawEvent>> {
  return ledgers.map((ledger, i) => ({
    type: "contract",
    ledger,
    ledgerClosedAt: "2026-12-22T00:00:00Z",
    contractId: "C1",
    id: `${String(ledger).padStart(10, "0")}-${String(i).padStart(10, "0")}`,
    pagingToken: `tok-${ledger}-${i}`,
    topic: ["post_created"],
    value: "v",
    txHash: `tx-${ledger}-${i}`,
  }));
}

function nonBlockingLimiter(): TokenBucket {
  return new TokenBucket({ ratePerSec: 1e6, burst: 1e6, now: () => 0, sleep: async () => {} });
}

beforeEach(() => {
  resetLedgerProgress();
  eventsIngestedTotal.reset();
  eventParseFailuresTotal.reset();
});

describe("recordLedgerProgress", () => {
  it("tracks tip - cursor as ledgers progress", () => {
    // Tip known first (fresh process): no lag reported until a cursor exists.
    recordLedgerProgress({ tip: 1_000 });
    expect(ingestLagLedgers.getValue()).toBe(0);

    recordLedgerProgress({ cursor: 990 });
    expect(ingestLagLedgers.getValue()).toBe(10);

    // Network advances faster than we ingest: lag grows.
    recordLedgerProgress({ tip: 1_020 });
    expect(ingestLagLedgers.getValue()).toBe(30);

    // We catch up.
    recordLedgerProgress({ cursor: 1_015 });
    expect(ingestLagLedgers.getValue()).toBe(5);
    recordLedgerProgress({ cursor: 1_020 });
    expect(ingestLagLedgers.getValue()).toBe(0);

    expect(cursorLedger.getValue()).toBe(1_020);
    expect(tipLedger.getValue()).toBe(1_020);
  });

  it("ignores values that would move a gauge backwards", () => {
    recordLedgerProgress({ cursor: 500, tip: 510 });
    recordLedgerProgress({ tip: 505 }); // stale RPC node behind a load balancer
    recordLedgerProgress({ cursor: 400 }); // re-delivered older batch
    expect(tipLedger.getValue()).toBe(510);
    expect(cursorLedger.getValue()).toBe(500);
    expect(ingestLagLedgers.getValue()).toBe(10);
  });

  it("never reports negative lag when the cursor reads ahead of a lagging tip", () => {
    recordLedgerProgress({ tip: 100 });
    recordLedgerProgress({ cursor: 120 });
    expect(ingestLagLedgers.getValue()).toBe(0);
  });

  it("ignores non-finite input", () => {
    recordLedgerProgress({ cursor: Number.NaN, tip: Number.POSITIVE_INFINITY });
    expect(cursorLedger.getValue()).toBe(0);
    expect(tipLedger.getValue()).toBe(0);
  });
});

describe("streamEvents — lag gauge follows simulated ledger progression", () => {
  it("updates tip, cursor and lag from each RPC page and committed batch", async () => {
    const controller = new AbortController();
    // Each RPC page: the events it returns and the network tip it reports.
    const pages: Array<{ ledgers: number[]; tip: number }> = [
      { ledgers: [100, 100, 100], tip: 104 }, // ingest 100 while tip is 104 → lag 4
      { ledgers: [101], tip: 108 }, //            tip runs ahead          → lag 7
      { ledgers: [102, 105, 108], tip: 108 }, //   catch up to the tip      → lag 0
    ];
    const lagSeenAtFetch: number[] = [];

    let call = 0;
    const fetchImpl = (async () => {
      lagSeenAtFetch.push(ingestLagLedgers.getValue());
      const page = pages[Math.min(call, pages.length - 1)];
      call += 1;
      return call <= pages.length ? rpcResult(eventsAt(page.ledgers), page.tip) : rpcResult([], 108);
    }) as unknown as typeof fetch;

    let batches = 0;
    const processBatch = async (events: RawEvent[]): Promise<number> => {
      eventsIngestedTotal.inc(events.length);
      batches += 1;
      if (batches === pages.length) controller.abort();
      return events[events.length - 1].ledger;
    };

    await streamEvents(
      {
        rpcUrl: "http://rpc",
        contractId: "C1",
        startLedger: 100,
        minPollMs: 1,
        maxPollMs: 2,
      },
      processBatch,
      controller.signal,
      { fetchImpl, sleep: async () => {}, rateLimiter: nonBlockingLimiter() }
    );

    // Lag observed before each fetch reflects the previous page's commit.
    expect(lagSeenAtFetch).toEqual([0, 4, 7]);

    // Final state after catching up to the tip.
    expect(tipLedger.getValue()).toBe(108);
    expect(cursorLedger.getValue()).toBe(108);
    expect(ingestLagLedgers.getValue()).toBe(0);
    expect(eventsIngestedTotal.getValue()).toBe(7);

    const text = metricsText();
    expect(text).toContain("indexer_tip_ledger 108");
    expect(text).toContain("indexer_cursor_ledger 108");
    expect(text).toContain("indexer_ingest_lag_ledgers 0");
    expect(text).toContain("indexer_events_ingested_total 7");
  });
});

describe("metricsText — Prometheus exposition format", () => {
  const METRIC_NAME = /^[a-zA-Z_:][a-zA-Z0-9_:]*$/;
  const SAMPLE = /^([a-zA-Z_:][a-zA-Z0-9_:]*) (-?(?:\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|NaN|[+-]Inf))$/;

  it("renders HELP/TYPE for every sample and only valid sample lines", () => {
    recordProcessingLag("post-created/v2", 12); // hostile event type → sanitized name
    recordLedgerProgress({ tip: 50, cursor: 40 });
    eventParseFailuresTotal.inc();

    const text = metricsText();
    expect(text.endsWith("\n")).toBe(true);

    const typed = new Set<string>();
    const helped = new Set<string>();
    for (const line of text.split("\n").filter(Boolean)) {
      if (line.startsWith("# HELP ")) {
        helped.add(line.split(" ")[2]);
        continue;
      }
      if (line.startsWith("# TYPE ")) {
        const [, , name, type] = line.split(" ");
        expect(name).toMatch(METRIC_NAME);
        expect(["counter", "gauge"]).toContain(type);
        typed.add(name);
        continue;
      }
      const match = SAMPLE.exec(line);
      expect(match).not.toBeNull();
      const name = match![1];
      expect(typed.has(name)).toBe(true);
      expect(helped.has(name)).toBe(true);
    }

    for (const name of [
      "indexer_events_ingested_total",
      "indexer_event_parse_failures_total",
      "indexer_cursor_ledger",
      "indexer_tip_ledger",
      "indexer_ingest_lag_ledgers",
    ]) {
      expect(typed.has(name)).toBe(true);
    }
    expect(text).toContain("# TYPE indexer_event_parse_failures_total counter");
    expect(text).toContain("indexer_event_parse_failures_total 1");
    expect(text).toContain("indexer_ingest_lag_ledgers 10");
    expect(text).toContain("processing_lag_ms_post_created_v2 12");
  });

  it("sanitizes metric names", () => {
    expect(sanitizeMetricName("post_created")).toBe("post_created");
    expect(sanitizeMetricName("post-created/v2")).toBe("post_created_v2");
    expect(sanitizeMetricName("2fa")).toBe("_2fa");
  });
});
