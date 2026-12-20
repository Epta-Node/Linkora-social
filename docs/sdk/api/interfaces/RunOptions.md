# Interface: RunOptions

Options that can be passed per `run()` call to override queue-level defaults.

## Properties

### dryRun?

```ts
optional dryRun: boolean;
```

When true, each step is simulated but never submitted to the network.
Useful for fee estimation and preflight validation.
Defaults to the queue-level `dryRun` setting (false if unset).

***

### skipSimulation?

```ts
optional skipSimulation: boolean;
```

When true, skip the `simulateTransaction` call before submission.
Useful when the XDR has already been prepared / simulated upstream.
Does not affect dryRun — a dryRun always simulates.

***

### stepTimeoutMs?

```ts
optional stepTimeoutMs: number;
```

Per-step wall-clock timeout in milliseconds for this run.
Overrides the queue-level `stepTimeoutMs` when set.
