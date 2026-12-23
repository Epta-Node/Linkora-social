import * as SecureStore from "expo-secure-store";

import { createBridge, createMiniAppBridge, UserRejectedError } from "../bridge";
import { BridgeError } from "../permissions";
import { BRIDGE_VERSION, DEPRECATED_BRIDGE_METHODS } from "../version";

// A tiny in-memory stand-in for the keychain so the "token is really there"
// case can be exercised without a device.
const store: Record<string, string> = {};

beforeEach(async () => {
  for (const key of Object.keys(store)) {
    delete store[key];
  }
  (SecureStore.setItemAsync as jest.Mock).mockImplementation(async (key: string, value: string) => {
    store[key] = value;
  });
  (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) => {
    const item = store[key];
    return item === undefined ? null : item;
  });
  await SecureStore.setItemAsync(
    "wallet_address",
    JSON.stringify("GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN")
  );
  await SecureStore.setItemAsync("auth_token", JSON.stringify("bearer-token-value-abc123"));
});

describe("mini app bridge sandbox", () => {
  it("cannot be constructed without an approval callback", () => {
    expect(() =>
      // @ts-expect-error — requestUserApproval is required, not optional (#1552)
      createMiniAppBridge({ permissions: ["wallet.signTransaction"] })
    ).toThrow(/requestUserApproval/);
  });

  it("dismissing the approval prompt rejects the call rather than resolving it", async () => {
    const bridge = createMiniAppBridge({
      permissions: ["wallet.signTransaction"],
      // Simulates a dismissed native prompt: resolves false, never true.
      requestUserApproval: async () => false,
      handlers: {
        "wallet.signTransaction": async () => ({ signedXdr: "signed-by-wallet" }),
      },
    });

    await expect(
      bridge.call("wallet.signTransaction", { txXdr: "unsigned" })
    ).rejects.toMatchObject({ code: "UserRejected" });
  });

  it("requires approval for post.create, not just wallet.* methods", async () => {
    const bridge = createMiniAppBridge({
      permissions: ["post.create"],
      requestUserApproval: async () => false,
      handlers: {
        "post.create": async () => ({ postId: 1 }),
      },
    });

    await expect(bridge.call("post.create", { content: "hi" })).rejects.toMatchObject({
      code: "UserRejected",
    });
  });

  it("returns PermissionDenied when a call lacks a declared permission", async () => {
    const bridge = createMiniAppBridge({
      permissions: ["wallet.getAddress"],
      requestUserApproval: async () => true,
      handlers: {
        "wallet.signTransaction": async () => ({ signedTxXdr: "signed" }),
      },
    });

    await expect(
      bridge.call("wallet.signTransaction", { txXdr: "unsigned" })
    ).rejects.toMatchObject({ code: "PermissionDenied" });
  });

  it("returns UserRejected when wallet.sign is not approved", async () => {
    const bridge = createMiniAppBridge({
      permissions: ["wallet.sign"],
      requestUserApproval: async () => false,
      handlers: {
        "wallet.sign": async () => ({ signature: "signed" }),
      },
    });

    await expect(bridge.call("wallet.sign", "payload")).rejects.toMatchObject({
      code: "UserRejected",
    });
  });

  it("rejects wallet.signTransaction with MethodUnavailable when no host handler is registered (#1553)", async () => {
    const bridge = createMiniAppBridge({
      permissions: ["wallet.signTransaction"],
      requestUserApproval: async () => true,
    });

    await expect(
      bridge.call("wallet.signTransaction", { txXdr: "unsigned" })
    ).rejects.toMatchObject({ code: "MethodUnavailable" });
  });

  it("resolves wallet.signTransaction only with the host handler's wallet-produced signature (#1553)", async () => {
    const bridge = createMiniAppBridge({
      permissions: ["wallet.signTransaction"],
      requestUserApproval: async () => true,
      handlers: {
        "wallet.signTransaction": async () => ({ signedXdr: "signed-by-wallet" }),
      },
    });

    await expect(bridge.call("wallet.signTransaction", { txXdr: "unsigned" })).resolves.toEqual({
      signedXdr: "signed-by-wallet",
    });
  });

  it("prevents a mini app from calling undeclared bridge methods", async () => {
    const bridge = createMiniAppBridge({
      permissions: ["wallet.getAddress"],
      requestUserApproval: async () => true,
      handlers: {
        "wallet.getAddress": async () => "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN",
        "profile.get": async () => ({ username: "maya" }),
      },
    });

    await expect(bridge.call("profile.get")).rejects.toBeInstanceOf(BridgeError);
    await expect(bridge.call("profile.get")).rejects.toMatchObject({
      code: "PermissionDenied",
    });
  });
});

