// Stand-in for the Linkora shell so the app can be opened in a normal browser.
// Does nothing unless the URL asks for it: ?preview=sample or ?preview=empty.
(function () {
  const mode = new URLSearchParams(window.location.search).get("preview");
  if (!mode || window.LinkoraBridge) return;

  const asset = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
  const samplePages = {
    first: {
      pools: [
        {
          poolId: "community",
          asset,
          balance: "125000000000",
          memberCount: 48,
          adminCount: 3,
          threshold: 2,
        },
        {
          poolId: "grants",
          asset,
          balance: "7505000000",
          memberCount: 1,
          adminCount: 2,
          threshold: 2,
        },
      ],
      nextCursor: "page-2",
    },
    "page-2": {
      pools: [
        { poolId: "new_pool", asset, balance: "0", memberCount: 0, adminCount: 1, threshold: 1 },
      ],
      nextCursor: null,
    },
  };

  window.LinkoraBridge = {
    async call(method, payload = {}) {
      if (method === "bridge.getVersion") {
        return { version: "1.0.0", methods: ["bridge.getVersion", "pools.list"], deprecated: [] };
      }
      if (method === "pools.list") {
        return mode === "empty"
          ? { pools: [], nextCursor: null }
          : samplePages[payload.cursor ?? "first"];
      }
      throw Object.assign(new Error(`${method} is not available in preview`), {
        code: "MethodUnavailable",
      });
    },
  };
})();
