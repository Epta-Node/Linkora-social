# Class: LinkoraClient

Typed client for all Linkora social contract methods.

Extends the auto-generated GeneratedLinkoraClient with connection management,
error handling, and type conversions (e.g. bigint ↔ number).

## Extends

- `GeneratedLinkoraClient`

## Constructors

### new LinkoraClient()

```ts
new LinkoraClient(config): LinkoraClient
```

#### Parameters

##### config

[`ClientConfig`](../interfaces/ClientConfig.md)

#### Returns

[`LinkoraClient`](LinkoraClient.md)

#### Overrides

```ts
GeneratedLinkoraClient.constructor
```

## Properties

### classic

```ts
readonly classic: ClassicAccountClient;
```

## Accessors

### calls

#### Get Signature

```ts
get calls(): LinkoraBatchCalls
```

Builders for the Linkora calls a batch can contain, bound to this
client's contract.

##### Example

```ts
const { follow, tip } = client.calls;
const xdr = await client.prepareBatchTx(me, [follow(me, creator), tip(me, 7n, usdc, 50n)]);
```

##### Returns

[`LinkoraBatchCalls`](../interfaces/LinkoraBatchCalls.md)

***

### rpcServer

#### Get Signature

```ts
get rpcServer(): RpcServer
```

Get the shared client-wide RPC server instance.

##### Returns

`RpcServer`

## Methods

### addPoolAdmin()

```ts
addPoolAdmin(
   signers, 
   poolId, 
   newAdmin): string
```

Add a new admin to a pool.

#### Parameters

##### signers

`string`[]

Array of Stellar public keys of the admins authorizing the addition.

##### poolId

`string`

The ID of the pool.

##### newAdmin

`string`

The Stellar public key of the new admin.

#### Returns

`string`

The base64-encoded XDR of the transaction operation.

#### Example

```ts
const txOp = client.addPoolAdmin(["GBFOY..."], "my-pool-1", "GDX...");
console.log("Add Admin Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.addPoolAdmin
```

***

### batch()

```ts
batch(caller, calls): string
```

Run several calls as one atomic transaction via the multicall contract:
one signature, and if any call fails none of them take effect.

#### Parameters

##### caller

`string`

The account that authorizes the batch (and every call in it).

##### calls

[`BatchCall`](../interfaces/BatchCall.md)[]