describe("bridge responses never carry secrets (#1554)", () => {
  // A value the app's keychain would hold. If any of these strings shows up in
  // a bridge response, a mini app can impersonate the user against the
  // indexer and the permission model collapses.
  const SECRETS = [
    "bearer-token-value-abc123",
    "eyJhbGciOiJIUzI1NiJ9.super-secret-jwt-payload.signature",
  ];

  const ADDRESS = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN";

  function expectNoSecrets(value: unknown) {
    const serialized = JSON.stringify(value) ?? "";
    for (const secret of SECRETS) {
      expect(serialized).not.toContain(secret);
    }
  }

  it("returns only the wallet address for a profile.read mini app", async () => {
    const bridge = createMiniAppBridge({
      // The least privileged permission in the model.
      permissions: ["profile.read"],
      requestUserApproval: async () => true,
    });

    const result = await bridge.call("profile.get");

    expect(result).toEqual({ address: ADDRESS, username: null });
    expect(Object.keys(result as object)).toEqual(["address", "username"]);
    expectNoSecrets(result);
  });

  it("does not expose the auth token even when the keychain holds one", async () => {
    // The keychain genuinely contains a token for this user.
    (SecureStore.setItemAsync as jest.Mock).mockImplementation(
      async (key: string, value: string) => {
        store[key] = value;
      }
    );
    (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) => {
      const item = store[key];
      return item === undefined ? null : item;
    });

    const bridge = createMiniAppBridge({
      permissions: ["profile.read"],
      requestUserApproval: async () => true,
    });

    const result = await bridge.call("profile.get");
    const serialized = JSON.stringify(result) ?? "";

    expect(serialized).not.toContain("auth_token");
    for (const secret of SECRETS) {
      expect(serialized).not.toContain(secret);
    }
    expect(Object.keys(result as object)).not.toContain("creatorToken");
  });

  it("strips secret-shaped fields a host handler tries to return", async () => {
    const bridge = createMiniAppBridge({
      permissions: ["profile.read", "post.create", "profile.update"],
      requestUserApproval: async () => true,
      handlers: {
        "profile.get": async () => ({
          address: ADDRESS,
          authToken: SECRETS[0],
          nested: { access_token: SECRETS[1], safe: "ok" },
          list: [{ apiKey: SECRETS[0] }],
        }),
        "post.create": async () => ({ postId: 7, authorization: `Bearer ${SECRETS[0]}` }),
        "profile.update": async () => ({ username: "maya", privateKey: SECRETS[0] }),
      },
    });

    for (const method of ["profile.get", "post.create", "profile.update"]) {
      const result = await bridge.call(method, {});
      expectNoSecrets(result);
    }

    await expect(bridge.call("profile.get", {})).resolves.toEqual({
      address: ADDRESS,
      nested: { safe: "ok" },
      list: [{}],
    });
  });
});

