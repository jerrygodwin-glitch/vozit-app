// @ts-nocheck
// Marketplace listing copy generator for Ground Truth Dividend data
// products. The Deno packaging engine (supabase/functions/package-
// data-products/index.ts) already writes a real title/description into
// data_products at creation time -- that's what's actually stored and
// sent to marketplaces today. This file is the fuller, Next.js-side
// generator Prompt 5 asked for (title + description + sample preview +
// schema doc + data dictionary + use cases, all in one place), intended
// for an admin-facing "preview this listing" page -- no such page exists
// yet (same "backend built ahead of the frontend" pattern as the push
// notification and admin pipeline routes from earlier prompts). It reads
// real data_products columns; it does not fetch the actual sample file
// over the network (that needs an authenticated Supabase client call from
// whatever page ends up using this), so getSamplePreview() returns a
// pointer/instructions rather than the live rows.
//
// Field names here duplicate (deliberately -- see every other shared
// constant in this pipeline) the real JSON shapes package-data-products
// writes. If a shape changes there, update the matching entry here.

import { getBuyerCategoryLabel } from './buyer-categories'

export type GtdProductType =
  | 'geo_telemetry_bundle'
  | 'weather_ground_truth'
  | 'motion_analytics'
  | 'urban_activity'
  | 'event_telemetry'
  | 'physical_ai_sensor_bundle'
  | 'pedestrian_mobility_dataset'
  | 'environmental_ground_truth'
  | 'alternative_data_feed'
  | 'verified_location_intelligence'

export type ListingProduct = {
  product_type: GtdProductType
  title: string
  region: string
  time_range_start: string
  time_range_end: string
  report_count: number
  data_point_count: number
  contributing_users: number
  sample_data_path: string | null
  schema_version: string
  pricing_model?: 'one_time' | 'subscription'
}

const PRODUCT_LABELS: Record<GtdProductType, string> = {
  geo_telemetry_bundle: 'Ground Truth Telemetry',
  weather_ground_truth: 'Weather Ground Truth',
  motion_analytics: 'Motion Analytics',
  urban_activity: 'Urban Activity Mapping',
  event_telemetry: 'Event Telemetry',
  physical_ai_sensor_bundle: 'Physical AI Sensor Bundle',
  pedestrian_mobility_dataset: 'Pedestrian Mobility Dataset',
  environmental_ground_truth: 'Environmental Ground Truth',
  alternative_data_feed: 'Alternative Data Feed',
  verified_location_intelligence: 'Verified Location Intelligence',
}

// Priority note (2026-12-30, Jerry's call, mirrored from the Deno packaging
// engine's file header): geo_telemetry_bundle / event_telemetry /
// weather_ground_truth / environmental_ground_truth are the real,
// differentiated line to lean into for marketplace listing effort.
// pedestrian_mobility_dataset / alternative_data_feed /
// verified_location_intelligence still generate real listing copy (real,
// separately-given advertising_consent exists for them), but are
// deliberately lower priority -- VozIt can't compete on ambient-location
// panel scale there, and they carry the most regulatory/reputational risk
// for the least differentiation.
const TARGET_BUYER_CATEGORY_IDS: Record<GtdProductType, string[]> = {
  geo_telemetry_bundle: ['osint', 'insurance', 'legal', 'government_ngo'],
  weather_ground_truth: ['weather_climate', 'insurance', 'academic', 'government_ngo'],
  motion_analytics: ['ai_training', 'academic'],
  urban_activity: ['government_ngo', 'academic', 'financial_risk'],
  event_telemetry: ['osint', 'legal', 'financial_risk'],
  physical_ai_sensor_bundle: ['robotics', 'autonomous_vehicles', 'physical_ai'],
  pedestrian_mobility_dataset: ['smart_city', 'logistics', 'mapping_gis', 'tourism'],
  environmental_ground_truth: ['weather_climate', 'insurance', 'government_ngo', 'academic'],
  alternative_data_feed: ['hedge_funds', 'financial_risk', 'commercial_real_estate'],
  verified_location_intelligence: ['advertising', 'retail_cpg', 'tourism'],
}

// 2026-12-30: dropped the GroundStamp/C2PA claims -- GroundStamp is a
// separate, not-yet-built video-verification product and nothing in this
// pipeline runs a C2PA provenance chain today. Eligibility here is real
// consent + published status only (see supabase/functions/package-data-
// products/index.ts's file header). Don't re-add those claims unless a
// real verification step actually exists.
export const VERIFICATION_BULLETS = [
  'Consent-verified: Every data point is from a reporter who gave a separate, specific consent at upload time',
  'Device-captured: Readings come from live, in-app recording sessions, not inferred background tracking',
  'Revocable: A reporter revoking consent removes their data from future products',
  'Not scraped from apps — captured during intentional eyewitness reporting',
]

