# VozIt! Mobile

React Native (Expo) app for VozIt!'s citizen-journalism platform — record,
verify, and submit eyewitness video reports from a phone.

## Running the app

```bash
npm install
npx expo start
```

Scan the QR code with Expo Go, or press `i` / `a` for an iOS Simulator /
Android emulator. There's no dev-build-only native code yet, so Expo Go
works for everything except push notifications (native push tokens require
a real device or a development build — `eas build --profile development`).

To produce a real bundle (what Vercel/App Store builds use under the hood):

```bash
npx expo export --platform ios
npx expo export --platform android
```

## Environment variables

**None required to run this app.** The Supabase URL and anon key are
hardcoded in `src/lib/supabase.ts`, matching the same pattern the web app
(`vozit.net`) uses in its own `src/lib/supabase.ts` — the anon key is
public-safe by design (RLS, not secrecy, is what protects data). The API
base URL (`https://vozit.net`) is hardcoded in `src/lib/api.ts`.

Everything that *does* need real secrets — Supabase service-role key, APNs/
FCM push credentials, Stripe/PayPal/Wise keys, etc. — lives server-side in
Vercel's environment variables for the web app's API routes, not in this
mobile codebase. Nothing in this app ships a secret.

## Architecture

```
mobile/
  App.tsx                 entry point: fonts, auth gate, push + offline wiring
  src/
    navigation/            React Navigation tree (see below)
    screens/                one file per screen
    services/               non-UI business logic (telemetry, push)
    contexts/AuthContext.tsx   session state, sign in/up/out
    lib/                    small shared helpers (api client, drafts, tiers)
    types/                   shared TS types
```

### Navigation

`RootNavigator` renders `AuthStack` (sign up / log in) or `MainTabs`
depending on whether a Supabase session exists. `MainTabs` is a 5-tab bottom
bar, each tab its own native stack so sub-screens (report detail, assignment
detail, payout settings, profile sub-pages) push/pop within that tab:

- **Home** → `HomeStack` (feed, report detail)
- **Assignments** → `AssignmentsStack` (list, assignment detail)
- **Record** → `RecordStack` (camera, upload/submit form) — the floating
  center tab button
- **Earnings** → `EarningsStack` (earnings, payout settings)
- **Profile** → `ProfileStack` (profile, my reports, data & privacy,
  notification preferences, edit profile)

Cross-tab navigation (e.g. "Payout Settings" from the Profile tab, or
"Record Now" from an Assignment) goes through
`(navigation.getParent() as any)?.navigate(...)` since each tab's param list
is typed independently.

Deep links use the `vozit://` custom scheme (configured in `app.json` and
`RootNavigator`'s `linking` prop) — `vozit://report/:reportId` and
`vozit://assignment/:assignmentId` open the right screen, and notification
taps route through the same mechanism. True universal links
(`https://vozit.net/report/123` opening the app) aren't wired up yet — that
needs an Apple associated-domains entitlement and new files on the web app
(`.well-known/apple-app-site-association`, Android `assetlinks.json`).

### Services

- **`TelemetryService.ts`** — captures GPS, accelerometer, gyroscope,
  magnetometer, and barometer once per second while recording. Produces a
  `TelemetryPackage` (see data flow below). Full field semantics:
  `../TELEMETRY_SCHEMA.md`.
- **`TelemetryPipeline.ts`** — packages a raw `TelemetryPackage` into the
  structured shape (device metadata, recording window, environmental
  rollups) and produces a genuinely separate, anonymized copy for eventual
  data licensing.
- **`NotificationService.ts`** — permission request, native push-token
  registration (the backend sends via raw APNs/FCM, not Expo's push relay,
  so this registers `getDevicePushTokenAsync()`, never
  `getExpoPushTokenAsync()`), and routes a tapped notification to the right
  screen based on its `data.type`.

### Offline support

A recording is saved to local disk (`pending-reports/` via
`expo-file-system`) the moment it finishes, before any network call happens.
If upload doesn't complete — no connection, app killed mid-upload — that
file survives. Two places surface it: `RecordScreen` offers to resume it the
next time the camera screen opens, and `MyReportsScreen` lists it as a
"Draft" card any time, and a root-level `NetInfo` listener
(`useOfflineUploadPrompt`) prompts "Upload now?" the moment connectivity
actually returns, regardless of which tab is open.

## Telemetry data flow (Ground Truth Dividend pipeline)

```
  CAPTURE                PACKAGE                 ANONYMIZE               UPLOAD                      (future) VERIFY & SELL
┌───────────────┐   ┌──────────────────┐   ┌───────────────────┐   ┌────────────────────────┐   ┌─────────────────────────────┐
│ TelemetryService│→│ TelemetryPipeline │→ │ TelemetryPipeline  │→│ Supabase Storage,        │→ │ GroundStamp verify (stub) → │
│ 1 reading/sec:   │ │ .buildFullPackage │  │ .anonymize():      │ │ two buckets:             │  │ data marketplace sale →    │
│ GPS, accel,      │ │ device_metadata,  │  │ round GPS to 3dp,  │ │ telemetry-raw/{id}.json  │  │ ground_truth_dividends     │
│ gyro, mag,       │ │ recording_window, │  │ hash user_id,      │ │ (full precision, never  │  │ ledger (per-user payout    │
│ barometer        │ │ environmental     │  │ drop raw per-second│ │ sold) +                  │  │ row)                       │
│                  │ │ rollup (gps_path, │  │ readings (keep     │ │ telemetry-anonymized/   │  │                             │
│                  │ │ altitude_range,   │  │ only the rollup)   │ │ {id}.json (sellable) +   │  │ NOT WIRED UP YET --        │
│                  │ │ motion_summary)   │  │                    │ │ telemetry_packages row  │  │ ground_truth_dividends has  │
└───────────────┘   └──────────────────┘   └───────────────────┘   └────────────────────────┘   │ no real buyer/sale backend  │
                                                                                                    │ yet; this is schema         │
                                                                                                    │ scaffolding only, same      │
                                                                                                    │ pattern as the push-        │
                                                                                                    │ notification credentials    │
                                                                                                    │ being inert until real      │
                                                                                                    │ APNs/FCM keys exist.        │
                                                                                                    └─────────────────────────────┘
```

Both `telemetry-raw` and `telemetry-anonymized` are private Storage buckets
(owner-only RLS) — nothing is publicly downloadable, and nothing is
automatically sold or paid out. A user can view/revoke their own telemetry
consent per-report in Profile → Data & Privacy.
