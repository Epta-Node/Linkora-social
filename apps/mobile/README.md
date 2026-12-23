# Linkora Mobile

## Required environment variables

| Variable                  | Required | Notes                                                                                                                          |
| ------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `EXPO_PUBLIC_INDEXER_URL` | Yes      | Base URL of the indexer API. Must be `https://`.                                                                               |
| `EXPO_PUBLIC_LOCAL_DEV`   | No       | Set to `1` to allow an `http://` `EXPO_PUBLIC_INDEXER_URL` for local development only. Never set this in a real build profile. |

Optional: `EXPO_PUBLIC_PUSH_NOTIFICATIONS=1` turns on push notifications, which
are off by default. See
[Mobile Push Notifications](../../docs/mobile/PUSH_NOTIFICATIONS.md) for what the
server needs first.

There is no default/fallback indexer URL. Starting the app or building without
`EXPO_PUBLIC_INDEXER_URL` set fails fast with an error naming the missing
variable, rather than silently trying `http://localhost:3001` (which only
happens to work on a simulator and never on a real device). The resolved
value is exposed as `extra.indexerUrl` in the app's resolved config (see
`app.config.js`), so `expo config` shows what a build actually resolved to.

## Builds (EAS)

`eas.json` defines three build profiles. Each publishes to the EAS channel of
the same name and reads its variables from the EAS environment of the same name
(set `EXPO_PUBLIC_INDEXER_URL` there for each one):

| Profile       | Channel       | Distribution                 | Use                             |
| ------------- | ------------- | ---------------------------- | ------------------------------- |
| `development` | `development` | internal, dev client         | local development on a device   |
| `preview`     | `preview`     | internal (Android `.apk`)    | QA; built by CI on every merge  |
| `production`  | `production`  | store, build number from EAS | App Store / Play Store releases |

```bash
pnpm dlx eas-cli build --profile preview --platform android
```

`app.config.js` takes the EAS project id and owner from `EAS_PROJECT_ID` and
`EXPO_OWNER` when they are set, so the repo does not pin one Expo account.

**CI.** `.github/workflows/mobile-eas-preview.yml` starts a `preview` build for
every merge to `main` that touches the app or the SDK (and on demand from the
Actions tab). The run summary lists each build's status, its page on expo.dev
and, once finished, the install link. It needs the `EXPO_TOKEN` secret and the
`EAS_PROJECT_ID`, `EXPO_OWNER` and `EXPO_PUBLIC_INDEXER_URL_PREVIEW` variables;
without the token it skips and says so in the summary. Android is built by
default; set `EAS_PREVIEW_PLATFORM` to `ios` or `all` once the iOS ad hoc
credentials are on EAS.

## App icon and splash screen

The images in `assets/` are drawn from the brand icon,
`docs/design/logo/linkora-icon.svg`. After changing it, run
`pnpm --filter @linkora/mobile icons` and commit the result; a test fails when
the two differ.

| Image                          | Used for                                            |
| ------------------------------ | --------------------------------------------------- |
| `icon.png`                     | iOS icon, and Android before 8.0                    |
| `icon-dark.png`                | iOS 18+ dark icon; iOS supplies the background      |
| `icon-tinted.png`              | iOS 18+ tinted icon                                 |
| `adaptive-icon.png`            | Android adaptive icon                               |
| `adaptive-icon-monochrome.png` | Android 13+ themed icon                             |
| `splash-icon.png`              | splash screen, on white in light mode, navy in dark |

Icons and the splash screen are part of the native build: they do not show in
Expo Go, and a change needs a new build. The splash screen follows the device's
light or dark setting, which is why `userInterfaceStyle` is `automatic`.

## Deep links

| Link                          | Opens                                        |
| ----------------------------- | -------------------------------------------- |
| `linkora://post/<id>`         | the post, from the indexer when not cached   |
| `linkora://profile/<address>` | the profile                                  |
| `linkora://profile/<handle>`  | the profile, after looking the handle up     |
| `linkora://pool/<id>`         | the pool                                     |
| `linkora://dm/<address>`      | the conversation                             |
| `https://linkora.social/...`  | the same paths, also on `www.linkora.social` |

`app/+native-intent.ts` checks every incoming link with `utils/deepLinks.ts`
before the router sees it. A malformed or unknown link opens the "Link not
found" screen, `app/+not-found.tsx`.

To try one on a simulator or a connected device:

```bash
npx uri-scheme open "linkora://profile/alice" --android
```

**Universal links need two values from the store accounts.** The web app serves
both association files from `apps/web/public/.well-known/`. Until the
placeholders are replaced and the web app is deployed, `https://` links open in
the browser; `linkora://` links work regardless.

- `apple-app-site-association`: replace `YOUR_APPLE_TEAM_ID` with the 10-character
  Team ID shown under Membership on <https://developer.apple.com/account>.
- `assetlinks.json`: replace `YOUR_ANDROID_SHA256_CERT_FINGERPRINT` with the
  SHA-256 fingerprint of the app signing certificate (Play Console, App
  integrity, or `eas credentials`).

Both files must stay plain JSON: a comment makes the OS reject the file.

## First-launch walkthrough

A new install opens `app/onboarding.tsx`: three slides on what Linkora is,
connecting a wallet and tipping. Finishing or skipping stores the walkthrough
version under `linkora.onboarding.completed` in AsyncStorage (see
`utils/onboarding.ts`), and later launches go straight to the feed.
**Settings → Replay the walkthrough** shows it again. To show a reworked
walkthrough to everyone once more, bump `ONBOARDING_VERSION`.

## Localization

Screen copy lives in message catalogs under `i18n/locales/`; `en.ts` is the
base catalog and defines the keys.

```tsx
const { t, plural } = useI18n();
t("pools.title"); // "Pools"
t("pools.cardLabel", { name, balance }); // "{name}, balance {balance}"
plural("explore.results", count); // "1 result" / "3 results"
```

- **Keys are typed.** `t()` only accepts keys that exist in `en.ts`, so a typo
  is a type error.
- **Missing messages** fall back to English. In development they also log a
  warning once per key, e.g.
  `[i18n] Missing message "tabs.explore" for locale "fr"; using "en".`
- **Adding a locale** changes no screen code: copy `en.ts` to `<tag>.ts`, type it
  as `Catalog`, translate the values, and add it to `catalogs` in
  `i18n/locales/index.ts`. The device language selects it, and once there is
  more than one locale, Settings shows a language picker.
