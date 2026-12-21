# VozIt! Telemetry Schema

Data dictionary for the telemetry package captured alongside every VozIt! video
report. This is the raw material for the Ground Truth Dividend — anonymized
device/location data licensed to businesses verifying real-world events.

Produced by `src/services/TelemetryService.ts`. One package is captured per
recording, covering the full duration of the clip.

## Package shape

```
TelemetryPackage {
  capture_source: "live_camera" | "gallery_import"
  readings: TelemetryReading[]   // one entry per second of recording
  metadata: DeviceMetadata       // one entry per recording, not per second
}
```

## `capture_source`

Explicit field, not inferred from an empty `readings` array. A live recording
that legitimately captured zero readings (sensor failure, permissions revoked
mid-recording) would otherwise be indistinguishable from a gallery import —
these are different trust situations and need to stay distinguishable even
in that edge case.

- `"live_camera"` — recorded through the app's own camera; `readings` reflects
  whatever the sensors actually captured during the recording.
- `"gallery_import"` — an existing video picked from the device's gallery;
  `readings` is always `[]` and most of `metadata` is `null` (see "Reports
  with no telemetry" below), since the app had no access to the device's
  sensors while that video was being recorded.

Today this field only lives in the local `TelemetryPackage` JSON on the
phone — there is no `reports` table column for it yet, since the real
submit/upload backend hasn't been built. It will need its own column
(e.g. `reports.capture_source`) once that exists. This is a different concept
from the existing `reports.submission_channel` column, which records the
*intake* channel (website / app / Telegram / WhatsApp), not whether the
footage came from a live camera recording or a gallery pick — both will need
to exist side by side.

### Rules this field is meant to drive (documented now, not yet implemented)

None of the following is wired up in the app yet — no UI, no scoring, no
revenue-pool logic exists today. These are the intended rules for when that
backend work happens:

1. **Credibility and badging.** `live_camera` reports get a higher baseline
   credibility score and a "Live / Sensor-Verified" badge. `gallery_import`
   reports get a "Submitted Footage (No Live Telemetry)" label instead.
2. **Moderation routing.** `gallery_import` reports should get a lower
   initial trust score and priority human review before wider distribution,
   relative to `live_camera` reports. If the app ever extracts file/EXIF
   timestamp or GPS metadata from a gallery video's container (it does not
   today), that data must be stored as clearly-labeled "unattested metadata"
   — never merged into the `telemetry.readings` stream, since it was not
   measured live by this app's own sensors.
3. **Ground Truth Dividend eligibility.** `gallery_import` reports are
   excluded entirely from the Ground Truth Dividend telemetry licensing pool
   and its revenue share, since there's no live sensor data to license. They
   remain eligible for standard content/ad revenue share once they clear
   moderation — this exclusion is specific to the telemetry data product,
   not a penalty on the report itself.

## `Measured<T>` — the `{value, accuracy}` pair

Every sensor field in a reading is shaped as:

```
{ value: T, accuracy: number | null }
```

`accuracy` is a confidence/error figure in the same unit family as `value`
(meters for position and altitude). It is `null` under exactly one condition:
**the originating OS sensor API does not expose a per-reading accuracy value
for that sensor type at all** — a schema-level fact about the sensor, true of
every reading from that sensor on that platform, not an indication that a
particular reading glitched, dropped, or is otherwise suspect. A reading that
failed to capture is simply absent from the `readings` array; it is never
present with a null `value`.

| Field | `accuracy` ever non-null? | Notes |
|---|---|---|
| `gps.position` | Yes | Horizontal accuracy in meters, from the OS location API |
| `gps.altitude` | Yes | Vertical/altitude accuracy in meters, from the OS location API |
| `gps.speed` | No — always `null` | Neither iOS nor Android expose a speed accuracy figure through the library this app uses |
| `accelerometer` | No — always `null` | Not exposed by the OS sensor API on either platform |
| `gyroscope` | No — always `null` | Not exposed by the OS sensor API on either platform |
| `magnetometer` | No — always `null` | Not exposed by the OS sensor API on either platform |
| `barometer` | No — always `null` | Not exposed by the OS sensor API on either platform; the field itself may also be entirely absent on devices with no barometer (see below) |

## `TelemetryReading` (one per second)

| Field | Type | Units | Notes |
|---|---|---|---|
| `timestamp` | number | Unix milliseconds | Wall-clock time of this reading |
| `gps.position.value` | `{latitude, longitude}` \| `null` | decimal degrees | `null` if no GPS fix was available yet at this instant |
| `gps.position.accuracy` | number \| null | meters | Horizontal accuracy radius |
| `gps.altitude.value` | number \| null | meters | Above WGS84 reference ellipsoid |
| `gps.altitude.accuracy` | number \| null | meters | |
| `gps.speed.value` | number \| null | meters/second | Instantaneous device speed |
| `accelerometer.value` | `{x, y, z}` \| null | g (9.81 m/s²) | `null` only if no reading had arrived yet when this snapshot was taken |
| `gyroscope.value` | `{x, y, z}` \| null | radians/second | |
| `magnetometer.value` | `{x, y, z}` \| null | microteslas (μT) | Raw magnetic field strength, not a calibrated compass heading |
| `barometer.value` | number \| null | hectopascals (hPa) | `null` on devices with no barometer hardware — see `DeviceMetadata` for how to detect this ahead of time |

