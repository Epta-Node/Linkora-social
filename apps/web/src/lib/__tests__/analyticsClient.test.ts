import { analytics, createAnalyticsClient, type AnalyticsEvent } from "../analyticsClient";

describe("AnalyticsClient (#2055)", () => {
  afterEach(() => {
    analytics.reset();
    delete process.env.NEXT_PUBLIC_ANALYTICS_ENABLED;
  });

  it("emits page_view events once per route transition via a pluggable sink", () => {
    const events: AnalyticsEvent[] = [];
    const client = createAnalyticsClient({ enabled: true, sink: (e) => events.push(e) });

    expect(client.trackPageView({ path: "/feed" })).toBe(true);
    expect(client.trackPageView({ path: "/feed" })).toBe(false);
    expect(client.trackPageView({ path: "/pools", search: "sort=newest" })).toBe(true);

    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      name: "page_view",
      properties: { page_path: "/feed" },
    });
    expect(events[1]).toMatchObject({
      name: "page_view",
      properties: { page_path: "/pools?sort=newest" },
    });
  });

  it("captures tip attempt outcomes for attempted, success, and failure", () => {
    const events: AnalyticsEvent[] = [];
    const client = createAnalyticsClient({ enabled: true, sink: (e) => events.push(e) });

    client.trackTipAttempt({
      postId: 42,
      tipper: "GTIPPER",
      tokenAddress: "CTOKEN",
      amount: "5",
      outcome: "attempted",
    });
    client.trackTipAttempt({
      postId: 42,
      tipper: "GTIPPER",
      tokenAddress: "CTOKEN",
      amount: "5",
      outcome: "success",
      txHash: "tx-abc",
    });
    client.trackTipAttempt({
      postId: 42,
      tipper: "GTIPPER",
      tokenAddress: "CTOKEN",
      amount: "5",
      outcome: "failure",
      error: "User declined",
    });

    expect(events.map((e) => e.properties.outcome)).toEqual([
      "attempted",
      "success",
      "failure",
    ]);
    expect(events[1].properties.tx_hash).toBe("tx-abc");
    expect(events[2].properties.error).toBe("User declined");
  });

  it("disables the sink via configuration or runtime toggle", () => {
    process.env.NEXT_PUBLIC_ANALYTICS_ENABLED = "false";
    const events: AnalyticsEvent[] = [];
    const client = createAnalyticsClient({ sink: (e) => events.push(e) });

    expect(client.isEnabled()).toBe(false);
    expect(client.trackPageView({ path: "/feed" })).toBe(false);
    expect(events).toHaveLength(0);

    client.setEnabled(true);
    expect(client.trackPageView({ path: "/feed" })).toBe(true);
    expect(events).toHaveLength(1);

    client.setEnabled(false);
    expect(
      client.trackTipAttempt({
        postId: 1,
        tipper: "G1",
        tokenAddress: "C1",
        amount: "1",
        outcome: "failure",
      })
    ).toBe(false);
    expect(events).toHaveLength(1);
  });
});
