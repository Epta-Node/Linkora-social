# Mini app bridge API

Mini apps run as untrusted web content. The host injects a bridge only after
validating the app manifest. A method is available only when its permission is
declared, and signing or posting always requires a fresh user approval.

The examples below use the public bridge shape returned by
`apps/mobile/mini-apps/bridge.ts`.

The bridge is versioned. See [`BRIDGE_VERSIONING.md`](./BRIDGE_VERSIONING.md) for
the version scheme, feature negotiation and the deprecation policy.

## Methods and permissions

| Method                                             | Permission            | Result                                                                                         |
| -------------------------------------------------- | --------------------- | ---------------------------------------------------------------------------------------------- |
| `wallet.getAddress()`                              | none                  | Connected public Stellar address                                                               |
| `wallet.signTransaction(xdr)`                      | `wallet.sign`         | Signed XDR, or `UserRejectedError`                                                             |
| `post.create(content)`                             | `post.create`         | New post ID, or `null` when cancelled                                                          |
| `tip.send({ recipient, amount, asset?, postId? })` | `tip.send`            | `{ txHash, recipient, amount, asset }`, or `UserRejected` / `UserRejectedError` when cancelled |
| `social.getFollowers({ address })`                 | `social.getFollowers` | Array of follower addresses                                                                    |
| `social.getFollowing({ address })`                 | `social.getFollowing` | Array of followed addresses                                                                    |
| `bridge.getVersion()`                              | none                  | `{ version, methods, deprecated }`                                                             |
| `pools.list({ limit?, cursor? })`                  | `pools.list`          | `{ pools, nextCursor }`                                                                        |

The older message-oriented host adapter exposes the same capabilities as
`wallet.getAddress`, `wallet.sign`, `profile.get`, `profile.update`,
`post.create`, and `tip.send`. It additionally requires `profile.read` for
`profile.get` and redacts secret-shaped fields from every response. Follow-graph
methods use `social.getFollowers` / `social.getFollowing` and require their
matching permissions.

## JavaScript

```js
const address = await linkora.wallet.getAddress();

try {
  const signedXdr = await linkora.wallet.signTransaction(unsignedXdr);
  await submitToStellar(signedXdr);
} catch (error) {
  if (error?.code === "USER_REJECTED") {
    showMessage("The transaction was cancelled.");
  } else {
    showMessage("Signing failed; nothing was submitted.");
  }
}

const postId = await linkora.post.create("Hello from my mini app");
if (postId === null) showMessage("Post cancelled");
```

## TypeScript

```ts
declare const linkora: {
  wallet: {
    getAddress(): string;
    signTransaction(xdr: string): Promise<string>;
  };
  post: { create(content: string): Promise<number | null> };
  tip: {
    send(params: {
      recipient: string;
      amount: string | number;
      asset?: string;
      postId?: number | string;
    }): Promise<{ txHash: string; recipient: string; amount: string; asset: string }>;
  };
};

const xdr = buildUnsignedTransaction(linkora.wallet.getAddress());
const signed = await linkora.wallet.signTransaction(xdr);
const postId = await linkora.post.create("A verified Linkora update");
```

For a native host written in Swift or Kotlin, expose these same operations to
the WebView as a promise-backed JavaScript object. Keep the native handler
behind the confirmation sheet; never inject a private key, bearer token, or
unsigned-transaction result under the name `signedXdr`. The exact WebView
injection mechanism is platform-specific, but the permission and approval
rules are not.

## Follow graph

`social.getFollowers` and `social.getFollowing` read follow data from the Linkora SDK/indexer.

- Params: `{ address: string }`
- Returns: `Promise<string[]>`
- Empty graph: returns `[]`
- Network/HTTP failure: rejects with `BridgeError` code `MethodUnavailable` and a descriptive message

```js
const followers = await linkora.call("social.getFollowers", { address });
const following = await linkora.call("social.getFollowing", { address });
console.log(followers, following);
```

```ts
const followers: string[] = await linkora.call("social.getFollowers", { address });
const following: string[] = await linkora.call("social.getFollowing", { address });
```

## Pool statistics

`pools.list` reads public community pool data from the Linkora indexer, newest
pool first. It shows no approval prompt.

- Params: `{ limit?: number, cursor?: string }`. `limit` is 1–50 and defaults to 20.
- Returns: `Promise<{ pools: Pool[], nextCursor: string | null }>`. Pass
  `nextCursor` back as `cursor` to get the next page; `null` means there is none.