Up to 16 calls, e.g. from [LinkoraClient.calls](LinkoraClient.md#calls).

#### Returns

`string`

A base64-encoded transaction XDR built with a throwaway keypair (not directly submittable).

***

### batchBumpUserGraph()

```ts
batchBumpUserGraph(admin, users): string
```

Contract entrypoint: `batch_bump_user_graph`.
SDK method: `batchBumpUserGraph`.

#### Parameters

##### admin

`string`

##### users

`string`[]

#### Returns

`string`

#### Inherited from

```ts
GeneratedLinkoraClient.batchBumpUserGraph
```

***

### batchSimulate()

```ts
batchSimulate(ops): Promise<(null | ScVal)[]>
```

Batch multiple contract read/simulation operations into a single RPC roundtrip.

#### Parameters

##### ops

`object`[]

Array of contract operations specifying function method and ScVal arguments.

#### Returns

`Promise`\<(`null` \| `ScVal`)[]\>

Array of ScVal return values (or null for empty results).

***

### blockUser()

```ts
blockUser(blocker, blocked): string
```

Block a user.

#### Parameters

##### blocker

`string`

The Stellar public key of the user initiating the block.

##### blocked

`string`

The Stellar public key of the user to block.

#### Returns

`string`

The base64-encoded XDR of the transaction operation.

#### Example

```ts
const txOp = client.blockUser("GBFOY...", "GCO23...");
console.log("Block Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.blockUser
```

***

### buildMultiOpTx()

```ts
buildMultiOpTx(sourceAccount, ops): Promise<Transaction<Memo<MemoType>, Operation[]>>
```

Build a multi-operation transaction with multiple Soroban invocations.
Operations are freshly constructed for both the simulation and the real transaction
to avoid XDR object reuse across different TransactionBuilder instances.

#### Parameters

##### sourceAccount

`Account`

The Stellar account that will pay the fees and provide sequence.

##### ops

`object`[]

An array of operations specifying the method names and their arguments.

#### Returns

`Promise`\<`Transaction`\<`Memo`\<`MemoType`\>, `Operation`[]\>\>

The prepared, unsigned multi-operation `Transaction`.

#### Throws

If the combined simulation of the operations fails.

#### Example

```ts
import { Account, nativeToScVal } from "@stellar/stellar-sdk";

const sourceAccount = new Account("GBFOY...", "1234567890");
try {
  const tx = await client.buildMultiOpTx(sourceAccount, [
    {
      method: "follow",
      args: [
        nativeToScVal("GBFOY...", { type: "address" }),
        nativeToScVal("GCO23...", { type: "address" })
      ]
    },
    {
      method: "like_post",
      args: [
        nativeToScVal("GBFOY...", { type: "address" }),
        nativeToScVal(42, { type: "u32" })
      ]
    }
  ]);
  console.log("Prepared multi-op transaction hash:", tx.hash().toString("hex"));
} catch (error) {
  console.error("Failed to build multi-op transaction:", error.message);
}
```

***

### bumpSequence()

```ts
bumpSequence(
   source, 
   bumpTo, 
   horizonUrl?, 
fee?): Promise<Transaction<Memo<MemoType>, Operation[]>>
```

Build a standalone `bump_sequence` transaction for the account, to escape
a stuck sequence number: submit it first, then rebuild the original
transaction at the new sequence.

#### Parameters

##### source

`string`

The Stellar public key of the account whose sequence to bump.

##### bumpTo

The sequence number to bump the account to (must exceed the
current sequence).

`string` | `number` | `bigint`

##### horizonUrl?

`string`

Optional Horizon URL for fetching the account.

##### fee?

`string` = `"100"`

Transaction fee in stroops (default `"100"`).

#### Returns

`Promise`\<`Transaction`\<`Memo`\<`MemoType`\>, `Operation`[]\>\>

The unsigned transaction; sign it with the source account's
signer and submit.

#### Throws

When `bumpTo` is not a positive integer.

***

### commitPost()

```ts
commitPost(
   author, 
   content_hash, 
reveal_time): Promise<bigint>
```

Contract entrypoint: `commit_post`.
SDK method: `commitPost`.

#### Parameters

##### author

`string`

##### content\_hash

`Uint8Array`

##### reveal\_time

`bigint`

#### Returns

`Promise`\<`bigint`\>

#### Inherited from

```ts
GeneratedLinkoraClient.commitPost
```

***

### createPool()

```ts
createPool(
   admin, 
   poolId, 
   token, 
   initialAdmins, 
   threshold): string
```

Create a new multi-sig pool.

#### Parameters

##### admin

`string`

The Stellar public key of the pool creator/initial admin.

##### poolId

`string`

The unique identifier for the pool.

##### token

`string`

The pool token — a Soroban contract address (C...).

##### initialAdmins

`string`[]

Array of Stellar public keys of the initial admins.

##### threshold

The required signature threshold for pool actions.

`number` | `bigint`

#### Returns

`string`

The base64-encoded XDR of the transaction operation.

#### Example

```ts
const txOp = client.createPool(
  "GBFOY...",
  "my-pool-1",
  "CABC123...",
  ["GBFOY...", "GCO23..."],
  2
);
console.log("Create Pool Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.createPool
```

***

### createPost()

```ts
createPost(author, content): string
```

Create a new post.

#### Parameters

##### author

`string`

The Stellar public key of the author.

##### content

`string`

The text content of the post.

#### Returns

`string`

A base64-encoded transaction XDR built with a throwaway keypair (not directly submittable).

#### Example

```ts
const txOp = client.createPost("GBFOY...", "Hello, Soroban!");
console.log("Create Post Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.createPost
```

***

### createRpcClient()

```ts
createRpcClient(): RpcClient
```

Build a string-XDR [RpcClient](../interfaces/RpcClient.md) adapter for use with `TransactionQueue`.

#### Returns

[`RpcClient`](../interfaces/RpcClient.md)

***

### createRpcServer()

```ts
createRpcServer(): RpcServer
```

Return the client-wide RPC server handle.

#### Returns

`RpcServer`

***

### deletePost()

```ts
deletePost(author, postId): string
```

Delete an existing post.

#### Parameters

##### author

`string`

The Stellar public key of the author.

##### postId

The ID of the post to delete.

`number` | `bigint`

#### Returns

`string`

The base64-encoded XDR of the transaction operation.

#### Example

```ts
const txOp = client.deletePost("GBFOY...", 123n);
console.log("Delete Post Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.deletePost
```

***

### deleteProfile()

```ts
deleteProfile(user): string
```

Delete a user's profile.

#### Parameters

##### user

`string`

The Stellar public key of the user.

#### Returns

`string`

The base64-encoded XDR of the transaction operation.

#### Example

```ts
const txOp = client.deleteProfile("GBFOY...");
console.log("Delete Profile Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.deleteProfile
```

***

### deployCreatorToken()

```ts
deployCreatorToken(params, sourceAccount?): string
```

Build a transaction XDR that calls `deploy_creator_token` on the token
factory contract.

Requires `tokenFactoryId` to be set in `ClientConfig`.

#### Parameters

##### params

[`DeployCreatorTokenParams`](../interfaces/DeployCreatorTokenParams.md)

The token deployment parameters.

##### sourceAccount?

`Account`

#### Returns

`string`

The base64-encoded XDR of the transaction operation.

#### Throws

If `tokenFactoryId` is not configured.

#### Example

```ts
const txOp = client.deployCreatorToken({
  deployer: "GBFOY...",
  name: "Alice Token",
  symbol: "ALC",
  decimals: 7,
  initialSupply: 1000000n
});
console.log("Deploy Token Op XDR:", txOp);
```

***

### effectiveQuorum()

```ts
effectiveQuorum(proposalId): Promise<number>
```

Get the effective quorum required for a proposal.

#### Parameters

##### proposalId

The ID of the proposal.

`number` | `bigint`

#### Returns

`Promise`\<`number`\>

The number of votes required for quorum.

#### Example

```ts
const quorum = await client.effectiveQuorum(12n);
console.log("Required quorum:", quorum);
```

#### Overrides

```ts
GeneratedLinkoraClient.effectiveQuorum
```

***

### executeReadResult()

```ts
executeReadResult<T>(fn): Promise<ReadResult<T>>
```

Execute a read function and wrap the outcome into a discriminated ReadResult<T>.
Callers can distinguish valid values, missing/empty data, and transport errors.

#### Type Parameters

• **T**

#### Parameters

##### fn

() => `Promise`\<`null` \| `T`\>

#### Returns

`Promise`\<[`ReadResult`](../type-aliases/ReadResult.md)\<`T`\>\>

***

### feeBumpTransaction()

```ts
feeBumpTransaction(
   innerTx, 
   feePayer, 
   fee): FeeBumpTransaction
```

Wrap an existing signed transaction into a fee-bump transaction so it can
be resubmitted with a higher fee (e.g. when stuck in the mempool).

#### Parameters

##### innerTx

A signed `Transaction` or its base-64 XDR envelope.

`string` | `Transaction`\<`Memo`\<`MemoType`\>, `Operation`[]\>

##### feePayer

The `Keypair` (or public key) of the account paying the
higher fee.

`string` | `Keypair`

##### fee

`string`

The higher fee in stroops; must exceed the inner transaction's
fee.

#### Returns

`FeeBumpTransaction`

The fee-bump transaction, ready for the fee payer's signature and
submission via `submitTransaction`.

#### Throws

When fee-bumping is not possible: the inner
transaction is unsigned, already a fee bump, malformed, or the fee is not
a positive stroop amount.

#### Example

```ts
const bumped = client.feeBumpTransaction(signedTxXdr, feePayerKeypair, "1000");
bumped.sign(feePayerKeypair);
await client.submitTransaction(bumped.toEnvelope().toXDR("base64"), { signer });
```

***

### fetchFollowersPage()

```ts
fetchFollowersPage(user, opts?): Promise<Page<string>>
```

Fetch ONE page of followers behind an opaque cursor (issue #1358).

#### Parameters

##### user

`string`

The account whose follower list is read.

##### opts?

`cursor` from a previous page (omit for the first page) and
`pageSize`.

###### cursor?

`string`

###### pageSize?

`number`

#### Returns

`Promise`\<[`Page`](../interfaces/Page.md)\<`string`\>\>

The follower addresses plus the next opaque cursor, if any.

#### Example

```ts
let cursor: string | undefined;
do {
  const page = await client.fetchFollowersPage("GBFOY...", { cursor, pageSize: 100 });
  console.log(page.items);
  cursor = page.nextCursor;
} while (cursor);
```

***

### fetchFollowingPage()

```ts
fetchFollowingPage(user, opts?): Promise<Page<string>>
```

Fetch ONE page of accounts `user` follows, behind an opaque cursor.

#### Parameters

##### user

`string`

##### opts?

###### cursor?

`string`

###### pageSize?

`number`

#### Returns

`Promise`\<[`Page`](../interfaces/Page.md)\<`string`\>\>

***

### fetchPostsByAuthorPage()

```ts
fetchPostsByAuthorPage(author, opts?): Promise<Page<bigint>>
```

Fetch ONE page of post IDs authored by `author`, behind an opaque cursor.

#### Parameters

##### author

`string`

##### opts?

###### cursor?

`string`

###### pageSize?

`number`

#### Returns

`Promise`\<[`Page`](../interfaces/Page.md)\<`bigint`\>\>

***

### follow()

```ts
follow(follower, followee): string
```

Follow another user.

#### Parameters

##### follower

`string`

The Stellar public key of the follower.

##### followee

`string`

The Stellar public key of the user to follow.

#### Returns

`string`

A base64-encoded transaction XDR built with a throwaway keypair (not directly submittable).

#### Example

```ts
const txOp = client.follow("GBFOY...", "GCO23...");
console.log("Follow Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.follow
```

***

### getAddressByUsername()

```ts
getAddressByUsername(username): Promise<null | string>
```

Contract entrypoint: `get_address_by_username`.
SDK method: `getAddressByUsername`.

#### Parameters

##### username

`string`

#### Returns

`Promise`\<`null` \| `string`\>

#### Inherited from

```ts
GeneratedLinkoraClient.getAddressByUsername
```

***

### getAnalyticsAttestation()

```ts
getAnalyticsAttestation(creator): Promise<null | OnChainAttestation>
```

Look up the most recent on-chain analytics attestation recorded for a
creator. Attestations are emitted by the contract's
`verify_analytics_attestation` entrypoint as `AttestationVerifiedEvent`s.

Returns the latest matching attestation, or `null` when the account has
never been attested on-chain.

#### Parameters

##### creator

`string`

#### Returns

`Promise`\<`null` \| `OnChainAttestation`\>

#### Example

```ts
const attestation = await client.getAnalyticsAttestation("GB...");
if (attestation) console.log(attestation.oracleName);
```

***

### getAnalyticsAttestations()

```ts
getAnalyticsAttestations(creator): Promise<OnChainAttestation[]>
```

Return every on-chain analytics attestation recorded for a creator,
ordered oldest to newest.

#### Parameters

##### creator

`string`

#### Returns

`Promise`\<`OnChainAttestation`[]\>

***

### getClassicAccountBalances()

```ts
getClassicAccountBalances(address): Promise<ClassicBalance[]>
```

Fetch classic Stellar account balances (native XLM and tokens) via Horizon.

#### Parameters

##### address

`string`

#### Returns

`Promise`\<[`ClassicBalance`](../interfaces/ClassicBalance.md)[]\>

***

### getClassicAccountTrustlines()

```ts
getClassicAccountTrustlines(address): Promise<ClassicBalance[]>
```

Fetch non-native asset trustlines for a classic account via Horizon.

#### Parameters

##### address

`string`

#### Returns

`Promise`\<[`ClassicBalance`](../interfaces/ClassicBalance.md)[]\>

***

### getCommittedPost()

```ts
getCommittedPost(post_id): Promise<null | CommittedPost>
```

Contract entrypoint: `get_committed_post`.
SDK method: `getCommittedPost`.

#### Parameters

##### post\_id

`bigint`

#### Returns

`Promise`\<`null` \| [`CommittedPost`](../interfaces/CommittedPost.md)\>

#### Inherited from

```ts
GeneratedLinkoraClient.getCommittedPost
```

***

### getContractState()

```ts
getContractState(): Promise<ContractState>
```

Fetch the global state of the contract, including version and implementation WASM hash.

#### Returns

`Promise`\<[`ContractState`](../interfaces/ContractState.md)\>

The ContractState object.

***

### getContractVersion()

```ts
getContractVersion(): Promise<string>
```

Read the contract version or capability marker from the connected contract.
Returns the version string if supported by the contract, or "unknown".

#### Returns

`Promise`\<`string`\>

***

### getDmKey()

```ts
getDmKey(address): Promise<null | Uint8Array<ArrayBufferLike>>
```

Get the X25519 public key published by a user for encrypted direct messages.

#### Parameters

##### address

`string`

The Stellar public key of the user.

#### Returns

`Promise`\<`null` \| `Uint8Array`\<`ArrayBufferLike`\>\>

The 32-byte X25519 public key, or null if not set.

#### Example

```ts
const dmKey = await client.getDmKey("GBFOY...");
if (dmKey) {
  console.log("Found DM key, ready to encrypt messages.");
} else {
  console.log("User has not published a DM key.");
}
```

#### Overrides

```ts
GeneratedLinkoraClient.getDmKey
```

***

### getFeeBps()

```ts
getFeeBps(): Promise<number>
```

Contract entrypoint: `get_fee_bps`.
SDK method: `getFeeBps`.

#### Returns

`Promise`\<`number`\>

#### Inherited from

```ts
GeneratedLinkoraClient.getFeeBps
```

***

### getFollowers()

```ts
getFollowers(
   user, 
   offset, 
limit): Promise<string[]>
```

Contract entrypoint: `get_followers`.
SDK method: `getFollowers`.

#### Parameters

##### user

`string`

##### offset

`number`

##### limit

`number`

#### Returns

`Promise`\<`string`[]\>

#### Inherited from

```ts
GeneratedLinkoraClient.getFollowers
```

***

### getFollowing()

```ts
getFollowing(
   user, 
   offset, 
limit): Promise<string[]>
```

Contract entrypoint: `get_following`.
SDK method: `getFollowing`.

#### Parameters

##### user

`string`

##### offset

`number`

##### limit

`number`

#### Returns

`Promise`\<`string`[]\>

#### Inherited from

```ts
GeneratedLinkoraClient.getFollowing
```

***

### getHealthResult()

```ts
getHealthResult(): Promise<RpcHealthResult>
```

Return detailed RPC health including the configured and reported network identity.

#### Returns

`Promise`\<[`RpcHealthResult`](../interfaces/RpcHealthResult.md)\>

***

### getLikeCount()

```ts
getLikeCount(postId): Promise<bigint>
```

Get the number of likes a post has received.

#### Parameters

##### postId

The ID of the post.

`number` | `bigint`

#### Returns

`Promise`\<`bigint`\>

The like count.

#### Example

```ts
const likes = await client.getLikeCount(123n);
console.log(`Post has ${likes.toString()} likes`);
```

#### Overrides

```ts
GeneratedLinkoraClient.getLikeCount
```

***

### getMaxPostContentLen()

```ts
getMaxPostContentLen(): Promise<number>
```

Fetch the configured maximum post content length from the contract.

Falls back to the Rust default `MAX_CONTENT_LEN` (280 bytes, defined in
`packages/contracts/contracts/linkora-contracts/src/validation.rs`) when
the contract has no override stored.

#### Returns

`Promise`\<`number`\>

The max post content length in UTF-8 bytes.

#### Example

```ts
const max = await client.getMaxPostContentLen();
console.log(`Max post length: ${max} bytes`);
```

***

### getPool()

```ts
getPool(poolId): Promise<null | Pool>
```

Fetch a multi-sig pool by its unique ID.

#### Parameters

##### poolId

`string`

The unique identifier of the pool.

#### Returns

`Promise`\<`null` \| [`Pool`](../interfaces/Pool.md)\>

The Pool object, or null if not found.

#### Example

```ts
const pool = await client.getPool("my-community-pool");
if (pool) {
  console.log(`Pool balance: ${pool.balance.toString()}`);
}
```

#### Overrides

```ts
GeneratedLinkoraClient.getPool
```

***

### getPoolAdmins()

```ts
getPoolAdmins(pool_id): Promise<null | string[]>
```

Contract entrypoint: `get_pool_admins`.
SDK method: `getPoolAdmins`.

#### Parameters

##### pool\_id

`string`

#### Returns

`Promise`\<`null` \| `string`[]\>

#### Inherited from

```ts
GeneratedLinkoraClient.getPoolAdmins
```

***

### getPost()

```ts
getPost(postId): Promise<null | Post>
```

Fetch a post by its ID.

#### Parameters

##### postId

The ID of the post.

`number` | `bigint`

#### Returns

`Promise`\<`null` \| [`Post`](../interfaces/Post.md)\>

The Post object, or null if it does not exist.

#### Example

```ts
const post = await client.getPost(123n);
if (post) {
  console.log(`Post content: ${post.content}`);
} else {
  console.log("Post not found.");
}
```

#### Overrides

```ts
GeneratedLinkoraClient.getPost
```

***

### getPostCount()

```ts
getPostCount(): Promise<bigint>
```

Get the total number of posts created on the platform.

#### Returns

`Promise`\<`bigint`\>

The total post count.

#### Example

```ts
const count = await client.getPostCount();
console.log(`Total posts: ${count.toString()}`);
```

#### Overrides

```ts
GeneratedLinkoraClient.getPostCount
```

***

### getPostsByAuthor()

```ts
getPostsByAuthor(
   author, 
   offset, 
limit): Promise<bigint[]>
```

Contract entrypoint: `get_posts_by_author`.
SDK method: `getPostsByAuthor`.

#### Parameters

##### author

`string`

##### offset

`number`

##### limit

`number`

#### Returns

`Promise`\<`bigint`[]\>

#### Inherited from

```ts
GeneratedLinkoraClient.getPostsByAuthor
```

***

### getProfile()

```ts
getProfile(address): Promise<null | Profile>
```

Fetch a user profile by address.

#### Parameters

##### address

`string`

The Stellar public key of the user.

#### Returns

`Promise`\<`null` \| [`Profile`](../interfaces/Profile.md)\>

The user's Profile, or null if not found.

#### Example

```ts
const profile = await client.getProfile("GBFOY...");
if (profile) {
  console.log(`Username: ${profile.username}`);
} else {
  console.log("Profile not found.");
}
```

#### Overrides

```ts
GeneratedLinkoraClient.getProfile
```

***

### getProfileCount()

```ts
getProfileCount(): Promise<bigint>
```

Get the total number of profiles registered on the platform.

#### Returns

`Promise`\<`bigint`\>

The total profile count.

#### Example

```ts
const count = await client.getProfileCount();
console.log(`Total users: ${count.toString()}`);
```

#### Overrides

```ts
GeneratedLinkoraClient.getProfileCount
```

***

### getRentExpiry()

```ts
getRentExpiry(user): Promise<number>
```

Contract entrypoint: `get_rent_expiry`.
SDK method: `getRentExpiry`.

#### Parameters

##### user

`string`

#### Returns

`Promise`\<`number`\>

#### Inherited from

```ts
GeneratedLinkoraClient.getRentExpiry
```

***

### getRentRateBps()

```ts
getRentRateBps(): Promise<number>
```

Contract entrypoint: `get_rent_rate_bps`.
SDK method: `getRentRateBps`.

#### Returns

`Promise`\<`number`\>

#### Inherited from

```ts
GeneratedLinkoraClient.getRentRateBps
```

***

### getReport()

```ts
getReport(report_id): Promise<null | Report>
```

Contract entrypoint: `get_report`.
SDK method: `getReport`.

#### Parameters

##### report\_id

`bigint`

#### Returns

`Promise`\<`null` \| [`Report`](../interfaces/Report.md)\>

#### Inherited from

```ts
GeneratedLinkoraClient.getReport
```

***

### getReportCount()

```ts
getReportCount(): Promise<bigint>
```

Contract entrypoint: `get_report_count`.
SDK method: `getReportCount`.

#### Returns

`Promise`\<`bigint`\>

#### Inherited from

```ts
GeneratedLinkoraClient.getReportCount
```

***

### getTipCooldownWindow()

```ts
getTipCooldownWindow(): Promise<number>
```

Contract entrypoint: `get_tip_cooldown_window`.
SDK method: `getTipCooldownWindow`.

#### Returns

`Promise`\<`number`\>

#### Inherited from

```ts
GeneratedLinkoraClient.getTipCooldownWindow
```

***

### getTreasury()

```ts
getTreasury(): Promise<null | string>
```

Get the current treasury address where protocol fees are sent.

#### Returns

`Promise`\<`null` \| `string`\>

The treasury Stellar public key, or null if not set.

#### Overrides

```ts
GeneratedLinkoraClient.getTreasury
```

***

### govExecute()

```ts
govExecute(proposalId): string
```

Execute a successful governance proposal.

#### Parameters

##### proposalId

The ID of the proposal to execute.

`number` | `bigint`

#### Returns

`string`

The base64-encoded XDR of the transaction operation.

#### Example

```ts
const txOp = client.govExecute(12n);
console.log("Execute Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.govExecute
```

***

### govGetConfig()

```ts
govGetConfig(): Promise<GovConfig>
```

Contract entrypoint: `gov_get_config`.
SDK method: `govGetConfig`.

#### Returns

`Promise`\<[`GovConfig`](../interfaces/GovConfig.md)\>

#### Inherited from

```ts
GeneratedLinkoraClient.govGetConfig
```

***

### govGetProposal()

```ts
govGetProposal(proposalId): Promise<GovProposal>
```

Fetch a governance proposal by ID.

#### Parameters

##### proposalId

The ID of the proposal.

`number` | `bigint`

#### Returns

`Promise`\<[`GovProposal`](../interfaces/GovProposal.md)\>

The GovProposal object.

#### Example

```ts
const proposal = await client.govGetProposal(12n);
console.log("Proposal parameter:", proposal.parameter);
```

#### Overrides

```ts
GeneratedLinkoraClient.govGetProposal
```

***

### govInitConfig()

```ts
govInitConfig(
   quorum, 
   time_lock_ledgers, 
   vote_window_ledgers, 
   quorum_decay_rate_bps, 
   quorum_floor): string
```

Contract entrypoint: `gov_init_config`.
SDK method: `govInitConfig`.

#### Parameters

##### quorum

`number`

##### time\_lock\_ledgers

`number`

##### vote\_window\_ledgers

`number`

##### quorum\_decay\_rate\_bps

`number`

##### quorum\_floor

`number`

#### Returns

`string`

#### Inherited from

```ts
GeneratedLinkoraClient.govInitConfig
```

***

### govPropose()

```ts
govPropose(
   proposer, 
   parameter, 
   newValue, 
   newAddress): string
```

Propose a change to a governance parameter.

#### Parameters

##### proposer

`string`

The Stellar public key of the proposer.

##### parameter

[`GovParameter`](../enumerations/GovParameter.md)

The parameter to change.

##### newValue

The proposed new integer value.

`number` | `bigint`

##### newAddress

The proposed new address, if applicable (e.g., for Treasury).

`null` | `string`

#### Returns

`string`

The base64-encoded XDR of the transaction operation.

#### Throws

If inputs are malformed.

#### Example

```ts
import { GovParameter } from "./generated/types";

const txOp = client.govPropose(
  "GBFOY...",
  "FeeBps",
  500,
  null
);
console.log("Propose Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.govPropose
```

***

### govVeto()

```ts
govVeto(
   signers, 
   poolId, 
   proposalId): string
```

Veto a governance proposal (requires pool admin authorization).

#### Parameters

##### signers

`string`[]

Array of Stellar public keys of the pool admins signing.

##### poolId

`string`

The ID of the pool whose admins are vetoing.

##### proposalId

The ID of the proposal to veto.

`number` | `bigint`

#### Returns

`string`

The base64-encoded XDR of the transaction operation.

#### Example

```ts
const txOp = client.govVeto(
  ["GBFOY...", "GCO23..."],
  "moderation-pool",
  12n
);
console.log("Veto Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.govVeto
```

***

### govVote()

```ts
govVote(
   voter, 
   proposalId, 
   support): string
```

Vote on an active governance proposal.

#### Parameters

##### voter

`string`

The Stellar public key of the voter.

##### proposalId

The ID of the proposal.

`number` | `bigint`

##### support

`boolean`

True to support, false to reject.

#### Returns

`string`

The base64-encoded XDR of the transaction operation.

#### Example

```ts
const txOp = client.govVote("GBFOY...", 12n, true);
console.log("Vote Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.govVote
```

***

### hasLiked()

```ts
hasLiked(user, post_id): Promise<boolean>
```

Contract entrypoint: `has_liked`.
SDK method: `hasLiked`.

#### Parameters

##### user

`string`

##### post\_id

`bigint`

#### Returns

`Promise`\<`boolean`\>

#### Inherited from

```ts
GeneratedLinkoraClient.hasLiked
```

***

### healthCheck()

```ts
healthCheck(): Promise<boolean>
```

Ping the RPC endpoint once. Returns true if reachable.

#### Returns

`Promise`\<`boolean`\>

A promise that resolves to true if the node responds successfully, false otherwise.

#### Example

```ts
const isHealthy = await client.healthCheck();
if (!isHealthy) {
  console.warn("RPC node is unreachable");
}
```

***

### initialize()

```ts
initialize(
   admin, 
   treasury, 
   fee_bps): string
```

Contract entrypoint: `initialize`.
SDK method: `initialize`.

#### Parameters

##### admin

`string`

##### treasury

`string`

##### fee\_bps

`number`

#### Returns

`string`

#### Inherited from

```ts
GeneratedLinkoraClient.initialize
```

***

### isBlocked()

```ts
isBlocked(blocker, blocked): Promise<boolean>
```

Contract entrypoint: `is_blocked`.
SDK method: `isBlocked`.

#### Parameters

##### blocker

`string`

##### blocked

`string`

#### Returns

`Promise`\<`boolean`\>

#### Inherited from

```ts
GeneratedLinkoraClient.isBlocked
```

***

### isPaused()

```ts
isPaused(): Promise<boolean>
```

Check whether the contract is currently paused. While paused, all state-mutating
calls (follow, post, tip, etc.) will fail simulation.

#### Returns

`Promise`\<`boolean`\>

True if the contract is paused, false otherwise.

#### Example

```ts
if (await client.isPaused()) {
  console.warn("Linkora is temporarily paused.");
}
```

***

### iterateFollowers()

```ts
iterateFollowers(user, opts?): AsyncGenerator<string, void, unknown>
```

Iterate every follower of `user`, transparently walking pages behind the
opaque cursor (issue #1358).

#### Parameters

##### user

`string`

##### opts?

[`PaginationOptions`](../interfaces/PaginationOptions.md)

#### Returns

`AsyncGenerator`\<`string`, `void`, `unknown`\>

***

### iterateFollowing()

```ts
iterateFollowing(user, opts?): AsyncGenerator<string, void, unknown>
```

Iterate every account `user` follows, transparently walking pages.

#### Parameters

##### user

`string`

##### opts?

[`PaginationOptions`](../interfaces/PaginationOptions.md)

#### Returns

`AsyncGenerator`\<`string`, `void`, `unknown`\>

***

### iteratePostsByAuthor()

```ts
iteratePostsByAuthor(author, opts?): AsyncGenerator<bigint, void, unknown>
```

Iterate every post ID authored by `author`, transparently walking pages.

#### Parameters

##### author

`string`

##### opts?

[`PaginationOptions`](../interfaces/PaginationOptions.md)

#### Returns

`AsyncGenerator`\<`bigint`, `void`, `unknown`\>

***

### likePost()

```ts
likePost(user, postId): string
```

Like a post.

#### Parameters

##### user

`string`

The Stellar public key of the user liking the post.

##### postId

The ID of the post.

`number` | `bigint`

#### Returns

`string`

A base64-encoded transaction XDR built with a throwaway keypair (not directly submittable).

#### Example

```ts
const txOp = client.likePost("GBFOY...", 123n);
console.log("Like Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.likePost
```

***

### migrateFollowGraph()

```ts
migrateFollowGraph(users): string
```

Contract entrypoint: `migrate_follow_graph`.
SDK method: `migrateFollowGraph`.

#### Parameters

##### users

`string`[]

#### Returns

`string`

#### Inherited from

```ts
GeneratedLinkoraClient.migrateFollowGraph
```

***

### onConnectionStatusChange()

```ts
onConnectionStatusChange(callback): () => void
```

Register a callback for connection status changes ("connected" | "disconnected").
Starts the periodic health-check loop on first call if not already running.
Re-registering the same callback reference is a no-op, so this is safe to call
repeatedly with a stable callback (e.g. from a React effect on every render).

#### Parameters

##### callback

[`ConnectionStatusCallback`](../type-aliases/ConnectionStatusCallback.md)

Function invoked when the connection state transitions.

#### Returns

`Function`

An unsubscribe function that removes this listener.

##### Returns

`void`

#### Example

```ts
client.onConnectionStatusChange((status) => {
  if (status === "disconnected") {
    console.error("Lost connection to Soroban RPC!");
  } else {
    console.log("Connected to Soroban RPC.");
  }
});
```

***

### payRent()

```ts
payRent(renter, amount): string
```

Contract entrypoint: `pay_rent`.
SDK method: `payRent`.

#### Parameters

##### renter

`string`

##### amount

`bigint`

#### Returns

`string`

#### Inherited from

```ts
GeneratedLinkoraClient.payRent
```

***

### poolDeposit()

```ts
poolDeposit(
   depositor, 
   poolId, 
   token, 
   amount): string
```

Deposit tokens into a pool.

#### Parameters

##### depositor

`string`

The Stellar public key of the user depositing tokens.

##### poolId

`string`

The ID of the pool.

##### token

`string`

The pool token — a Soroban contract address (C...).

##### amount

The amount to deposit.

`number` | `bigint`

#### Returns

`string`

A base64-encoded transaction XDR built with a throwaway keypair (not directly submittable).

#### Example

```ts
const txOp = client.poolDeposit("GBFOY...", "my-pool-1", "CABC123...", 1000n);
console.log("Deposit Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.poolDeposit
```

***

### poolWithdraw()

```ts
poolWithdraw(
   signers, 
   poolId, 
   amount, 
   recipient, 
   minOutOrOptions?, 
   deadlineArg?): string
```

Withdraw tokens from a pool (requires multi-sig authorization).

Slippage protection (optional):
- `minOut`: minimum amount the recipient must receive. The withdrawal
  reverts when the pool would deliver less.
- `deadline`: Unix timestamp after which the withdrawal is no longer
  valid.

#### Parameters

##### signers

`string`[]

Array of Stellar public keys of the admins authorizing the withdrawal.

##### poolId

`string`

The ID of the pool.

##### amount

The amount to withdraw.

`number` | `bigint`

##### recipient

`string`

The Stellar public key to receive the tokens.

##### minOutOrOptions?

Slippage protection. Either an options object with
  `minOut` and `deadline`, or the minimum received amount directly.

`null` | `number` | `bigint` | [`PoolWithdrawOptions`](../interfaces/PoolWithdrawOptions.md)

##### deadlineArg?

Unix timestamp after which the withdrawal is no longer
  valid. Only used when `minOutOrOptions` is not an options object.

`null` | `number` | `bigint`

#### Returns

`string`

The base64-encoded XDR of the transaction operation.

#### Example

```ts
const txOp = client.poolWithdraw(
  ["GBFOY...", "GCO23..."],
  "my-pool-1",
  500n,
  "GDX...",
  { minOut: 495n, deadline: 1234567890 }
);
console.log("Withdraw Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.poolWithdraw
```

***

### prepareAddPoolAdminTx()

```ts
prepareAddPoolAdminTx(
   signers, 
   poolId, 
   newAdmin, 
horizonUrl?): Promise<string>
```

Build a submittable add_pool_admin transaction with the first signer as the
proper source account.

#### Parameters

##### signers

`string`[]

Array of Stellar public keys of the admins authorizing the change.

##### poolId

`string`

The ID of the pool.

##### newAdmin

`string`

The Stellar public key to add as an admin.

##### horizonUrl?

`string`

Optional Horizon URL to use. Defaults based on the network passphrase.

#### Returns

`Promise`\<`string`\>

The base64-encoded transaction envelope XDR ready for wallet signing.

***

### prepareBatchTx()

```ts
prepareBatchTx(
   caller, 
   calls, 
horizonUrl?): Promise<string>
```

Build a submittable, simulated batch transaction with `caller` as the
source account. Simulation records the authorization tree covering every
call, so the wallet signs once.

#### Parameters

##### caller

`string`

The account that authorizes and pays for the batch.

##### calls

[`BatchCall`](../interfaces/BatchCall.md)[]

Up to 16 calls, e.g. from [LinkoraClient.calls](LinkoraClient.md#calls).

##### horizonUrl?

`string`

Optional Horizon URL to use. Defaults based on the network passphrase.

#### Returns

`Promise`\<`string`\>

The base64-encoded transaction envelope XDR ready for wallet signing.

***

### prepareBlockUserTx()

```ts
prepareBlockUserTx(
   blocker, 
   blocked, 
horizonUrl?): Promise<string>
```

Build a submittable block_user transaction with the caller as the proper
source account.

#### Parameters

##### blocker

`string`

The Stellar public key of the user initiating the block.

##### blocked

`string`

The Stellar public key of the user being blocked.

##### horizonUrl?

`string`

Optional Horizon URL to use. Defaults based on the network passphrase.

#### Returns

`Promise`\<`string`\>

The base64-encoded transaction envelope XDR ready for wallet signing.

***

### prepareCommitPostTx()

```ts
prepareCommitPostTx(
   author, 
   contentHash, 
   revealTime, 
horizonUrl?): Promise<string>
```

Build a submittable commit_post transaction.

#### Parameters

##### author

`string`

##### contentHash

`Uint8Array`

##### revealTime

`number` | `bigint`

##### horizonUrl?

`string`

#### Returns

`Promise`\<`string`\>

***

### prepareCreatePoolTx()

```ts
prepareCreatePoolTx(
   admin, 
   poolId, 
   token, 
   initialAdmins, 
   threshold, 
horizonUrl?): Promise<string>
```

Build a submittable create_pool transaction with the caller as the proper
source account.

#### Parameters

##### admin

`string`

The Stellar public key of the pool creator/initial admin.

##### poolId

`string`

The unique identifier for the pool.

##### token

`string`

The pool token — a Soroban contract address (C...).

##### initialAdmins

`string`[]

Array of Stellar public keys of the initial admins.

##### threshold

The required signature threshold for pool actions.

`number` | `bigint`

##### horizonUrl?

`string`

Optional Horizon URL to use. Defaults based on the network passphrase.

#### Returns

`Promise`\<`string`\>

The base64-encoded transaction envelope XDR ready for wallet signing.

***

### prepareCreatePostTx()

```ts
prepareCreatePostTx(
   author, 
   content, 
horizonUrl?): Promise<string>
```

Build a submittable create_post transaction with the caller as the proper source account.

#### Parameters

##### author

`string`

The Stellar public key of the author.

##### content

`string`

The text content of the post.

##### horizonUrl?

`string`

Optional Horizon URL to use. Defaults based on the network passphrase.

#### Returns

`Promise`\<`string`\>

The base64-encoded transaction envelope XDR ready for wallet signing.

***

### prepareDeletePostTx()

```ts
prepareDeletePostTx(
   author, 
   postId, 
horizonUrl?): Promise<string>
```

Build a submittable delete_post transaction with the author as the proper
source account.

#### Parameters

##### author

`string`

The Stellar public key of the post author (and required signer).

##### postId

The id of the post to delete.

`number` | `bigint`

##### horizonUrl?

`string`

Optional Horizon URL to use. Defaults based on the network passphrase.

#### Returns

`Promise`\<`string`\>

The base64-encoded transaction envelope XDR ready for wallet signing.

***

### prepareDmKeyTx()

```ts
prepareDmKeyTx(
   userAddress, 
   x25519PubKey, 
horizonUrl?): Promise<string>
```

Build a publish_dm_key transaction with the caller as the proper source
account so it can be signed directly by a browser wallet (e.g. Freighter).

Unlike publishDmKey(), which uses a random placeholder account, this method:
 1. Fetches the real account sequence from Horizon.
 2. Simulates the transaction to obtain accurate resource fees.
 3. Returns a base64-encoded XDR ready for wallet signing and RPC submission.

#### Parameters

##### userAddress

`string`

The Stellar public key of the user.

##### x25519PubKey

`Uint8Array`

The 32-byte X25519 public key.

##### horizonUrl?

`string`

Optional Horizon URL to use. If not provided, it defaults based on the network passphrase.

#### Returns

`Promise`\<`string`\>

The base64-encoded transaction envelope XDR.

#### Throws

If the public key is not exactly 32 bytes.

#### Throws

If fetching the account sequence from Horizon fails.

#### See

[Stellar Horizon API](https://developers.stellar.org/api/horizon)

#### Example

```ts
import { box } from "tweetnacl";

try {
  const keypair = box.keyPair();
  const txXdr = await client.prepareDmKeyTx(
    "GBFOY...",
    keypair.publicKey
  );
  console.log("Ready to sign:", txXdr);
} catch (error) {
  console.error("Failed to prepare DM key tx:", error.message);
}
```

***

### prepareFollowTx()

```ts
prepareFollowTx(
   follower, 
   followee, 
horizonUrl?): Promise<string>
```

Build a submittable follow transaction with the caller as the proper source account.

#### Parameters

##### follower

`string`

The Stellar public key of the follower.

##### followee

`string`

The Stellar public key of the user to follow.

##### horizonUrl?

`string`

Optional Horizon URL to use. Defaults based on the network passphrase.

#### Returns

`Promise`\<`string`\>

The base64-encoded transaction envelope XDR ready for wallet signing.

***

### prepareIncreaseAllowanceTx()

```ts
prepareIncreaseAllowanceTx(
   depositor, 
   token, 
   spender, 
   amount, 
horizonUrl?): Promise<string>
```

Build a submittable SEP-41 `increase_allowance` transaction against the
token contract, authorizing the pool contract to spend the depositor's
tokens during `pool_deposit`.

#### Parameters

##### depositor

`string`

The Stellar public key of the token holder granting the allowance.

##### token

`string`

The SEP-41 token — a Soroban contract address (C...).

##### spender

`string`

The contract / account authorized to spend (the pool contract).

##### amount

The amount to approve in stroops.

`number` | `bigint`

##### horizonUrl?

`string`

Optional Horizon URL to use. Defaults based on the network passphrase.

#### Returns

`Promise`\<`string`\>

The base64-encoded transaction envelope XDR ready for wallet signing.

***

### prepareLikePostTx()

```ts
prepareLikePostTx(
   user, 
   postId, 
horizonUrl?): Promise<string>
```

Build a submittable like_post transaction with the caller as the proper source account.

#### Parameters

##### user

`string`

The Stellar public key of the user liking the post.

##### postId

The ID of the post.

`number` | `bigint`

##### horizonUrl?

`string`

Optional Horizon URL to use. Defaults based on the network passphrase.

#### Returns

`Promise`\<`string`\>

The base64-encoded transaction envelope XDR ready for wallet signing.

***

### preparePoolDepositTx()

```ts
preparePoolDepositTx(
   depositor, 
   poolId, 
   token, 
   amount, 
horizonUrl?): Promise<string>
```

Build a submittable pool_deposit transaction with the caller as the proper source account.

#### Parameters

##### depositor

`string`

The Stellar public key of the user depositing tokens.

##### poolId

`string`

The ID of the pool.

##### token

`string`

The pool token — a Soroban contract address (C...).

##### amount

The amount to deposit.

`number` | `bigint`

##### horizonUrl?

`string`

Optional Horizon URL to use. Defaults based on the network passphrase.

#### Returns

`Promise`\<`string`\>

The base64-encoded transaction envelope XDR ready for wallet signing.

***

### preparePoolWithdrawTx()

```ts
preparePoolWithdrawTx(
   signers, 
   poolId, 
   amount, 
   recipient, 
   options?, 
horizonUrl?): Promise<string>
```

Build a submittable pool_withdraw transaction with the caller as the proper
source account.

#### Parameters

##### signers

`string`[]

Array of Stellar public keys of the admins authorizing the withdrawal.

##### poolId

`string`

The ID of the pool.

##### amount

The amount to withdraw.

`number` | `bigint`

##### recipient

`string`

The Stellar public key to receive the tokens.

##### options?

Optional slippage protection: minOut and deadline. A string
  is accepted for backwards compatibility and treated as the horizon URL.

`null` | `string` | [`PoolWithdrawOptions`](../interfaces/PoolWithdrawOptions.md)

##### horizonUrl?

`string`

Optional Horizon URL to use. Defaults based on the network passphrase.

#### Returns

`Promise`\<`string`\>

The base64-encoded transaction envelope XDR ready for wallet signing.

***

### prepareRemovePoolAdminTx()

```ts
prepareRemovePoolAdminTx(
   signers, 
   poolId, 
   admin, 
horizonUrl?): Promise<string>
```

Build a submittable remove_pool_admin transaction with the first signer as
the proper source account.

#### Parameters

##### signers

`string`[]

Array of Stellar public keys of the admins authorizing the change.

##### poolId

`string`

The ID of the pool.

##### admin

`string`

The Stellar public key of the admin to remove.

##### horizonUrl?

`string`

Optional Horizon URL to use. Defaults based on the network passphrase.

#### Returns

`Promise`\<`string`\>

The base64-encoded transaction envelope XDR ready for wallet signing.

***

### prepareRevealPostTx()

```ts
prepareRevealPostTx(
   author, 
   postId, 
   content, 
horizonUrl?): Promise<string>
```

Build a submittable reveal_post transaction.

#### Parameters

##### author

`string`

##### postId

`number` | `bigint`

##### content

`string`

##### horizonUrl?

`string`

#### Returns

`Promise`\<`string`\>

***

### prepareSetProfileTx()

```ts
prepareSetProfileTx(
   user, 
   username, 
   creatorToken, 
horizonUrl?): Promise<string>
```

Build a submittable set_profile transaction with the caller as the proper
source account.

#### Parameters

##### user

`string`

The Stellar public key of the profile owner.

##### username

`string`

The new username.

##### creatorToken

`string`

The SEP-41 creator token contract address.

##### horizonUrl?

`string`

Optional Horizon URL to use. Defaults based on the network passphrase.

#### Returns

`Promise`\<`string`\>

The base64-encoded transaction envelope XDR ready for wallet signing.

***

### prepareTipTx()

```ts
prepareTipTx(
   tipper, 
   postId, 
   token, 
   amount, 
horizonUrl?): Promise<string>
```

Build a submittable tip transaction with the caller as the proper source account.

#### Parameters

##### tipper

`string`

The Stellar public key of the user sending the tip.

##### postId

The ID of the post whose author will receive the tip.

`number` | `bigint`

##### token

`string`

The tip token — a Soroban contract address (C...).

##### amount

The tip amount in stroops.

`number` | `bigint`

##### horizonUrl?

`string`

Optional Horizon URL to use. Defaults based on the network passphrase.

#### Returns

`Promise`\<`string`\>

The base64-encoded transaction envelope XDR ready for wallet signing.

***

### prepareTransaction()

```ts
prepareTransaction(
   method, 
   sourceAccount, ...
args): Promise<Transaction<Memo<MemoType>, Operation[]>>
```

Prepare a transaction for signing by simulating it with a temp keypair, then
building the real tx for sourceAccount with injected fees and footprint.
The operation is built independently for each transaction to avoid XDR state sharing.

#### Parameters

##### method

`string`

The contract method to invoke.

##### sourceAccount

`Account`

The actual Stellar account that will sign and execute the transaction.

##### args

...`ScVal`[]

The arguments to pass to the method, encoded as `xdr.ScVal`.

#### Returns

`Promise`\<`Transaction`\<`Memo`\<`MemoType`\>, `Operation`[]\>\>

The prepared, unsigned `Transaction` ready for authorization.

#### Throws

If preparing the transaction fails during simulation.

#### See

[Stellar Transactions Docs](https://developers.stellar.org/docs/learn/fundamentals/transactions)

#### Example

```ts
import { Account, nativeToScVal } from "@stellar/stellar-sdk";

const sourceAccount = new Account("GBFOY...", "1234567890");
try {
  const tx = await client.prepareTransaction(
    "create_post",
    sourceAccount,
    nativeToScVal("GBFOY...", { type: "address" }),
    nativeToScVal("Hello World")
  );
  console.log("Prepared transaction XDR:", tx.toEnvelope().toXDR("base64"));
} catch (error) {
  console.error("Failed to prepare transaction:", error.message);
}
```

***

### prepareUnblockUserTx()

```ts
prepareUnblockUserTx(
   blocker, 
   blocked, 
horizonUrl?): Promise<string>
```

Build a submittable unblock_user transaction with the caller as the proper
source account.

#### Parameters

##### blocker

`string`

The Stellar public key of the user who created the block.

##### blocked

`string`

The Stellar public key of the user being unblocked.

##### horizonUrl?

`string`

Optional Horizon URL to use. Defaults based on the network passphrase.

#### Returns

`Promise`\<`string`\>

The base64-encoded transaction envelope XDR ready for wallet signing.

***

### prepareUnfollowTx()

```ts
prepareUnfollowTx(
   follower, 
   followee, 
horizonUrl?): Promise<string>
```

Build a submittable unfollow transaction with the caller as the proper source account.

#### Parameters

##### follower

`string`

The Stellar public key of the follower.

##### followee

`string`

The Stellar public key of the user to unfollow.

##### horizonUrl?

`string`

Optional Horizon URL to use. Defaults based on the network passphrase.

#### Returns

`Promise`\<`string`\>

The base64-encoded transaction envelope XDR ready for wallet signing.

***

### prepareUpdatePoolThresholdTx()

```ts
prepareUpdatePoolThresholdTx(
   signers, 
   poolId, 
   threshold, 
horizonUrl?): Promise<string>
```

Build a submittable update_pool_threshold transaction with the first signer
as the proper source account.

#### Parameters

##### signers

`string`[]

Array of Stellar public keys of the admins authorizing the change.

##### poolId

`string`

The ID of the pool.

##### threshold

The new signing threshold.

`number` | `bigint`

##### horizonUrl?

`string`

Optional Horizon URL to use. Defaults based on the network passphrase.

#### Returns

`Promise`\<`string`\>

The base64-encoded transaction envelope XDR ready for wallet signing.

***

### publishDmKey()

```ts
publishDmKey(user, x25519PubKey): string
```

Publish a user's X25519 public key for encrypted direct messages.

#### Parameters

##### user

`string`

The Stellar public key of the user.

##### x25519PubKey

`Uint8Array`

The 32-byte X25519 public key.

#### Returns

`string`

The base64-encoded XDR of the transaction operation.

#### Throws

If the public key is not exactly 32 bytes.

#### Example

```ts
import { box } from "tweetnacl";

const keypair = box.keyPair();
const txOp = client.publishDmKey("GBFOY...", keypair.publicKey);
console.log("Operation XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.publishDmKey
```

***

### registerOracle()

```ts
registerOracle(admin, oracle): string
```

Contract entrypoint: `register_oracle`.
SDK method: `registerOracle`.

#### Parameters

##### admin

`string`

##### oracle

`string`

#### Returns

`string`

#### Inherited from

```ts
GeneratedLinkoraClient.registerOracle
```

***

### removePoolAdmin()

```ts
removePoolAdmin(
   signers, 
   poolId, 
   admin): string
```

Remove an admin from a pool.

#### Parameters

##### signers

`string`[]

Array of Stellar public keys of the admins authorizing the removal.

##### poolId

`string`

The ID of the pool.

##### admin

`string`

The Stellar public key of the admin to remove.

#### Returns

`string`

The base64-encoded XDR of the transaction operation.

#### Example

```ts
const txOp = client.removePoolAdmin(["GBFOY...", "GCO23..."], "my-pool-1", "GDX...");
console.log("Remove Admin Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.removePoolAdmin
```

***

### reportPost()

```ts
reportPost(
   reporter, 
   post_id, 
   reason): string
```

Contract entrypoint: `report_post`.
SDK method: `reportPost`.

#### Parameters

##### reporter

`string`

##### post\_id

`bigint`

##### reason

`string`

#### Returns

`string`

#### Inherited from

```ts
GeneratedLinkoraClient.reportPost
```

***

### revealPost()

```ts
revealPost(
   author, 
   post_id, 
content): Promise<void>
```

Contract entrypoint: `reveal_post`.
SDK method: `revealPost`.

#### Parameters

##### author

`string`

##### post\_id

`bigint`

##### content

`string`

#### Returns

`Promise`\<`void`\>

#### Inherited from

```ts
GeneratedLinkoraClient.revealPost
```

***

### reviewReport()

```ts
reviewReport(
   admin, 
   report_id, 
   decision): string
```

Contract entrypoint: `review_report`.
SDK method: `reviewReport`.

#### Parameters

##### admin

`string`

##### report\_id

`bigint`

##### decision

`boolean`

#### Returns

`string`

#### Inherited from

```ts
GeneratedLinkoraClient.reviewReport
```

***

### setFee()

```ts
setFee(feeBps): string
```

Set the protocol fee in basis points (admin only).

#### Parameters

##### feeBps

The new fee in basis points (e.g., 100 = 1%).

`number` | `bigint`

#### Returns

`string`

The base64-encoded XDR of the transaction operation.

#### Example

```ts
const txOp = client.setFee(150n); // 1.5%
console.log("Set Fee Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.setFee
```

***

### setProfile()

```ts
setProfile(
   user, 
   username, 
   creatorToken): string
```

Set or update a user's profile and link it to their creator token.

#### Parameters

##### user

`string`

The Stellar public key of the user.

##### username

`string`

The desired username.

##### creatorToken

`string`

The user's creator token — a Soroban contract address (C...).

#### Returns

`string`

The base64-encoded XDR of the transaction operation.

#### Example

```ts
const txOp = client.setProfile("GBFOY...", "alice", "CABC123...");
console.log("Set Profile Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.setProfile
```

***

### setProfileWithNewToken()

```ts
setProfileWithNewToken(params, sourceAccount?): Promise<[string, string]>
```

Build two sequential transaction XDRs that together deploy a creator token
and set the user's profile with the new token address.

Requires `tokenFactoryId` to be set in `ClientConfig`.

#### Parameters

##### params

[`SetProfileWithNewTokenParams`](../interfaces/SetProfileWithNewTokenParams.md)

The parameters for setting the profile and deploying the token.

##### sourceAccount?

`Account`

#### Returns

`Promise`\<\[`string`, `string`\]\>

A tuple of `[deployTxXdr, setProfileTxXdr]`.

#### Throws

If `tokenFactoryId` is not configured.

#### Example

```ts
const [deployOp, profileOp] = client.setProfileWithNewToken({
  user: "GBFOY...",
  username: "alice",
  tokenParams: {
    name: "Alice Token",
    symbol: "ALC",
    decimals: 7,
    initialSupply: 1000000n
  }
});
console.log("Deploy Op:", deployOp, "Profile Op:", profileOp);
```

***

### setRentRateBps()

```ts
setRentRateBps(admin, bps): string
```

Contract entrypoint: `set_rent_rate_bps`.
SDK method: `setRentRateBps`.

#### Parameters

##### admin

`string`

##### bps

`number`

#### Returns

`string`

#### Inherited from

```ts
GeneratedLinkoraClient.setRentRateBps
```

***

### setTipCooldownWindow()

```ts
setTipCooldownWindow(cooldownLedgers): string
```

Set the tip cooldown window in ledgers (admin only).

#### Parameters

##### cooldownLedgers

The number of ledgers before a user can tip again.

`number` | `bigint`

#### Returns

`string`

The base64-encoded XDR of the transaction operation.

#### Example

```ts
const txOp = client.setTipCooldownWindow(17280n); // Approx 1 day
console.log("Set Cooldown Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.setTipCooldownWindow
```

***

### setTreasury()

```ts
setTreasury(treasury): string
```

Set the treasury address where protocol fees are collected (admin only).

#### Parameters

##### treasury

`string`

The Stellar public key of the new treasury.

#### Returns

`string`

The base64-encoded XDR of the transaction operation.

#### Example

```ts
const txOp = client.setTreasury("GBFOY...");
console.log("Set Treasury Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.setTreasury
```

***

### simulate()

```ts
simulate(method, ...args): Promise<SimulationResult>
```

Simulate a write operation and return fee and footprint information.
Uses a fresh op factory each call to avoid XDR object reuse across transactions.

#### Parameters

##### method

`string`

The contract method to invoke.

##### args

...(`ScVal` \| `Account`)[]

The arguments to pass to the method, encoded as `xdr.ScVal`.

#### Returns

`Promise`\<`SimulationResult`\>

The simulation result, containing the resource fee and ledger footprint.

#### Throws

If the simulation fails (e.g., due to a contract trap or missing authorization).

#### See

[Stellar Simulation Docs](https://developers.stellar.org/docs/learn/smart-contract-transactions/simulate-transaction)

#### Example

```ts
import { nativeToScVal } from "@stellar/stellar-sdk";

try {
  const result = await client.simulate(
    "follow",
    nativeToScVal("GBFOY...", { type: "address" }),
    nativeToScVal("GCO23...", { type: "address" })
  );
  console.log("Estimated fee:", result.resourceFee);
} catch (error) {
  console.error("Simulation failed:", error.message);
}
```

***

### simulateDeployCreatorToken()

```ts
simulateDeployCreatorToken(params): Promise<null | string>
```

Simulate `deploy_creator_token` to determine the token address that would
be created. Does not submit a transaction.

Requires `tokenFactoryId` to be set in `ClientConfig`.

#### Parameters

##### params

[`DeployCreatorTokenParams`](../interfaces/DeployCreatorTokenParams.md)

The token deployment parameters.

#### Returns

`Promise`\<`null` \| `string`\>

The expected contract ID of the deployed token, or null if simulation fails.

#### Throws

If `tokenFactoryId` is not configured.

#### Example

```ts
const tokenAddress = await client.simulateDeployCreatorToken({
  deployer: "GBFOY...",
  name: "Alice Token",
  symbol: "ALC",
  decimals: 7,
  initialSupply: 1000000n
});
console.log("Expected token address:", tokenAddress);
```

***

### stopHealthChecks()

```ts
stopHealthChecks(): void
```

Stop the periodic health-check loop.

#### Returns

`void`

#### Example

```ts
// Clean up resources when shutting down
client.stopHealthChecks();
```

***

### submitTransaction()

```ts
submitTransaction(
   xdrOrTx, 
   signer, 
opts?): Promise<string>
```

Convenience method to sign and submit a transaction using the TransactionQueue.

#### Parameters

##### xdrOrTx

The transaction to submit (base64 XDR string or Transaction object).

`string` | `Transaction`\<`Memo`\<`MemoType`\>, `Operation`[]\>

##### signer

[`QueueSigner`](../interfaces/QueueSigner.md)

The wallet signer.

##### opts?

[`RunOptions`](../interfaces/RunOptions.md)

Optional run options.

#### Returns

`Promise`\<`string`\>

The transaction hash.

***

### tip()

```ts
tip(
   tipper, 
   postId, 
   token, 
   amount): string
```

Tip the author of a post.

#### Parameters

##### tipper

`string`

The Stellar public key of the user sending the tip.

##### postId

The ID of the post whose author will receive the tip.

`number` | `bigint`

##### token

`string`

The tip token — a Soroban contract address (C...).

##### amount

The tip amount in stroops (or smallest decimal unit).

`number` | `bigint`

#### Returns

`string`

A base64-encoded transaction XDR built with a throwaway keypair (not directly submittable).

#### Example

```ts
const txOp = client.tip("GBFOY...", 123n, "CABC123...", 50000000n);
console.log("Tip Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.tip
```

***

### unblockUser()

```ts
unblockUser(blocker, blocked): string
```

Unblock a previously blocked user.

#### Parameters

##### blocker

`string`

The Stellar public key of the user who initiated the block.

##### blocked

`string`

The Stellar public key of the blocked user.

#### Returns

`string`

The base64-encoded XDR of the transaction operation.

#### Example

```ts
const txOp = client.unblockUser("GBFOY...", "GCO23...");
console.log("Unblock Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.unblockUser
```

***

### unfollow()

```ts
unfollow(follower, followee): string
```

Unfollow a user.

#### Parameters

##### follower

`string`

The Stellar public key of the follower.

##### followee

`string`

The Stellar public key of the user to unfollow.

#### Returns

`string`

A base64-encoded transaction XDR built with a throwaway keypair (not directly submittable).

#### Example

```ts
const txOp = client.unfollow("GBFOY...", "GCO23...");
console.log("Unfollow Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.unfollow
```

***

### updatePoolThreshold()

```ts
updatePoolThreshold(
   signers, 
   poolId, 
   threshold): string
```

Update the signature threshold required for pool actions.

#### Parameters

##### signers

`string`[]

Array of Stellar public keys of the admins authorizing the change.

##### poolId

`string`

The ID of the pool.

##### threshold

The new signature threshold.

`number` | `bigint`

#### Returns

`string`

The base64-encoded XDR of the transaction operation.

#### Example

```ts
const txOp = client.updatePoolThreshold(["GBFOY...", "GCO23..."], "my-pool-1", 3n);
console.log("Update Threshold Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.updatePoolThreshold
```

***

### upgrade()

```ts
upgrade(new_wasm_hash): string
```

Contract entrypoint: `upgrade`.
SDK method: `upgrade`.

#### Parameters

##### new\_wasm\_hash

`Uint8Array`

#### Returns

`string`

#### Inherited from

```ts
GeneratedLinkoraClient.upgrade
```

***

### verifyAnalyticsAttestation()

```ts
verifyAnalyticsAttestation(
   oracleName, 
   reportCbor, 
   signature, 
   creator, 
   windowStart, 
   windowEnd): string
```

Build a transaction envelope for `verify_analytics_attestation`.

#### Parameters

##### oracleName

`string`

The name of the oracle symbol.

##### reportCbor

`Uint8Array`

The CBOR-encoded report bytes.

##### signature

`Uint8Array`

The cryptographic signature of the report.

##### creator

`string`

The Stellar public key of the creator.

##### windowStart

The start timestamp of the window.

`number` | `bigint`

##### windowEnd

The end timestamp of the window.

`number` | `bigint`

#### Returns

`string`

The base64-encoded XDR of the transaction operation.

#### Example

```ts
const txOp = client.verifyAnalyticsAttestation(
  "ORACLE_1",
  new Uint8Array([0xa1, 0x61, ...]),
  new Uint8Array([...]),
  "GBFOY...",
  1670000000,
  1670086400
);
console.log("Verify Attestation Op XDR:", txOp);
```

#### Overrides

```ts
GeneratedLinkoraClient.verifyAnalyticsAttestation
```

***

### verifyContractVersion()

```ts
verifyContractVersion(expectedVersion): Promise<boolean>
```

Verify that the contract version matches the expected capability version.

#### Parameters

##### expectedVersion

`string`

The required contract version.

#### Returns

`Promise`\<`boolean`\>

#### Throws

If the deployed contract version does not match.

***

### ~~withdrawFromPool()~~

```ts
withdrawFromPool(
   signers, 
   poolId, 
   amount, 
   recipient, 
   minOutOrOptions?, 
   deadlineArg?): string
```

Withdraw tokens from a pool (deprecated alias of [poolWithdraw](LinkoraClient.md#poolwithdraw)).

#### Parameters

##### signers

`string`[]

##### poolId

`string`

##### amount

`number` | `bigint`

##### recipient

`string`

##### minOutOrOptions?

`null` | `number` | `bigint` | [`PoolWithdrawOptions`](../interfaces/PoolWithdrawOptions.md)

##### deadlineArg?

`null` | `number` | `bigint`

#### Returns

`string`

#### Deprecated

Use poolWithdraw(signers, poolId, amount, recipient, { minOut, deadline }).
  Pools are multisig treasuries: a withdrawal needs the admin signers and
  the recipient, there are no shares to burn.
