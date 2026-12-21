import * as Crypto from 'expo-crypto';
import { supabase } from '../lib/supabase';
import type { TelemetryPackage, TelemetryReading } from './TelemetryService';

// Stage 2-4 of the Ground Truth Dividend pipeline (capture is TelemetryService;
// GroundStamp verification is a separate, not-yet-connected stage -- see
// supabase/functions/verify-report/index.ts). This packages the raw capture
// into the structured shape data buyers/verifiers need, then produces a
// genuinely separate anonymized copy -- the website/app consent copy has
// always said "anonymized sensor telemetry," but until this pipeline existed
// the raw package was uploaded unmodified. This closes that gap for real.

export type GpsPoint = { lat: number; lng: number; timestamp: number };

export type FullTelemetryPackage = {
  report_id: string;
  device_metadata: { model: string | null; os: string | null; camera: 'front' | 'back'; resolution: string };
  recording_window: { start_utc: string | null; end_utc: string | null; duration_seconds: number; timezone: string };
  readings: TelemetryReading[];
  environmental: {
    initial_gps: { lat: number; lng: number; accuracy: number | null } | null;
    gps_path: GpsPoint[];
    altitude_range: { min: number; max: number } | null;
    pressure_range: { min: number; max: number; avg: number } | null;
    motion_summary: {
      avg_acceleration: number;
      peak_acceleration: number;
      is_handheld_or_mounted: 'handheld' | 'mounted' | 'unknown';
      avg_angular_velocity: number;
      peak_angular_velocity: number;
    };
    activity: 'stationary' | 'walking' | 'driving' | 'unknown';
  };
  consent: { telemetry_data_use: boolean; consent_timestamp: string };
};

// The sellable copy drops the raw per-second readings stream entirely, not
// just the GPS precision -- a full accelerometer/gyroscope trace is itself a
// re-identifying signature even with coarsened location, so "anonymized"
// means "the aggregate rollup only," not "the same data with rounder
// numbers." Full-precision readings live only in the raw copy, which is
// never sold (see TELEMETRY_SCHEMA.md).
export type AnonymizedTelemetryPackage = {
  user_id_hash: string;
  device_metadata: FullTelemetryPackage['device_metadata'];
  recording_window: FullTelemetryPackage['recording_window'];
  reading_count: number;
  environmental: {
    initial_gps: { lat: number; lng: number } | null; // rounded to ~110m
    gps_path: { lat: number; lng: number; timestamp: number }[]; // rounded
    altitude_range: { min: number; max: number } | null;
    pressure_range: FullTelemetryPackage['environmental']['pressure_range'];
    motion_summary: FullTelemetryPackage['environmental']['motion_summary'];
    activity: FullTelemetryPackage['environmental']['activity'];
  };
  consent: FullTelemetryPackage['consent'];
};

function accelMagnitude(r: TelemetryReading): number | null {
  const a = r.accelerometer.value;
  if (!a) return null;
  return Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
}

