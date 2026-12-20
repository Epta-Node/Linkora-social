# Class: TransactionQueue

Ordered queue for multi-step Stellar transaction flows.

Usage:
```ts
const queue = new TransactionQueue({ signer, rpc });
queue.on("status", (e) => console.log(e.status, e.hash));
queue.enqueue(xdr1, async () => { /* rollback for step 0 */ });
queue.enqueue(xdr2);
await queue.run();

// Dry-run (simulate only, no submission):
await queue.run({ dryRun: true });
```

## Constructors

### new TransactionQueue()

```ts
new TransactionQueue(config): TransactionQueue
```

#### Parameters

##### config

[`TransactionQueueConfig`](../interfaces/TransactionQueueConfig.md)

#### Returns

[`TransactionQueue`](TransactionQueue.md)

## Accessors

### isCircuitOpen

#### Get Signature

```ts
get isCircuitOpen(): boolean
```

Current circuit-breaker state — `true` once the failure threshold is hit.

##### Returns

`boolean`

***

### submittedHashes

#### Get Signature

```ts
get submittedHashes(): readonly string[]
```

Hashes of all successfully confirmed transactions from the most recent
`run()` call, in step order. Reset at the start of each `run()`.

##### Returns

readonly `string`[]

## Methods

### enqueue()

```ts
enqueue(
   xdr, 
   rollback?, 
   stepTimeoutMs?): this
```

Add a transaction step to the queue.

#### Parameters

##### xdr

`string`

The base64-encoded transaction envelope XDR.

##### rollback?

() => `void` \| `Promise`\<`void`\>

An optional callback to run if a subsequent step in the queue fails.

##### stepTimeoutMs?

`number`

Optional per-step timeout override in milliseconds.

#### Returns

`this`

The queue instance for chaining.

#### Example

```ts
queue.enqueue(txOpXdr, async () => {
  console.log("Rolling back step 0");
}, 10_000);
```

***

### on()

```ts
on(event, listener): this
```

Register a status-change listener.

#### Parameters

##### event

`"status"`

The event name to listen for (currently only "status").

##### listener

[`TxStatusListener`](../type-aliases/TxStatusListener.md)

The callback function invoked on status changes.

#### Returns

`this`

The queue instance for chaining.

#### Example

```ts
queue.on("status", (e) => {
  console.log(`Step ${e.index} status: ${e.status}`);
  if (e.status === "failed") {
    console.error(`Error: ${e.error}`);
  }
});
```

***

### resume()

```ts
resume(opts): Promise<number>
```

Resume a queue after a host-app restart (issue #1355).

Loads the state persisted by the [QueuePersistence](../interfaces/QueuePersistence.md) adapter and
reconciles every persisted step:
- **submitted-but-unconfirmed** steps emit an explicit `unconfirmed` event
  and are then re-polled: a later on-chain success emits `confirmed`
  (recovered), a failure emits `lost`.
- **never-submitted** steps (still `pending`/`simulated` at restart) emit
  a `lost` event and are re-queued, then executed through the normal
  submission pipeline.
- already `confirmed` steps are silently recovered into
  [TransactionQueue.submittedHashes](TransactionQueue.md#submittedhashes).

Rollback callbacks cannot be persisted, so a resumed queue cannot replay
rollbacks — that is exactly why the `unconfirmed`/`lost` events exist.

#### Parameters

##### opts

[`RunOptions`](../interfaces/RunOptions.md) = `{}`

Per-call overrides applied to the remaining queued steps.

#### Returns

`Promise`\<`number`\>

The number of steps re-queued for execution.

***

### run()

```ts
run(opts): Promise<void>
```

Execute all enqueued steps in order.

For each step:
  1. Emits `pending`.
  2. Signs the XDR via the configured signer.
  3. Simulates the signed transaction via `rpc.simulateTransaction` (unless
     `skipSimulation` is true). Emits `simulated` on success.
  4. In `dryRun` mode, stops here and does not submit. Emits a `confirmed`
     event with `dryRun: true` and no hash to mark the step complete.
  5. Submits via `rpc.sendTransaction`. Emits `submitted` with the hash.
  6. Polls `rpc.getTransaction` until `SUCCESS` or failure. Emits `confirmed`.

On failure of step N, rollbacks for steps 0…N-1 are called in reverse order.

#### Parameters

##### opts

[`RunOptions`](../interfaces/RunOptions.md) = `{}`

Per-call overrides (dryRun, stepTimeoutMs, skipSimulation).

#### Returns

`Promise`\<`void`\>

#### Throws

If a transaction fails to sign.

#### Throws

If simulation fails (and skipSimulation is false).

#### Throws

If submission or confirmation fails on the network.

#### Example

```ts
// Full submit
await queue.run();

// Simulate only
await queue.run({ dryRun: true });

// With per-call step timeout
await queue.run({ stepTimeoutMs: 15_000 });
```
