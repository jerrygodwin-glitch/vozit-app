import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";

// Shared by coarsen-for-advertising/index.ts, generate-event-impact-analysis/
// index.ts, and repackage.ts's advertising-tier branches. Keeping the
// coarsening rules and content-shape builders in one place means a
// consent-revocation repackage rebuilds the SAME privacy-safe shape the
// original packaging run produced, instead of a second, possibly-drifted
// implementation.
//
// PRIVACY MODEL (Prompt 6): advertising-tier output is always coarser than
// the standard tier's already-anonymized telemetry --
//   - GPS rounded to 2 decimal places (~1.1km), not 3 (~110m)
//   - timestamps replaced with 1-hour buckets, never exact times
//   - no motion-sensor data (accelerometer/gyroscope/magnetometer) at all
//   - no source_hash -- advertising-tier content carries no per-record
//     identifier, only aggregate counts
//   - every data point is run through the sensitive-location exclusion
//     filter before it can contribute to any advertising-tier product

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export type SensitiveExclusion = { lat: number; lng: number; radius_meters: number; category: string; label: string };

export async function loadSensitiveExclusions(supabase: SupabaseClient): Promise<SensitiveExclusion[]> {
  const { data } = await supabase.from("sensitive_location_exclusions").select("lat, lng, radius_meters, category, label");
  return (data ?? []) as SensitiveExclusion[];
}

// Returns the first matching exclusion zone, or null if the point is clear.
// Point-radius buffer, not real polygon geofencing -- see the migration
// comment on sensitive_location_exclusions for why.
export function findSensitiveMatch(lat: number, lng: number, exclusions: SensitiveExclusion[]): SensitiveExclusion | null {
  for (const ex of exclusions) {
    if (haversineMeters(lat, lng, ex.lat, ex.lng) <= ex.radius_meters) return ex;
  }
  return null;
}

// Oregon CPA bans sale of location data precise within 1,750 feet (~533m).
// 2-decimal-place rounding (~1.1km / ~3,600ft of cell width) clears that
// with real margin, and also covers Virginia/Connecticut's 2026
// geolocation-sale restrictions (narrower than Oregon's).
export function coarsenGps2dp(lat: number, lng: number): { lat: number; lng: number } {
  return { lat: Math.round(lat * 100) / 100, lng: Math.round(lng * 100) / 100 };
}

export function adGridId(lat: number, lng: number): string {
  const c = coarsenGps2dp(lat, lng);
  return `adgrid_${c.lat.toFixed(2)}_${c.lng.toFixed(2)}`;
}

// Coarser ~11km grid for event-impact analysis -- an "event's" geographic
// footprint is meant to span a neighborhood/district, not a single block.
export function eventGridId(lat: number, lng: number): string {
  const latR = Math.round(lat * 10) / 10;
  const lngR = Math.round(lng * 10) / 10;
  return `event_${latR.toFixed(1)}_${lngR.toFixed(1)}`;
}

export function hourBucket(iso: string): string {
  const d = new Date(iso);
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  const h = d.getUTCHours();
  const h2 = (h + 1) % 24;
  return `${y}-${mo}-${day}T${String(h).padStart(2, "0")}:00-${String(h2).padStart(2, "0")}:00`;
}

export type AdRecord = {
  reportId: string;
  userId: string;
  readingCount: number;
  timestampUtc: string;
  hourBucket: string;
  gridId: string;
  eventGridId: string;
  durationSeconds: number | null;
  activity: string | null;
  pressureAvg: number | null;
};

export const MIN_UNIQUE_REPORTERS = 50; // general advertising-tier aggregation floor
export const MIN_SEGMENT_REPORTERS = 100; // verified_audience_segment's own stricter floor
export const MIN_EVENT_REPORTERS = 25; // event_impact_analysis's own floor (see generate-event-impact-analysis header comment)

