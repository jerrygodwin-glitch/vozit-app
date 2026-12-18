# VozIt! Telemetry Schema

Data dictionary for the telemetry package captured alongside every VozIt! video
report. This is the raw material for the Ground Truth Dividend — anonymized
device/location data licensed to businesses verifying real-world events.

Produced by `src/services/TelemetryService.ts`. One package is captured per
recording, covering the full duration of the clip.

## Package shape

```
TelemetryPackage {
  readings: TelemetryReading[]   // one entry per second of recording
  metadata: DeviceMetadata       // one entry per recording, not per second
}
```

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
{ readings: [], metadata: { recording_start_utc: null, ...the rest null/best-effort } }
```

An empty `readings` array, not a missing package, is the signal that no
telemetry exists for a report. This is a known product question, not fully
resolved: whether gallery-picked reports should be flagged differently in
moderation/credibility scoring given they carry no corroborating sensor data.