type DictField = { field: string; type: string; description: string }

const COMMON_SOURCE_FIELDS: DictField[] = [
  { field: 'source_hash', type: 'string (sha256)', description: 'One-way hash of the contributing reporter\'s internal user id. Never reversible to an identity.' },
  { field: 'report_timestamp_utc', type: 'ISO 8601 string', description: 'When the underlying report was captured.' },
  { field: 'category', type: 'string', description: 'The report\'s content category (e.g. crisis, politics, environment, other).' },
  { field: 'gps', type: '{lat, lng} | null', description: 'First GPS fix of the recording, rounded to 3 decimal places (~110m).' },
  { field: 'gps_path', type: '{lat, lng, timestamp}[]', description: 'One GPS point per second of the recording that had a fix, rounded the same way.' },
  { field: 'altitude_range', type: '{min, max} | null', description: 'Altitude span in meters, from GPS.' },
  { field: 'pressure_range', type: '{min, max, avg} | null', description: 'Barometric pressure in hPa. Null on devices with no barometer.' },
  { field: 'motion_summary', type: 'object', description: 'avg/peak acceleration (g) and angular velocity (rad/s), plus a handheld-vs-mounted heuristic.' },
  { field: 'activity', type: "'stationary' | 'walking' | 'driving' | 'unknown'", description: 'Coarse heuristic off average GPS speed, not a trained classifier.' },
  { field: 'environment_type', type: "'vehicle' | 'outdoor' | 'indoor_or_stationary' | 'unknown'", description: 'Heuristic derived from `activity` -- not a real indoor/outdoor sensor classification.' },
  { field: 'terrain_indicator', type: "'varied_elevation' | 'flat' | 'unknown'", description: 'Heuristic off the altitude range span -- not a real terrain-mapping pipeline.' },
  { field: 'reading_count', type: 'integer', description: 'Number of per-second sensor readings aggregated into this entry.' },
]

const DATA_DICTIONARY: Record<GtdProductType, DictField[]> = {
  geo_telemetry_bundle: COMMON_SOURCE_FIELDS,
  weather_ground_truth: COMMON_SOURCE_FIELDS,
  motion_analytics: COMMON_SOURCE_FIELDS,
  urban_activity: COMMON_SOURCE_FIELDS,
  event_telemetry: COMMON_SOURCE_FIELDS,
  physical_ai_sensor_bundle: COMMON_SOURCE_FIELDS,
  environmental_ground_truth: COMMON_SOURCE_FIELDS,
  pedestrian_mobility_dataset: [
    { field: 'geojson.features[].geometry', type: 'GeoJSON LineString', description: 'Per-report anonymized path, [lng, lat] coordinate pairs.' },
    { field: 'geojson.features[].properties', type: 'object', description: 'report_timestamp_utc, activity, category for that path.' },
    { field: 'derived_metrics.avg_walking_speed_mps', type: 'number | null', description: 'Average speed (m/s) computed from consecutive GPS path points tagged `activity: "walking"`.' },
    { field: 'derived_metrics.dwell_time_seconds_total', type: 'number', description: 'Total seconds where consecutive path points moved less than 2m -- a proxy for standing still, not a tracked visit.' },
    { field: 'derived_metrics.density_grid', type: 'Record<"lat,lng", count>', description: '~1.1km grid cell -> point count, for heatmap rendering.' },
  ],
  verified_location_intelligence: [
    { field: 'poi_area_id', type: 'string', description: '~1.1km coordinate-grid cell id. Not a named venue -- no third-party points-of-interest dataset is integrated.' },
    { field: 'visit_count', type: 'integer', description: 'Number of consented recordings in this area/week.' },
    { field: 'time_of_day_distribution', type: 'integer[24]', description: 'Recording count by UTC hour-of-day, index 0-23.' },
    { field: 'avg_recording_duration_seconds', type: 'number | null', description: 'Average length of the underlying video recordings -- a proxy for engagement at the location, not a tracked continuous dwell time.' },
    { field: 'sources[].source_hash / report_timestamp_utc / category / activity', type: 'see common fields', description: 'Same meaning as in the other product types, GPS fields omitted here.' },
  ],
  alternative_data_feed: [
    { field: 'scope', type: "'metro' | 'national'", description: 'Whether this edition covers one metro area or every eligible region.' },
    { field: 'time_series[].date', type: 'YYYY-MM-DD', description: 'Calendar day (UTC) this row summarizes.' },
    { field: 'time_series[].report_count', type: 'integer', description: 'Number of consented reports captured that day.' },
    { field: 'time_series[].data_point_count', type: 'integer', description: 'Total sensor readings captured that day.' },
    { field: '(no GPS fields)', type: '—', description: 'Deliberate: this feed never includes individual GPS traces, only the daily aggregate index.' },
  ],
}