export function footTrafficPrice(uniqueUsers: number): number {
  return Math.min(2000, Math.max(200, Math.round(200 + (uniqueUsers - MIN_UNIQUE_REPORTERS) * 10)));
}
export function visitPatternPrice(uniqueUsers: number): number {
  return Math.min(5000, Math.max(500, Math.round(500 + (uniqueUsers - MIN_UNIQUE_REPORTERS) * 50)));
}
// Indicative licensing-equivalent estimate only -- real CPM-based DSP
// activation billing isn't built (no ad-exchange/DSP integration exists in
// this codebase). See the Prompt 6 wrap-up.
export function audienceSegmentPrice(uniqueUsers: number): number {
  return Math.min(2000, Math.max(200, Math.round(uniqueUsers * 2)));
}
export function eventImpactPrice(uniqueUsers: number): number {
  return Math.min(10000, Math.max(1000, Math.round(1000 + (uniqueUsers - MIN_EVENT_REPORTERS) * 100)));
}

const AD_COMPLIANCE_NOTE =
  "Advertising-tier output: GPS coarsened to ~1.1km, timestamps bucketed to the hour, no motion-sensor data, no per-record identifiers, every point cleared through sensitive-location exclusion. Complies with Oregon CPA, Virginia/Connecticut 2026 geolocation-sale restrictions, and FTC sensitive-location guidance.";

export function buildFootTrafficIndex(records: AdRecord[], region: string, periodStart: Date, periodEnd: Date) {
  const byDay = new Map<string, { reportCount: number; users: Set<string> }>();
  const hourDist = new Array(24).fill(0);
  const dowDist = new Array(7).fill(0); // 0=Sunday..6=Saturday (UTC, JS Date convention)

  for (const r of records) {
    const day = r.timestampUtc.slice(0, 10);
    const bucket = byDay.get(day) ?? { reportCount: 0, users: new Set<string>() };
    bucket.reportCount++;
    bucket.users.add(r.userId);
    byDay.set(day, bucket);
    const d = new Date(r.timestampUtc);
    hourDist[d.getUTCHours()]++;
    dowDist[d.getUTCDay()]++;
  }

  const dayEntries = Array.from(byDay.entries()).sort(([a], [b]) => (a < b ? -1 : 1));
  const maxCount = Math.max(1, ...dayEntries.map(([, v]) => v.reportCount));
  // Relative index (0-100 vs. this period's busiest day), not a raw count --
  // protects against the raw report volume itself being a signal of VozIt's
  // real coverage density in a given metro.
  const daily_index = dayEntries.map(([date, v]) => ({
    date,
    relative_activity_index: Math.round((v.reportCount / maxCount) * 100),
    unique_contributors: v.users.size,
  }));

  return {
    schema_version: "1.0",
    product_type: "foot_traffic_index",
    region,
    time_range: { start: periodStart.toISOString(), end: periodEnd.toISOString() },
    contributing_sources: new Set(records.map((r) => r.userId)).size,
    daily_index,
    time_of_day_distribution: hourDist,
    day_of_week_distribution: dowDist,
    metadata: {
      collection_method: "VozIt citizen journalism app -- consented capture during eyewitness video recording",
      note: AD_COMPLIANCE_NOTE,
      license: "See marketplace listing terms -- subscription product, billed monthly.",
    },
  };
}

