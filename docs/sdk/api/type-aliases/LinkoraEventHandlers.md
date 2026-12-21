# Type Alias: LinkoraEventHandlers

```ts
type LinkoraEventHandlers = { [T in LinkoraEvent["type"]]?: (event: Extract<LinkoraEvent, { type: T }>) => void | Promise<void> };
```

Map of event `type` to a handler that receives the matching narrowed [LinkoraEvent](LinkoraEvent.md).