## `DeviceMetadata` (one per recording)

Static facts about the recording session, not repeated per-second. This is
also where any future hardware-spec context (sensor chip model, nominal
accuracy spec, etc.) belongs if it's ever added — deliberately kept out of
the per-reading stream so a static hardware fact never gets mistaken for a
live per-reading measurement.

| Field | Type | Notes |
|---|---|---|
| `device_model` | string \| null | e.g. "iPhone 15 Pro", "Pixel 8" |
| `os_version` | string \| null | e.g. "17.4", "14" |
| `camera_facing` | `"front"` \| `"back"` | |
| `resolution` | string | e.g. `"1920x1080"` |
| `recording_start_utc` | string \| null | ISO 8601. `null` only for a report submitted from an existing gallery video (see below) |
| `recording_end_utc` | string \| null | ISO 8601 |
| `timezone` | string | IANA timezone name, e.g. `"America/New_York"` |
| `locale` | string \| null | BCP 47 language tag, e.g. `"en-US"` |
| `network_type` | string \| null | `"WIFI"` \| `"CELLULAR"` \| `"NONE"` \| `"UNKNOWN"` |

Not currently captured: sensor chip model/make for the accelerometer,
gyroscope, magnetometer, or barometer. Neither iOS nor Android's JS-level
APIs expose this; it isn't a gap in this implementation so much as a
limitation of what's available without native hardware introspection.

## Reports with no telemetry

A report submitted via the gallery picker (an existing video, not one just
recorded through the app's camera) has no telemetry to attach — it wasn't
captured by this app's sensors in real time. Its package looks like:

```
{ capture_source: "gallery_import", readings: [], metadata: { recording_start_utc: null, ...the rest null/best-effort } }
```

`capture_source: "gallery_import"` is the authoritative signal that no
telemetry exists for a report — not the empty `readings` array, which on its
own is ambiguous (see `capture_source` above). How gallery imports should be
treated differently in moderation, credibility scoring, and revenue sharing
is documented under `capture_source` above; none of it is implemented yet.

## Pipeline-derived shapes (what actually gets sold)

The raw `TelemetryPackage` above never leaves the device/the private
`telemetry-raw` bucket as-is. `src/services/TelemetryPipeline.ts` derives two
further shapes from it:

- **`FullTelemetryPackage`** — the raw per-second `readings` array plus an
  `environmental` rollup computed over it (see below). Stored in the private
  `telemetry-raw` bucket. Never sold, never leaves VozIt's own backend.
- **`AnonymizedTelemetryPackage`** — the shape telemetry buyers (via the
  Ground Truth Dividend data-product pipeline) actually see. It drops the
  per-second `readings` array entirely and keeps only the `environmental`
  rollup below, with GPS fields rounded to 3 decimal places (~110m). A full
  per-second accelerometer/gyroscope trace is itself a re-identifying
  signature even with coarsened location, so "anonymized" means "the
  aggregate rollup only," never "the same per-second data with rounder
  numbers."

### `environmental` rollup (shared shape, computed once per recording)

| Field | Type | Notes |
|---|---|---|
| `initial_gps` | `{lat, lng}` (+`accuracy` in the full copy only) \| `null` | First GPS fix of the recording |
| `gps_path` | `{lat, lng, timestamp}[]` | One point per second that had a GPS fix; rounded in the anonymized copy |
| `altitude_range` | `{min, max}` \| `null` | From GPS altitude, meters |
| `pressure_range` | `{min, max, avg}` \| `null` | Barometer, hPa. `null` on devices with no barometer or zero readings |
| `motion_summary.avg_acceleration` / `.peak_acceleration` | number | g, from accelerometer magnitude |
| `motion_summary.is_handheld_or_mounted` | `"handheld"` \| `"mounted"` \| `"unknown"` | Coarse heuristic off acceleration variance, not a safety check |
| `motion_summary.avg_angular_velocity` / `.peak_angular_velocity` | number | rad/s, from gyroscope magnitude |
| `activity` | `"stationary"` \| `"walking"` \| `"driving"` \| `"unknown"` | Coarse heuristic off average GPS speed, not a trained classifier |

All of the above are aggregates over the whole recording — none of them
reconstruct a per-second trace, which is what keeps the anonymized copy
genuinely anonymized rather than just lower-resolution.