export function buildVisitPatternReport(
  records: AdRecord[],
  gridId: string,
  periodStart: Date,
  periodEnd: Date,
  crossVisitation: Array<{ grid_id: string; shared_visitor_count: number }>
) {
  const hourDist = new Array(24).fill(0);
  let briefPassThrough = 0;
  let extendedVisit = 0;
  for (const r of records) {
    const d = new Date(r.timestampUtc);
    hourDist[d.getUTCHours()]++;
    // 3-minute threshold is a stated, documented cutoff, not a precise
    // dwell-time measurement -- duration_seconds is each recording's own
    // length (an independent capture), not continuous location tracking of
    // one visit, so this is a proxy for "brief vs. extended" only.
    if ((r.durationSeconds ?? 0) >= 180) extendedVisit++;
    else briefPassThrough++;
  }
  const peakHours = hourDist
    .map((count, hour) => ({ hour, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 3)
    .filter((h) => h.count > 0);

  return {
    schema_version: "1.0",
    product_type: "visit_pattern_report",
    poi_area_id: gridId,
    time_range: { start: periodStart.toISOString(), end: periodEnd.toISOString() },
    visit_count: records.length,
    contributing_sources: new Set(records.map((r) => r.userId)).size,
    time_of_day_distribution: hourDist,
    peak_hours: peakHours,
    dwell_indicator: { brief_pass_through: briefPassThrough, extended_visit: extendedVisit },
    cross_visitation: crossVisitation,
    metadata: {
      collection_method: "VozIt citizen journalism app -- consented capture during eyewitness video recording",
      dwell_methodology: "Dwell indicator is proxied from each recording's own duration (not continuous per-visit tracking) against a 3-minute brief/extended cutoff.",
      cross_visitation_methodology: "Co-visitation is computed only across reporters already contributing to this batch; zones sharing fewer than 5 visitors are omitted to avoid near-identifying small-count pairings.",
      note: AD_COMPLIANCE_NOTE,
      license: "See marketplace listing terms",
    },
  };
}

export type SegmentDefinition = {
  segmentId: string;
  segmentLabel: string;
  definition: string;
  matchingUserIds: Set<string>;
  matchingRecords: AdRecord[];
};

export function buildVerifiedAudienceSegment(seg: SegmentDefinition, periodStart: Date, periodEnd: Date) {
  const hourDist = new Array(24).fill(0);
  const dowDist = new Array(7).fill(0);
  const gridCounts = new Map<string, number>();
  for (const r of seg.matchingRecords) {
    const d = new Date(r.timestampUtc);
    hourDist[d.getUTCHours()]++;
    dowDist[d.getUTCDay()]++;
    gridCounts.set(r.gridId, (gridCounts.get(r.gridId) ?? 0) + 1);
  }
  const topGrids = Array.from(gridCounts.entries())
    .sort(([, a], [, b]) => b - a)
    .slice(0, 5)
    .map(([grid_id, count]) => ({ grid_id, count }));

  return {
    schema_version: "1.0",
    product_type: "verified_audience_segment",
    segment_id: seg.segmentId,
    segment_label: seg.segmentLabel,
    definition: seg.definition,
    time_range: { start: periodStart.toISOString(), end: periodEnd.toISOString() },
    contributing_sources: seg.matchingUserIds.size,
    time_of_day_distribution: hourDist,
    day_of_week_distribution: dowDist,
    top_geographic_areas: topGrids,
    metadata: {
      collection_method: "VozIt citizen journalism app -- consented capture during eyewitness video recording",
      segmentation_methodology: "Rule-based pattern definitions over aggregated, consented recordings -- not a trained ML clustering model. No device IDs or individual traces are included; every figure here is a group count.",
      note: AD_COMPLIANCE_NOTE,
      license: "Segment definition JSON for DSP activation -- see marketplace listing terms.",
    },
  };
}

export function buildEventImpactAnalysis(
  records: AdRecord[],
  eventGrid: string,
  eventStart: Date,
  eventEnd: Date,
  beforeCount: number,
  duringCount: number,
  afterCount: number
) {
  const hourDist = new Array(24).fill(0);
  for (const r of records) hourDist[new Date(r.timestampUtc).getUTCHours()]++;
  const gridCounts = new Map<string, number>();
  for (const r of records) gridCounts.set(r.gridId, (gridCounts.get(r.gridId) ?? 0) + 1);
  const geographicSpread = Array.from(gridCounts.entries())
    .sort(([, a], [, b]) => b - a)
    .map(([grid_id, count]) => ({ grid_id, count }));

  return {
    schema_version: "1.0",
    product_type: "event_impact_analysis",
    event_area_id: eventGrid,
    event_window: { start: eventStart.toISOString(), end: eventEnd.toISOString() },
    contributing_sources: new Set(records.map((r) => r.userId)).size,
    activity_comparison: { before: beforeCount, during: duringCount, after: afterCount },
    time_of_day_distribution: hourDist,
    geographic_spread: geographicSpread,
    metadata: {
      collection_method: "VozIt citizen journalism app -- consented capture during eyewitness video recording",
      methodology: "Detected from a cluster of 10+ independently verified reports in the same area within 24 hours; before/during/after windows are the 24h immediately preceding, the event window itself, and the 24h immediately following.",
      note: AD_COMPLIANCE_NOTE,
      license: "See marketplace listing terms",
    },
  };
}
