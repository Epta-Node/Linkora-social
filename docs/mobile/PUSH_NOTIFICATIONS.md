# Mobile Push Notifications

The mobile app can ask for notification permission, read the device's Expo push
token and register it with the indexer. All of this is behind a feature flag and
is **off by default** until the server side below is ready.

## Feature flag

Set `EXPO_PUBLIC_PUSH_NOTIFICATIONS=1` in the EAS environment (or your local
`.env`) and rebuild. Any other value, or no value, turns the whole path off: no
permission prompt, no Android channel, no push token, no notification listeners
and no requests.

## What the app does

When a wallet connects and the flag is on, the app:

1. Creates the `default` notification channel (Android only). Android 13 and
   later do not show the permission prompt until a channel exists.
2. Asks for permission, unless it is already granted or the system will no
   longer show the prompt.
3. Reads the Expo push token and registers it for the connected address.
4. Saves the accepted registration in secure storage. Later launches skip the
   request while the address and token are unchanged, and register again after
   seven days.

A registration is saved only after a successful response, so a rejected or
failed one is tried again on the next launch. Disconnecting the wallet
deregisters this device only.

## Server contract

### Register and deregister

| Method | Path                            | Body                           | Success |
| ------ | ------------------------------- | ------------------------------ | ------- |
| `POST` | `/api/notifications/register`   | `{ address, token, platform }` | `204`   |
| `POST` | `/api/notifications/deregister` | `{ address, token }`           | `204`   |

- `address` is the Stellar address of the connected wallet.
- `token` is an Expo push token, such as `ExponentPushToken[...]`.
- `platform` is `ios` or `android`.
- Registering the same address and token again must succeed.
- Deregistering must remove only the given token, never the user's other devices.

**Before turning the flag on:** the indexer requires a `StellarSig`
authorization header on both endpoints, and the app does not send one yet. The
WalletConnect session can only sign transactions, not messages. Until one side
changes, the indexer answers `401` and no device is registered.

### Sending

Send through the Expo push API. The app reads `data` when the user taps the
notification:

```json
{
  "to": "ExponentPushToken[...]",
  "title": "Tip received",
  "body": "You received a tip on post 42",
  "sound": "default",
  "data": { "type": "TIP_RECEIVED", "postId": "42" }
}
```

| `data.type`                                                                                        | Field used to open a screen | Opens       |
| -------------------------------------------------------------------------------------------------- | --------------------------- | ----------- |
| `NEW_FOLLOWER`                                                                                     | `followerAddress`           | The profile |
| `TIP_RECEIVED`, `LIKE_RECEIVED`, `POST_REPORTED`, `REPORT_DISMISSED`, `POST_REMOVED_BY_MODERATION` | `postId`                    | The post    |
| `POOL_ACTIVITY`                                                                                    | `poolId`                    | The pool    |

- `data.deepLink` is optional and takes priority over the field above. It must be
  a link the app already supports, such as `linkora://post/42`.
- A missing, unknown or malformed target opens Explore.
- Leave out `channelId`, or set it to `default`, the only channel the app creates.
- Stop sending to a token when Expo reports `DeviceNotRegistered`.