const USE_CASES: Record<GtdProductType, string[]> = {
  geo_telemetry_bundle: ['Verifying an eyewitness event actually occurred at the claimed location and time', 'Reconstructing a timeline for litigation or insurance claims', 'Disaster response situational awareness for government/NGO teams'],
  weather_ground_truth: ['Calibrating weather models against real ground-level barometric readings', 'Academic climate research needing real-world sensor ground truth'],
  motion_analytics: ['Training AI models on real-world device motion and activity classification'],
  urban_activity: ['Urban planning and public-safety resourcing based on real report density/time patterns'],
  event_telemetry: ['OSINT verification of real-world events', 'Legal timeline reconstruction', 'Financial-risk event monitoring'],
  physical_ai_sensor_bundle: ['Training robot navigation policies on real-world motion episodes', 'Autonomous vehicle/drone sensor-fusion and path-planning research', 'World-model simulation grounding for physical AI'],
  pedestrian_mobility_dataset: ['Transit and sidewalk infrastructure planning', 'Last-mile delivery route optimization', 'Crowdsourced map/GIS enrichment', 'Destination-marketing visitor flow analysis'],
  environmental_ground_truth: ['Insurance claims verification during storms/floods/disasters', 'Disaster response resource allocation', 'Academic environmental research'],
  alternative_data_feed: ['Hedge fund/quant signals on real-world economic activity trends', 'Commercial real estate site-traffic trend monitoring'],
  verified_location_intelligence: ['Ad-to-store-visit attribution for geofenced campaigns', 'Retail/CPG competitor foot-traffic benchmarking', 'Tourism destination visit-pattern analysis'],
}

export function generateTitle(product: ListingProduct): string {
  const start = new Date(product.time_range_start)
  const monthYear = start.toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })
  return `${PRODUCT_LABELS[product.product_type]}: ${product.region}, ${monthYear}`
}

export function getTargetBuyerCategories(productType: GtdProductType): Array<{ id: string; label: string }> {
  return TARGET_BUYER_CATEGORY_IDS[productType].map((id) => ({ id, label: getBuyerCategoryLabel(id) }))
}

export function getDataDictionary(productType: GtdProductType): DictField[] {
  return DATA_DICTIONARY[productType] ?? COMMON_SOURCE_FIELDS
}

export function getUseCases(productType: GtdProductType): string[] {
  return USE_CASES[productType] ?? []
}

export function generateListingDescription(product: ListingProduct): string {
  const buyers = getTargetBuyerCategories(product.product_type).map((c) => c.label).join(', ')
  const period = `${product.time_range_start.slice(0, 10)} to ${product.time_range_end.slice(0, 10)}`
  const pricingNote = product.pricing_model === 'subscription' ? ' Billed as a monthly subscription.' : ''
  return [
    `${PRODUCT_LABELS[product.product_type]} covering ${product.region}, ${period}.`,
    `Aggregated from ${product.report_count} consented recordings across ${product.contributing_users} reporters (${product.data_point_count} total sensor readings).`,
    `Target buyers: ${buyers}.`,
    ...VERIFICATION_BULLETS,
    pricingNote,
  ]
    .filter(Boolean)
    .join(' ')
}

export function getSamplePreview(product: ListingProduct): { available: boolean; path: string | null; note: string } {
  if (!product.sample_data_path) {
    return { available: false, path: null, note: 'No sample file has been generated for this product yet.' }
  }
  return {
    available: true,
    path: product.sample_data_path,
    note: 'First 100 readings/sources, stored in the data-products storage bucket. Fetch with an authenticated Supabase client to render a live preview.',
  }
}

export function buildFullListing(product: ListingProduct) {
  return {
    title: generateTitle(product),
    description: generateListingDescription(product),
    verification_bullets: VERIFICATION_BULLETS,
    target_buyer_categories: getTargetBuyerCategories(product.product_type),
    use_cases: getUseCases(product.product_type),
    data_dictionary: getDataDictionary(product.product_type),
    sample_preview: getSamplePreview(product),
    schema_version: product.schema_version,
  }
}
