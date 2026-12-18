import * as Location from 'expo-location';
import { Accelerometer, Barometer, Gyroscope, Magnetometer } from 'expo-sensors';
import * as Device from 'expo-device';
import * as Network from 'expo-network';
import * as Localization from 'expo-localization';
import type { EventSubscription } from 'expo-modules-core';

// Every sensor field is a {value, accuracy} pair -- this is a locked decision
// (project_vozit_open_items.md, confirmed 2026-12-18): the accuracy/confidence
// figure is itself a salable part of the Ground Truth Dividend data product.
// GPS genuinely has accuracy figures from the OS (horizontal + altitude).
// Accelerometer/gyroscope/magnetometer/barometer do not -- expo-sensors'
// measurement types carry no per-reading confidence on either platform
// (checked the installed package's own type definitions directly) -- so
// those report accuracy: null rather than a fabricated number.
//
// accuracy: null means "not exposed by the OS sensor API for this sensor
// type" -- a schema-level fact true of every reading from these four
// sensors, not a per-reading sensor failure or dropped packet (a dropped
// reading is absent from the array entirely, not present with a null
// accuracy). Full field-by-field semantics for data buyers doing technical
// diligence: ../../TELEMETRY_SCHEMA.md.
export type Measured<T> = { value: T; accuracy: number | null };

export type TelemetryReading = {
  timestamp: number; // unix ms
  gps: {
    position: Measured<{ latitude: number; longitude: number } | null>; // accuracy: horizontal accuracy, meters
    altitude: Measured<number | null>; // accuracy: altitude accuracy, meters
    speed: Measured<number | null>; // accuracy: null, not exposed by the OS here
  };
  accelerometer: Measured<{ x: number; y: number; z: number } | null>;
  gyroscope: Measured<{ x: number; y: number; z: number } | null>;
  magnetometer: Measured<{ x: number; y: number; z: number } | null>;
  barometer: Measured<number | null>; // value: pressure in hPa, or null if the sensor isn't available on this device
};

export type DeviceMetadata = {
  device_model: string | null;
  os_version: string | null;
  camera_facing: 'front' | 'back';
  resolution: string;
  recording_start_utc: string;
  recording_end_utc: string | null;
  timezone: string;
  locale: string | null;
  network_type: string | null;
};

// Explicit, not inferred from an empty `readings` array -- a live recording
// that legitimately captured zero readings (sensor failure, permissions
// revoked mid-recording) would otherwise be indistinguishable from a gallery
// import. This also drives moderation routing and keeps gallery imports out
// of the Ground Truth Dividend licensing pool once those exist -- see
// TELEMETRY_SCHEMA.md.
export type CaptureSource = 'live_camera' | 'gallery_import';

export type TelemetryPackage = {
  capture_source: CaptureSource;
  readings: TelemetryReading[];
  metadata: DeviceMetadata;
};

const SNAPSHOT_INTERVAL_MS = 1000;

export class TelemetryService {
  private readings: TelemetryReading[] = [];
  private metadata: DeviceMetadata | null = null;
  private snapshotTimer: ReturnType<typeof setInterval> | null = null;
  private locationSubscription: Location.LocationSubscription | null = null;
  private sensorSubscriptions: EventSubscription[] = [];
  private barometerAvailable = false;

  private latestGps: Location.LocationObject | null = null;
  private latestAccel: { x: number; y: number; z: number } | null = null;
  private latestGyro: { x: number; y: number; z: number } | null = null;
  private latestMag: { x: number; y: number; z: number } | null = null;
  private latestBarometerPressure: number | null = null;

  async start(options: { cameraFacing: 'front' | 'back'; resolution: string }): Promise<void> {
    this.readings = [];
    this.barometerAvailable = await Barometer.isAvailableAsync().catch(() => false);

    const [networkState, locales] = await Promise.all([
      Network.getNetworkStateAsync().catch(() => null),
      Promise.resolve(Localization.getLocales()),
    ]);

    this.metadata = {
      device_model: Device.modelName,
      os_version: Device.osVersion,
      camera_facing: options.cameraFacing,
      resolution: options.resolution,
      recording_start_utc: new Date().toISOString(),
      recording_end_utc: null,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      locale: locales[0]?.languageTag ?? null,
      network_type: networkState?.type ?? null,
    };

    Accelerometer.setUpdateInterval(SNAPSHOT_INTERVAL_MS);
    Gyroscope.setUpdateInterval(SNAPSHOT_INTERVAL_MS);
    Magnetometer.setUpdateInterval(SNAPSHOT_INTERVAL_MS);
    if (this.barometerAvailable) Barometer.setUpdateInterval(SNAPSHOT_INTERVAL_MS);

    this.sensorSubscriptions = [
      Accelerometer.addListener((m) => (this.latestAccel = { x: m.x, y: m.y, z: m.z })),
      Gyroscope.addListener((m) => (this.latestGyro = { x: m.x, y: m.y, z: m.z })),
      Magnetometer.addListener((m) => (this.latestMag = { x: m.x, y: m.y, z: m.z })),
    ];
    if (this.barometerAvailable) {
      this.sensorSubscriptions.push(Barometer.addListener((m) => (this.latestBarometerPressure = m.pressure)));
    }

    this.locationSubscription = await Location.watchPositionAsync(
      { accuracy: Location.Accuracy.BestForNavigation, timeInterval: SNAPSHOT_INTERVAL_MS, distanceInterval: 0 },
      (loc) => (this.latestGps = loc)
    );

    this.snapshotTimer = setInterval(() => this.takeSnapshot(), SNAPSHOT_INTERVAL_MS);
  }

  private takeSnapshot() {
    const gps = this.latestGps;
    this.readings.push({
      timestamp: Date.now(),
      gps: {
        position: gps
          ? { value: { latitude: gps.coords.latitude, longitude: gps.coords.longitude }, accuracy: gps.coords.accuracy }
          : { value: null, accuracy: null },
        altitude: gps
          ? { value: gps.coords.altitude, accuracy: gps.coords.altitudeAccuracy }
          : { value: null, accuracy: null },
        speed: gps ? { value: gps.coords.speed, accuracy: null } : { value: null, accuracy: null },
      },
      accelerometer: { value: this.latestAccel, accuracy: null },
      gyroscope: { value: this.latestGyro, accuracy: null },
      magnetometer: { value: this.latestMag, accuracy: null },
      barometer: { value: this.latestBarometerPressure, accuracy: null },
    });
  }

  async stop(): Promise<TelemetryPackage> {
    if (this.snapshotTimer) clearInterval(this.snapshotTimer);
    this.snapshotTimer = null;

    this.locationSubscription?.remove();
    this.locationSubscription = null;
    this.sensorSubscriptions.forEach((sub) => sub.remove());
    this.sensorSubscriptions = [];

    if (this.metadata) this.metadata.recording_end_utc = new Date().toISOString();

    const pkg: TelemetryPackage = {
      capture_source: 'live_camera',
      readings: this.readings,
      metadata: this.metadata as DeviceMetadata,
    };
    this.readings = [];
    this.metadata = null;
    return pkg;
  }

  hasGpsFix(): boolean {
    return this.latestGps != null;
  }
}

export const telemetryService = new TelemetryService();
