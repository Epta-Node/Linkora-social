import fs from "fs";
import os from "os";
import path from "path";
import { ConnectionMessageLimiter, WsMessageLimitSettings } from "../ws-message-limits";

const T0 = 1_700_000_000_000;

describe("ConnectionMessageLimiter", () => {
  it("allows a burst, then rejects with the wait time", () => {
    const limiter = new ConnectionMessageLimiter({ current: { ratePerSec: 2, burst: 3 } }, T0);
    for (let i = 0; i < 3; i++) expect(limiter.consume(T0).allowed).toBe(true);
    expect(limiter.consume(T0)).toMatchObject({ allowed: false, retryAfterMs: 500 });
  });

  it("recovers after the advertised wait, and refills no further than the burst", () => {
    const limiter = new ConnectionMessageLimiter({ current: { ratePerSec: 2, burst: 3 } }, T0);
    for (let i = 0; i < 4; i++) limiter.consume(T0);
    expect(limiter.consume(T0 + 500).allowed).toBe(true);
    expect(limiter.consume(T0 + 500).allowed).toBe(false);

    const later = T0 + 3_600_000;
    for (let i = 0; i < 3; i++) expect(limiter.consume(later).allowed).toBe(true);
    expect(limiter.consume(later).allowed).toBe(false);
  });

  it("asks for one notification per throttled spell", () => {
    const limiter = new ConnectionMessageLimiter({ current: { ratePerSec: 1, burst: 1 } }, T0);
    limiter.consume(T0);
    expect(limiter.consume(T0)).toMatchObject({ notify: true });
    expect(limiter.consume(T0)).toMatchObject({ notify: false });
    limiter.consume(T0 + 1000);
    expect(limiter.consume(T0 + 1000)).toMatchObject({ notify: true });
  });

  it("applies changed limits to an existing bucket", () => {
    const settings = { current: { ratePerSec: 1, burst: 1 } };
    const limiter = new ConnectionMessageLimiter(settings, T0);
    limiter.consume(T0);
    settings.current = { ratePerSec: 100, burst: 50 };
    expect(limiter.consume(T0 + 10).allowed).toBe(true);
  });
});

describe("WsMessageLimitSettings", () => {
  const defaults = { ratePerSec: 20, burst: 120 };
  let dir: string;
  let file: string;
  let settings: WsMessageLimitSettings;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ws-limits-"));
    file = path.join(dir, "limits.json");
    settings = new WsMessageLimitSettings(defaults, file, 20);
  });
  afterEach(() => {
    settings.stop();
    fs.rmSync(dir, { recursive: true });
  });

  it("uses the defaults while the file does not exist", () => {
    settings.start();
    expect(settings.current).toEqual(defaults);
  });

  it("picks up file changes while running", async () => {
    settings.start();
    fs.writeFileSync(file, JSON.stringify({ rate_per_sec: 5, burst: 9 }));

    const deadline = Date.now() + 3_000;
    while (settings.current.burst !== 9 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(settings.current).toEqual({ ratePerSec: 5, burst: 9 });
  });

  it("returns to the defaults when the file is removed", () => {
    fs.writeFileSync(file, JSON.stringify({ rate_per_sec: 5, burst: 9 }));
    settings.reload();
    fs.rmSync(file);
    settings.reload();
    expect(settings.current).toEqual(defaults);
  });

  it.each(["not json", '{"rate_per_sec":0,"burst":5}', '{"burst":5}'])(
    "keeps the last good limits when the file becomes invalid: %s",
    (content) => {
      fs.writeFileSync(file, JSON.stringify({ rate_per_sec: 5, burst: 9 }));
      settings.reload();
      fs.writeFileSync(file, content);
      settings.reload();
      expect(settings.current).toEqual({ ratePerSec: 5, burst: 9 });
    }
  );
});