- No pools: returns `{ pools: [], nextCursor: null }`
- Invalid params: rejects with `InvalidParams`
- Network/HTTP failure: rejects with `MethodUnavailable`

| `Pool` field  | Type             | Meaning                                                                  |
| ------------- | ---------------- | ------------------------------------------------------------------------ |
| `poolId`      | `string`         | Pool identifier. Chosen by its creator, so treat it as untrusted text    |
| `asset`       | `string`         | Contract address of the pool's token                                     |
| `balance`     | `string`         | Current balance in the asset's smallest unit                             |
| `memberCount` | `number \| null` | Wallets that joined the pool; `null` when the indexer does not report it |
| `adminCount`  | `number`         | Number of pool admins                                                    |
| `threshold`   | `number`         | Admin approvals needed for a withdrawal                                  |

```js
const { pools, nextCursor } = await linkora.call("pools.list", { limit: 20 });
```

See [`examples/mini-apps/pool-stats`](../../examples/mini-apps/pool-stats/README.md)
for a complete app.

## Error handling

The message-oriented adapter returns a `BridgeError` with one of these codes:

- `PermissionDenied`: the manifest did not declare the requested permission.
- `UserRejected`: the user dismissed or cancelled the approval prompt.
- `MethodUnavailable`: the host did not register a handler (or no wallet is connected).
- `InvalidParams`: the call payload failed validation (e.g. invalid recipient address or non-positive tip amount).

Treat all three as expected user-visible failures. Never retry a rejected
signature automatically, and never broadcast an XDR unless the wallet returned
it from a successful signing call.

## Common patterns

### Signing

1. Build the unsigned transaction from the connected public address.
2. Show the transaction summary in the mini app.
3. Call `wallet.signTransaction` once.
4. Submit only the returned signed XDR and show the network result.

### Posting

Call `post.create` with the proposed text. The host confirmation sheet may edit
the content, so use the returned post ID and final host result rather than
assuming the original text was submitted.

### Tipping

`tip.send` lets a mini app request a tip transfer to a Stellar recipient address
with explicit user confirmation surfaced by the host shell (`TipConfirmSheet`).

- **Permission**: `tip.send`
- **Params**: `{ recipient: string; amount: string | number; asset?: string; postId?: number | string }`
  - `recipient`: valid 56-character Stellar public key (`G...`)
  - `amount`: positive finite number or positive decimal string (up to 7 decimal places)
  - `asset`: optional asset symbol (defaults to `"XLM"`)
  - `postId`: optional positive integer post ID
- **Returns**: `Promise<{ txHash: string; recipient: string; amount: string; asset: string }>`
- **Confirmation & cancellation**:
  - The host shell always presents a fresh native confirmation sheet showing the
    mini app name, recipient address, and tip amount before submitting.
  - Cancelling or dismissing the sheet rejects cleanly with `BridgeError` code
    `UserRejected` (in `createMiniAppBridge` / `LinkoraBridge.call`) or
    `UserRejectedError` with code `USER_REJECTED` (in `createBridge`) without
    submitting any transaction.
  - Invalid parameters reject with `InvalidParams` before showing the sheet.
  - If the host has not registered a `tip.send` handler, the call fails closed
    with `MethodUnavailable`.

#### Example usage (JavaScript)

```js
try {
  const result = await window.LinkoraBridge.call("tip.send", {
    recipient: "GBZAZSCCXRMPB4XZLT5K6VYA2PFUIAMH3HLJTXUHPOIFAXDEQECAVXZF",
    amount: "5",
    asset: "XLM",
    postId: 42,
  });
  showMessage(`Tip sent! Transaction: ${result.txHash}`);
} catch (error) {
  if (error?.code === "UserRejected" || error?.code === "USER_REJECTED") {
    showMessage("Tip cancelled by user.");
  } else {
    showMessage(`Tip failed: ${error?.message ?? error}`);
  }
}
```

#### Example usage (TypeScript)

```ts
const receipt = await linkora.tip.send({
  recipient: "GBZAZSCCXRMPB4XZLT5K6VYA2PFUIAMH3HLJTXUHPOIFAXDEQECAVXZF",
  amount: 2.5,
  asset: "XLM",
});
console.log("Tip confirmed:", receipt.txHash);
```

See [`examples/mini-apps/tip-jar`](../../examples/mini-apps/tip-jar/index.html)
for a complete working mini app using `tip.send`.

### Security checklist

- Declare the smallest manifest permission set.
- Request approval for every consequential call.
- Never place secrets in bridge payloads or response objects.
- Handle cancellation and network failure separately from success.
- Keep the mini app origin fixed after the host loads it.
