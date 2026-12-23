# Mobile Developer Guide

## Testing

Run mobile tests locally from the repository root or from `apps/mobile`.

### Commands

From `apps/mobile`:

```bash
pnpm test
```

Watch mode:

```bash
pnpm test -- --watch
```

Update snapshots (Jest):

```bash
pnpm test -- -u
```

Run a single test file:

```bash
pnpm test -- EmptyState.test.tsx
```

### Notes

- The mobile package uses Jest (`jest-expo` preset) as configured in `apps/mobile/package.json`.
- Snapshot tests are stored next to tests under `__snapshots__/`.
- Use the snapshot update command only when the UI change is intentional, then review the snapshot diff before committing.
