# Pool Stats Mini App

Lists Linkora community pools with their member count, balance and withdrawal
approval threshold. All data comes from the Linkora bridge; the app makes no
network requests of its own.

## Permissions

- `pools.list`: read public pool statistics

`bridge.getVersion` is also called, to check that the host supports
`pools.list`. It needs no permission.

## Preview in a browser

From the repository root:

```bash
python3 -m http.server 8080 --directory examples/mini-apps/pool-stats
```

Then open one of:

- `http://localhost:8080/?preview=sample` for sample pools, with a second page
- `http://localhost:8080/?preview=empty` for the empty state

`preview-bridge.js` stands in for the shell. Without the `preview` parameter it
does nothing, and the app asks to be opened inside Linkora.

## Run inside the Linkora shell

1. Start PostgreSQL, apply the migrations and start the indexer. See
   [`docs/GETTING_STARTED.md`](../../../docs/GETTING_STARTED.md).
2. Serve this directory with the command above.
3. Add a temporary entry to `AVAILABLE_APPS` in
   `apps/mobile/mini-apps/store.ts`. Do not commit it.

   ```ts
   {
     id: "pool-stats",
     name: "Pool Stats",
     description: "Browse community pools.",
     icon: "",
     entry: "http://<your-lan-ip>:8080/index.html",
     permissions: ["pools.list"],
   },
   ```

4. Start the mobile app with the indexer address:

   ```bash
   EXPO_PUBLIC_LOCAL_DEV=1 EXPO_PUBLIC_INDEXER_URL=http://<your-lan-ip>:3000 \
     pnpm --filter @linkora/mobile dev
   ```

   Use the port the indexer listens on (`PORT`, 3000 by default).
   `EXPO_PUBLIC_LOCAL_DEV=1` allows plain HTTP during local development.

5. Open **Mini Apps**, install **Pool Stats** and launch it.

## States

| State           | What the app shows                                              |
| --------------- | --------------------------------------------------------------- |
| Pools available | One card per pool, with **Load more** when there is a next page |
| No pools        | "No pools yet"                                                  |
| Request failed  | The error message; pools already loaded stay on screen          |
| Host too old    | "Update Linkora to see pool statistics."                        |

Balances are shown with seven decimals, the Stellar asset default. The member
count reads "Unknown" when the indexer does not report one.