function gyroMagnitude(r: TelemetryReading): number | null {
  const g = r.gyroscope.value;
  if (!g) return null;
  return Math.sqrt(g.x * g.x + g.y * g.y + g.z * g.z);
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function computeEnvironmental(readings: TelemetryReading[]): FullTelemetryPackage['environmental'] {
  const gpsPath: GpsPoint[] = [];
  let altMin: number | null = null;
  let altMax: number | null = null;
  const magnitudes: number[] = [];
  const gyroMagnitudes: number[] = [];
  const pressures: number[] = [];
  const speeds: number[] = [];

  for (const r of readings) {
    const pos = r.gps.position.value;
    if (pos) gpsPath.push({ lat: pos.latitude, lng: pos.longitude, timestamp: r.timestamp });
    const alt = r.gps.altitude.value;
    if (alt != null) {
      altMin = altMin == null ? alt : Math.min(altMin, alt);
      altMax = altMax == null ? alt : Math.max(altMax, alt);
    }
    const mag = accelMagnitude(r);
    if (mag != null) magnitudes.push(mag);
    const gyroMag = gyroMagnitude(r);
    if (gyroMag != null) gyroMagnitudes.push(gyroMag);
    if (r.barometer.value != null) pressures.push(r.barometer.value);
    if (r.gps.speed.value != null && r.gps.speed.value >= 0) speeds.push(r.gps.speed.value);
  }

  const first = readings.find((r) => r.gps.position.value != null);
  const initialGps = first?.gps.position.value
    ? { lat: first.gps.position.value.latitude, lng: first.gps.position.value.longitude, accuracy: first.gps.position.accuracy }
    : null;

  const avgAccel = magnitudes.length ? magnitudes.reduce((a, b) => a + b, 0) / magnitudes.length : 0;
  const peakAccel = magnitudes.length ? Math.max(...magnitudes) : 0;
  // A phone resting in a mount/dash holder reads very close to a steady 1g
  // (gravity only); handheld footage has visibly more variance around that.
  // This is a coarse heuristic for a sellable data field, not a safety check.
  const variance = magnitudes.length
    ? magnitudes.reduce((sum, m) => sum + (m - avgAccel) ** 2, 0) / magnitudes.length
    : 0;
  const isHandheldOrMounted: 'handheld' | 'mounted' | 'unknown' = magnitudes.length < 5 ? 'unknown' : variance > 0.02 ? 'handheld' : 'mounted';

  const avgGyro = gyroMagnitudes.length ? gyroMagnitudes.reduce((a, b) => a + b, 0) / gyroMagnitudes.length : 0;
  const peakGyro = gyroMagnitudes.length ? Math.max(...gyroMagnitudes) : 0;

  // Coarse speed-based read off the OS's own GPS speed field -- not a
  // trained classifier, just enough signal to make "Motion Analytics"
  // mean something. Thresholds are walking-pace vs. vehicle-pace in m/s.
  const avgSpeed = speeds.length ? speeds.reduce((a, b) => a + b, 0) / speeds.length : null;
  const activity: 'stationary' | 'walking' | 'driving' | 'unknown' =
    avgSpeed == null || speeds.length < 5 ? 'unknown' : avgSpeed < 0.5 ? 'stationary' : avgSpeed < 2.5 ? 'walking' : 'driving';

  return {
    initial_gps: initialGps,
    gps_path: gpsPath,
    altitude_range: altMin != null && altMax != null ? { min: altMin, max: altMax } : null,
    pressure_range: pressures.length
      ? { min: Math.min(...pressures), max: Math.max(...pressures), avg: pressures.reduce((a, b) => a + b, 0) / pressures.length }
      : null,
    motion_summary: {
      avg_acceleration: avgAccel,
      peak_acceleration: peakAccel,
      is_handheld_or_mounted: isHandheldOrMounted,
      avg_angular_velocity: avgGyro,
      peak_angular_velocity: peakGyro,
    },
    activity,
  };
}

export function buildFullPackage(
  pkg: TelemetryPackage,
  reportId: string,
  consentGiven: boolean,
  consentTimestamp: string
): FullTelemetryPackage {
  const start = pkg.metadata.recording_start_utc;
  const end = pkg.metadata.recording_end_utc;
  const durationSeconds = start && end ? Math.max(0, (new Date(end).getTime() - new Date(start).getTime()) / 1000) : pkg.readings.length;

  return {
    report_id: reportId,
    device_metadata: {
      model: pkg.metadata.device_model,
      os: pkg.metadata.os_version,
      camera: pkg.metadata.camera_facing,
      resolution: pkg.metadata.resolution,
    },
    recording_window: { start_utc: start, end_utc: end, duration_seconds: durationSeconds, timezone: pkg.metadata.timezone },
    readings: pkg.readings,
    environmental: computeEnvironmental(pkg.readings),
    consent: { telemetry_data_use: consentGiven, consent_timestamp: consentTimestamp },
  };
}

export async function anonymize(full: FullTelemetryPackage, userId: string): Promise<AnonymizedTelemetryPackage> {
  const userIdHash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, userId);
  return {
    user_id_hash: userIdHash,
    device_metadata: full.device_metadata,
    recording_window: full.recording_window,
    reading_count: full.readings.length,
    environmental: {
      initial_gps: full.environmental.initial_gps ? { lat: round3(full.environmental.initial_gps.lat), lng: round3(full.environmental.initial_gps.lng) } : null,
      gps_path: full.environmental.gps_path.map((p) => ({ lat: round3(p.lat), lng: round3(p.lng), timestamp: p.timestamp })),
      altitude_range: full.environmental.altitude_range,
      pressure_range: full.environmental.pressure_range,
      motion_summary: full.environmental.motion_summary,
      activity: full.environmental.activity,
    },
    consent: full.consent,
  };
}

// GPS fix rate as a crude 0-100 "how usable is this for verification" score
// -- a real buyer/GroundStamp scoring model doesn't exist yet, this is just
// enough signal to sort/filter packages once that work starts.
export function gpsQualityScore(readings: TelemetryReading[]): number {
  if (!readings.length) return 0;
  const withFix = readings.filter((r) => r.gps.position.value != null);
  if (!withFix.length) return 0;
  const avgAccuracy = withFix.reduce((sum, r) => sum + (r.gps.position.accuracy ?? 50), 0) / withFix.length;
  const fixRate = withFix.length / readings.length;
  const accuracyScore = Math.max(0, Math.min(1, 1 - avgAccuracy / 50));
  return Math.round((fixRate * 0.6 + accuracyScore * 0.4) * 100);
}

// Uploads both copies and records the telemetry_packages ledger row. Caller
// already decided consent was given and this is a live_camera capture --
// this function assumes both, it doesn't re-check them.
export async function packageAndUpload(
  pkg: TelemetryPackage,
  reportId: string,
  userId: string,
  consentTimestamp: string
): Promise<void> {
  const full = buildFullPackage(pkg, reportId, true, consentTimestamp);
  const anonymized = await anonymize(full, userId);

  const rawPath = `${userId}/${reportId}.json`;
  const anonPath = `${userId}/${reportId}.json`;

  await supabase.storage.from('telemetry-raw').upload(rawPath, JSON.stringify(full), { contentType: 'application/json', upsert: true });
  await supabase.storage.from('telemetry-anonymized').upload(anonPath, JSON.stringify(anonymized), { contentType: 'application/json', upsert: true });

  await supabase.from('telemetry_packages').insert({
    report_id: reportId,
    user_id: userId,
    raw_storage_path: rawPath,
    anonymized_storage_path: anonPath,
    consent_given: true,
    reading_count: pkg.readings.length,
    duration_seconds: full.recording_window.duration_seconds,
    gps_quality_score: gpsQualityScore(pkg.readings),
  });
}
