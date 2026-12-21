# Type Alias: RetryReason

```ts
type RetryReason = "error" | "rate-limited" | "circuit-open" | "exhausted";
```

Reason a retry (or terminal failure) occurred, for structured logging.