describe("mini app tip.send bridge method (#2095)", () => {
  const RECIPIENT = "GBZAZSCCXRMPB4XZLT5K6VYA2PFUIAMH3HLJTXUHPOIFAXDEQECAVXZF";

  it("submits a tip transaction after explicit user confirmation via createMiniAppBridge", async () => {
    const requestUserApproval = jest.fn(async () => true);
    const tipHandler = jest.fn(async (payload: unknown) => {
      const tip = payload as { recipient: string; amount: string; asset: string; postId?: number };
      return {
        txHash: "tx-tip-confirmed-123",
        recipient: tip.recipient,
        amount: tip.amount,
        asset: tip.asset,
      };
    });

    const bridge = createMiniAppBridge({
      permissions: ["tip.send"],
      requestUserApproval,
      handlers: { "tip.send": tipHandler },
    });

    const result = await bridge.call("tip.send", {
      recipient: RECIPIENT,
      amount: 5,
      postId: 42,
    });

    expect(requestUserApproval).toHaveBeenCalledTimes(1);
    expect(requestUserApproval).toHaveBeenCalledWith("tip.send", {
      recipient: RECIPIENT,
      amount: "5",
      asset: "XLM",
      postId: 42,
    });
    expect(tipHandler).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      txHash: "tx-tip-confirmed-123",
      recipient: RECIPIENT,
      amount: "5",
      asset: "XLM",
    });
  });

  it("rejects cleanly with UserRejected when confirmation is cancelled and never submits", async () => {
    const tipHandler = jest.fn(async () => ({ txHash: "should-not-happen" }));
    const bridge = createMiniAppBridge({
      permissions: ["tip.send"],
      requestUserApproval: async () => false,
      handlers: { "tip.send": tipHandler },
    });

    await expect(
      bridge.call("tip.send", { recipient: RECIPIENT, amount: "2.5" })
    ).rejects.toMatchObject({ code: "UserRejected" });
    expect(tipHandler).not.toHaveBeenCalled();
  });

  it("rejects with PermissionDenied when manifest does not declare tip.send", async () => {
    const requestUserApproval = jest.fn(async () => true);
    const bridge = createMiniAppBridge({
      permissions: ["wallet.getAddress"],
      requestUserApproval,
      handlers: { "tip.send": async () => ({ txHash: "nope" }) },
    });

    await expect(
      bridge.call("tip.send", { recipient: RECIPIENT, amount: "1" })
    ).rejects.toMatchObject({ code: "PermissionDenied" });
    expect(requestUserApproval).not.toHaveBeenCalled();
  });

  it("fails closed with MethodUnavailable when no host tip.send handler is registered", async () => {
    const bridge = createMiniAppBridge({
      permissions: ["tip.send"],
      requestUserApproval: async () => true,
    });

    await expect(
      bridge.call("tip.send", { recipient: RECIPIENT, amount: "1" })
    ).rejects.toMatchObject({ code: "MethodUnavailable" });
  });

  it("validates recipient and positive amount before prompting the user", async () => {
    const requestUserApproval = jest.fn(async () => true);
    const bridge = createMiniAppBridge({
      permissions: ["tip.send"],
      requestUserApproval,
      handlers: { "tip.send": async () => ({ txHash: "ok" }) },
    });

    await expect(
      bridge.call("tip.send", { recipient: "not-a-stellar-key", amount: "1" })
    ).rejects.toMatchObject({ code: "InvalidParams" });

    await expect(
      bridge.call("tip.send", { recipient: RECIPIENT, amount: 0 })
    ).rejects.toMatchObject({ code: "InvalidParams" });

    await expect(
      bridge.call("tip.send", { recipient: RECIPIENT, amount: "-3" })
    ).rejects.toMatchObject({ code: "InvalidParams" });

    await expect(
      bridge.call("tip.send", { recipient: RECIPIENT, amount: "1.12345678" })
    ).rejects.toMatchObject({ code: "InvalidParams" });

    expect(requestUserApproval).not.toHaveBeenCalled();
  });

  it("redacts any secret-shaped fields returned by a tip.send handler", async () => {
    const bridge = createMiniAppBridge({
      permissions: ["tip.send"],
      requestUserApproval: async () => true,
      handlers: {
        "tip.send": async () => ({
          txHash: "tx-clean",
          recipient: RECIPIENT,
          amount: "3",
          asset: "XLM",
          authToken: "secret-should-be-stripped",
        }),
      },
    });

    await expect(bridge.call("tip.send", { recipient: RECIPIENT, amount: "3" })).resolves.toEqual({
      txHash: "tx-clean",
      recipient: RECIPIENT,
      amount: "3",
      asset: "XLM",
    });
  });

  it("supports typed linkora.tip.send on createBridge (confirmed and cancelled)", async () => {
    const submitTip = jest.fn(async () => ({ txHash: "tx-typed-456" }));
    const onTipSend = jest.fn(async () => ({ confirmed: true }));

    const sdk = createBridge({
      manifest: { permissions: ["tip.send"] },
      getAddress: () => RECIPIENT,
      onPostCreate: async (content) => ({ confirmed: false, content }),
      submitPost: async () => ({ postId: 1 }),
      onSignTransaction: async () => ({ confirmed: false }),
      signTransaction: async () => ({ signedXdr: "" }),
      onTipSend,
      submitTip,
    });

    await expect(sdk.tip.send({ recipient: RECIPIENT, amount: 10 })).resolves.toEqual({
      txHash: "tx-typed-456",
      recipient: RECIPIENT,
      amount: "10",
      asset: "XLM",
    });
    expect(onTipSend).toHaveBeenCalledWith({
      recipient: RECIPIENT,
      amount: "10",
      asset: "XLM",
    });
    expect(submitTip).toHaveBeenCalledTimes(1);

    // Cancelled confirmation rejects cleanly with UserRejectedError
    const cancelledSubmit = jest.fn(async () => ({ txHash: "never" }));
    const cancelledSdk = createBridge({
      manifest: { permissions: ["tip.send"] },
      getAddress: () => RECIPIENT,
      onPostCreate: async (content) => ({ confirmed: false, content }),
      submitPost: async () => ({ postId: 1 }),
      onSignTransaction: async () => ({ confirmed: false }),
      signTransaction: async () => ({ signedXdr: "" }),
      onTipSend: async () => ({ confirmed: false }),
      submitTip: cancelledSubmit,
    });

    await expect(
      cancelledSdk.tip.send({ recipient: RECIPIENT, amount: "2" })
    ).rejects.toBeInstanceOf(UserRejectedError);
    expect(cancelledSubmit).not.toHaveBeenCalled();
  });
});

