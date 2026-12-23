# Bridge API versioning

How the mini app bridge changes over time, how an app finds out what its host
supports, and how methods are retired. The methods themselves are described in
[`BRIDGE_API.md`](./BRIDGE_API.md).

**Current version: `1.0.0`** (`BRIDGE_VERSION` in
[`apps/mobile/mini-apps/version.ts`](../../apps/mobile/mini-apps/version.ts))

## Version scheme

The bridge has one version for the whole API, in `MAJOR.MINOR.PATCH` form. It is
independent of the app, SDK and contract versions.

| Bump  | When                                                    | Examples                                                                                                                                  |
| ----- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Major | An app that works today could stop working              | Removing or renaming a method, result field or error code; adding a required param; narrowing accepted values; requiring a new permission |
| Minor | Something was added, and existing calls behave the same | A new method, an optional param, a new result field, a deprecation                                                                        |
| Patch | The contract is unchanged                               | Bug fixes, clearer error messages                                                                                                         |

Two rules follow from this:

- **Apps must ignore result fields they do not know.** Adding a field is a minor
  change.
- **Apps should branch on `error.code`, never on `error.message`.** Messages can
  change in any release.

A security fix may tighten behavior in a minor or patch release when waiting for
a major version would leave users exposed. The version history must say so.

## Query the version at runtime

`bridge.getVersion` needs no permission and shows no approval prompt.

```js
const info = await window.LinkoraBridge.call("bridge.getVersion");
// or: await window.LinkoraBridge.getVersion()
```

```json
{
  "version": "1.0.0",
  "methods": ["bridge.getVersion", "pools.list", "profile.get"],
  "deprecated": []
}
```

| Field        | Meaning                                                                                                  |
| ------------ | -------------------------------------------------------------------------------------------------------- |
| `version`    | Bridge version the host implements                                                                       |
| `methods`    | Methods this host can serve (shortened above). Calling one still requires its permission in the manifest |
| `deprecated` | Methods scheduled for removal, each as `{ method, since, removeIn, replacement? }`                       |

Hosts that embed the bridge can read the same data without a call, from
`BRIDGE_VERSION` and `DEPRECATED_BRIDGE_METHODS` in `version.ts`. Bridges made
with `createBridge` expose it as `bridge.getVersion()`.

### Negotiating features

Check `methods` for the method you need. Hosts can differ in what they register,
so this is more reliable than comparing version numbers. Compare the major
version only to detect breaking changes.

```js
async function hostSupports(method) {
  try {
    const { version, methods } = await window.LinkoraBridge.call("bridge.getVersion");
    return version.split(".")[0] === "1" && methods.includes(method);
  } catch {
    // Hosts older than 1.0.0 do not know bridge.getVersion and reject the call
    // with PermissionDenied.
    return false;
  }
}
```

If a method is missing, hide the feature or ask the user to update Linkora. The
shell injects the bridge after the page loads, so wait for
`window.LinkoraBridge` before the first call. The
[pool-stats example](../../examples/mini-apps/pool-stats/app.js) does both.

## Deprecation policy

A method, param, result field or permission is never removed without a
deprecation period.

1. **Announce (minor release).**
   - Add the method to `DEPRECATED_BRIDGE_METHODS` with `since`, `removeIn` and,
     if there is one, `replacement`. Apps see it in `bridge.getVersion`.
   - Mark it as deprecated in `BRIDGE_API.md` with a migration example. Params,
     fields and permissions are announced here and in the changelog, because
     `deprecated` lists methods only.
   - Add a `Deprecated` entry to `CHANGELOG.md`.
2. **Support.** The deprecated behavior keeps working, unchanged, for **at least
   90 days and two minor releases**, whichever is longer. New mini app
   submissions must not use it.
3. **Remove (major release).** Delete the handler and its entry in
   `DEPRECATED_BRIDGE_METHODS`, bump the major version, and add a `Removed`
   entry to `CHANGELOG.md` and the history below. Maintainers contact the
   publishers of listed apps that still use it before the release.

After removal, a call fails like any unknown method: `PermissionDenied` when the
manifest does not declare it, otherwise `MethodUnavailable`. A removed name is
never reused for different behavior.

**Emergency removal.** A method that puts funds, keys or private data at risk can
be disabled at once. It then fails with `MethodUnavailable` and disappears from
`methods`. Record the reason in the changelog and notify publishers afterwards.

## Changing the bridge: checklist

- [ ] `BRIDGE_VERSION` is bumped according to the table above
- [ ] `BRIDGE_API.md` and the version history below are updated
- [ ] New permissions are in `permissions.ts`, `manifest.schema.json` and the SDK's `validateManifest.ts`
- [ ] Methods that sign, spend or publish are in `APPROVAL_REQUIRED`
- [ ] Tests in `apps/mobile/mini-apps/__tests__/bridge.test.ts` cover the change
- [ ] `CHANGELOG.md` has an entry

## Version history

| Version | Changes                                                                                                                                                                 |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `1.0.0` | First versioned release. Covers all methods that existed before versioning, and adds `bridge.getVersion` and `pools.list`. Hosts without `bridge.getVersion` predate it |
