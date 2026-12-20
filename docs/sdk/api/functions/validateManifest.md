# Function: validateManifest()

```ts
function validateManifest(manifest): MiniAppManifest
```

Validate an untrusted value against the mini-app manifest JSON schema.

## Parameters

### manifest

`unknown`

The value to validate (e.g. parsed JSON).

## Returns

[`MiniAppManifest`](../interfaces/MiniAppManifest.md)

The value typed as a [MiniAppManifest](../interfaces/MiniAppManifest.md).

## Throws

If the value does not match the schema.