describe("bridge version reporting (#2098)", () => {
  const versionOf = (bridge: ReturnType<typeof createMiniAppBridge>) =>
    bridge.call("bridge.getVersion") as Promise<{ version: string; methods: string[] }>;

  it("reports the version without a permission or an approval prompt", async () => {
    const requestUserApproval = jest.fn(async () => true);
    const bridge = createMiniAppBridge({ permissions: [], requestUserApproval });

    await expect(versionOf(bridge)).resolves.toMatchObject({
      version: BRIDGE_VERSION,
      deprecated: [],
    });
    expect(BRIDGE_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(requestUserApproval).not.toHaveBeenCalled();
  });

  it("lists only the methods this host can serve", async () => {
    const requestUserApproval = async () => true;
    const without = await versionOf(createMiniAppBridge({ permissions: [], requestUserApproval }));
    expect(without.methods).toEqual(expect.arrayContaining(["bridge.getVersion", "pools.list"]));
    expect(without.methods).not.toContain("tip.send");

    const withTip = await versionOf(
      createMiniAppBridge({
        permissions: [],
        requestUserApproval,
        handlers: { "tip.send": async () => ({}) },
      })
    );
    expect(withTip.methods).toContain("tip.send");
  });

  it("schedules every deprecated method for removal in a later major version", () => {
    for (const { since, removeIn } of DEPRECATED_BRIDGE_METHODS) {
      expect(Number(removeIn.split(".")[0])).toBeGreaterThan(Number(since.split(".")[0]));
    }
  });

  it("is available on the namespaced bridge", () => {
    const unused = jest.fn();
    const bridge = createBridge({
      manifest: { permissions: [] },
      onPostCreate: unused,
      submitPost: unused,
      getAddress: unused,
      onSignTransaction: unused,
      signTransaction: unused,
    });

    const { version, methods } = bridge.bridge.getVersion();
    expect(version).toBe(BRIDGE_VERSION);
    expect(methods).toContain("post.create");
    expect(methods).not.toContain("tip.send");
  });
});

describe("mini app pools.list bridge method (#2096)", () => {
  const originalFetch = global.fetch;
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  function makeBridge(permissions: "pools.list"[] = ["pools.list"]) {
    const requestUserApproval = jest.fn(async () => true);
    return {
      bridge: createMiniAppBridge({ permissions, requestUserApproval }),
      requestUserApproval,
    };
  }

  const respond = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

  it("returns pool statistics, keeping the asset past secret redaction", async () => {
    fetchMock.mockResolvedValue(
      respond({
        pools: [
          {
            pool_id: "community",
            token: "CTOKEN",
            balance: "5000000000",
            admins: ["GA", "GB"],
            threshold: 2,
            member_count: 12,
          },
          { pool_id: "old", token: "CTOKEN", balance: "0", admins: [], threshold: 1 },
        ],
        next_cursor: "abc=",
      })
    );
    const { bridge, requestUserApproval } = makeBridge();

    await expect(bridge.call("pools.list", { limit: 2, cursor: "a+b=" })).resolves.toEqual({
      pools: [
        {
          poolId: "community",
          asset: "CTOKEN",
          balance: "5000000000",
          memberCount: 12,
          adminCount: 2,
          threshold: 2,
        },
        // An indexer without member counts must not look like an empty pool.
        {
          poolId: "old",
          asset: "CTOKEN",
          balance: "0",
          memberCount: null,
          adminCount: 0,
          threshold: 1,
        },
      ],
      nextCursor: "abc=",
    });
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/pools\?limit=2&cursor=a%2Bb%3D$/);
    // Public, read-only data: no prompt.
    expect(requestUserApproval).not.toHaveBeenCalled();
  });

  it("returns an empty list when there are no pools", async () => {
    fetchMock.mockResolvedValue(respond({ pools: [], next_cursor: null }));
    await expect(makeBridge().bridge.call("pools.list")).resolves.toEqual({
      pools: [],
      nextCursor: null,
    });
  });

  it("requires the pools.list permission", async () => {
    await expect(makeBridge([]).bridge.call("pools.list")).rejects.toMatchObject({
      code: "PermissionDenied",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects invalid params before calling the indexer", async () => {
    for (const payload of [{ limit: 0 }, { limit: 51 }, { limit: 1.5 }, { cursor: 7 }]) {
      await expect(makeBridge().bridge.call("pools.list", payload)).rejects.toMatchObject({
        code: "InvalidParams",
      });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports indexer failures as MethodUnavailable", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 503 });
    await expect(makeBridge().bridge.call("pools.list")).rejects.toMatchObject({
      code: "MethodUnavailable",
      message: expect.stringContaining("503"),
    });
  });
});

describe("pool-stats example app (#2096)", () => {
  const manifest = jest.requireActual<{ permissions: string[] }>(
    "../../../../examples/mini-apps/pool-stats/linkora-manifest.json"
  );
  const schema = jest.requireActual<{
    required: string[];
    properties: { permissions: { items: { enum: string[] } } } & Record<string, unknown>;
  }>("../../../../docs/mini-apps/manifest.schema.json");

  it("declares only the permission it needs, in the current manifest shape", () => {
    expect(manifest.permissions).toEqual(["pools.list"]);
    expect(schema.properties.permissions.items.enum).toContain("pools.list");
    expect(Object.keys(manifest)).toEqual(expect.arrayContaining(schema.required));
    for (const field of Object.keys(manifest)) {
      expect(schema.properties).toHaveProperty(field);
    }
  });
});
