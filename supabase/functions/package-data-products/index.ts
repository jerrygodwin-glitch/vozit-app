import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { loadSensitiveExclusions, findSensitiveMatch } from "../_shared/advertising-coarsen.ts";

// Ground Truth Dividend data-product packaging engine.
//
// Runs daily via pg_cron + pg_net (see migration add_ground_truth_dividend_packaging_pipeline
// and the cron job created alongside this function), and can also be invoked
// on demand with the same shared-secret header.
//
// Eligibility (2026-12-30): published reports with real, non-revoked
// telemetry consent (telemetry_consent.general_consent / advertising_consent
// -- see mobile/src/screens/UploadScreen.tsx's dual opt-in toggles), full
// stop. This does NOT depend on reports.groundstamp_verified_at. GroundStamp
// is a separate, not-yet-built video-verification product (its own future
// site, not a VozIt feature); it may eventually become a trust signal
// VozIt's own videos use too, but gating this marketplace on a column
// nothing writes to today would mean this function always produces zero
// products. general_consent gates the broader sensor/AI-training-style
// products below; advertising_consent is a separate, independently-given
// opt-in that specifically gates the three location-intelligence/ad-style
// products -- see ADVERTISING_GATED_TYPES. A report with neither consent
// given is never eligible for anything. (If/when GroundStamp verification
// becomes real, and especially for any video tied to an active legal case,
// add an explicit exclusion here rather than reusing this as a positive
// gate -- see project memory on the telemetry consent model.)
//
// Sensitive-location exclusion (2026-12-31): this file previously had no
// check at all against sensitive_location_exclusions (hospitals, shelters,
// places of worship, schools, etc.) -- a bigger gap here than in the
// advertising-tier pipeline (coarsen-for-advertising, generate-event-
// impact-analysis), which already had this check, since these products
// carry each report's actual initial GPS point, not just a coarse grid
// cell. Now loads the same exclusion table and drops any report whose
// initial GPS falls within an excluded radius from every product type
// entirely (not just one point redacted) -- see loadSensitiveExclusions/
// findSensitiveMatch in ../_shared/advertising-coarsen.ts. The exclusion
// table itself may still be empty/incomplete (populating it with real
// sensitive locations is a separate, ongoing data-sourcing task, not a
// one-time code fix) -- this only ever excludes what's actually listed.
//
// Auth: this is a machine-to-machine endpoint (cron, not a user), so it's
// deployed with verify_jwt=false and checks its own shared secret instead --
// see the CRON_SECRET edge function secret and the matching Vault secret
// named "cron_secret" that the scheduled job reads from.
//
// Prompt 5 added 5 specialized product types (physical_ai_sensor_bundle,
// pedestrian_mobility_dataset, environmental_ground_truth,
// alternative_data_feed, verified_location_intelligence) on top of the
// original 5. They share this same region/week grouping loop -- see the
// per-type gates inside it -- except verified_location_intelligence
// (grouped by a finer POI-grid key instead of the metro-level region) and
// alternative_data_feed's *national* edition (not region-bucketed at all),
// both handled in their own blocks below the main loop.
//
// Product priority (2026-12-30, Jerry's call): geo_telemetry_bundle,
// event_telemetry, weather_ground_truth, and environmental_ground_truth are
// the real, differentiated line here -- verified single-event ground-truth
// data that incumbent ambient-location-panel vendors (hundreds of millions
// of devices) can't produce at VozIt's scale anyway. The three
// advertising_consent-gated products (pedestrian_mobility_dataset,
// alternative_data_feed, verified_location_intelligence) are kept running
// -- real, separately-given consent exists for them, so they aren't
// disabled -- but are deliberately lower priority for actual listing effort:
// VozIt can't compete on panel scale there, and they carry the most
// regulatory/reputational risk for the least differentiation. PRODUCT_TYPES
// below is ordered to reflect that priority for whoever queues
// manual_listing_tasks or builds future listing automation; it is not a
// kill switch.

const MIN_REPORTS_PER_PRODUCT = 10;

// Per-type overrides -- a higher bar for products whose entire pitch is
// "we aggregated enough independent people that no single one of them is
// identifiable."
const MIN_REPORTS_OVERRIDE: Partial<Record<string, number>> = {
  pedestrian_mobility_dataset: 50,
  verified_location_intelligence: 25,
};
function minReportsFor(productType: string): number {
  return MIN_REPORTS_OVERRIDE[productType] ?? MIN_REPORTS_PER_PRODUCT;
}
const MIN_REPORTS_FOR_NATIONAL_FEED = 50;

// Listed highest-priority first -- see the file header's "Product priority"
// note. geo_telemetry_bundle/event_telemetry/weather_ground_truth/
// environmental_ground_truth are the differentiated, event-verification
// line; the rest (including the 3 advertising_consent-gated ones) still run
// for real, just lower-priority for listing effort.
const PRODUCT_TYPES = [
  "geo_telemetry_bundle",
  "event_telemetry",
  "weather_ground_truth",
  "environmental_ground_truth",
  "motion_analytics",
  "urban_activity",
  "physical_ai_sensor_bundle",
  "pedestrian_mobility_dataset",
  "alternative_data_feed",
  "verified_location_intelligence",
] as const;
type ProductType = (typeof PRODUCT_TYPES)[number];

// These 3 require telemetry_consent.advertising_consent specifically (the
// second, independent opt-in toggle in mobile/src/screens/UploadScreen.tsx
// -- "advertising, retail, real estate"), not just general_consent. A
// reporter can give general_consent without advertising_consent, which
// keeps their data out of these 3 location-intelligence/ad-style products
// while still allowing the sensor/AI-training/event-verification ones.
const ADVERTISING_GATED_TYPES = new Set<ProductType>([
  "pedestrian_mobility_dataset",
  "alternative_data_feed",
  "verified_location_intelligence",
]);

const PRODUCT_LABELS: Record<ProductType, string> = {
  geo_telemetry_bundle: "Ground Truth Telemetry",
  weather_ground_truth: "Weather Ground Truth",
  motion_analytics: "Motion Analytics",
  urban_activity: "Urban Activity Mapping",
  event_telemetry: "Event Telemetry",
  physical_ai_sensor_bundle: "Physical AI Sensor Bundle",
  pedestrian_mobility_dataset: "Pedestrian Mobility Dataset",
  environmental_ground_truth: "Environmental Ground Truth",
  alternative_data_feed: "Alternative Data Feed",
  verified_location_intelligence: "Verified Location Intelligence",
};

// Marketplace keyword tags, stored on data_products.marketplace_tags and
// surfaced verbatim in the listing packet (see formatProductForMarketplace
// in ../_shared/marketplace-utils.ts).
const PRODUCT_TAGS: Record<ProductType, string[]> = {
  geo_telemetry_bundle: ["ground truth location data", "consent-verified", "GPS telemetry"],
  weather_ground_truth: ["ground truth weather", "barometric data", "weather model calibration"],
  motion_analytics: ["motion data", "sensor telemetry", "AI training"],
  urban_activity: ["urban activity", "report density", "time-of-day patterns"],
  event_telemetry: ["event telemetry", "real-world events", "OSINT"],
  physical_ai_sensor_bundle: ["physical AI", "robotics training data", "embodied AI", "sensor fusion", "IMU data"],
  pedestrian_mobility_dataset: ["urban mobility", "pedestrian flow", "smart city", "foot traffic", "movement patterns"],
  environmental_ground_truth: ["ground truth weather", "barometric data", "environmental monitoring", "climate data"],
  alternative_data_feed: ["alternative data", "foot traffic index", "economic activity", "mobility trends"],
  verified_location_intelligence: ["verified location data", "foot traffic", "visit attribution", "consent-verified", "location intelligence"],
};

// Base $/reading rate per product type. Physical AI data is scarce and
// high-value for embodied-AI/robotics training (3x); environmental and
// verified-location products carry a verification premium (2x); everything
// else keeps the original $0.001/reading rate. alternative_data_feed is
// priced as a flat subscription (ALT_FEED_METRO_MONTHLY /
// ALT_FEED_NATIONAL_MONTHLY below), not per-reading -- this entry is unused
// but kept so every ProductType has one, for type safety.
const BASE_RATE_PER_READING: Record<ProductType, number> = {
  geo_telemetry_bundle: 0.001,
  weather_ground_truth: 0.001,
  motion_analytics: 0.001,
  urban_activity: 0.001,
  event_telemetry: 0.001,
  physical_ai_sensor_bundle: 0.003,
  pedestrian_mobility_dataset: 0.001,
  environmental_ground_truth: 0.002,
  alternative_data_feed: 0.001,
  verified_location_intelligence: 0.002,
};

const ALT_FEED_METRO_MONTHLY = 500;
const ALT_FEED_NATIONAL_MONTHLY = 2000;

// Deterministic, offline region labeling -- no external geocoding API key
// exists in this project yet, so known metro bounding boxes get a readable
// name and everything else falls back to a coordinate-grid bucket. Swap in
// a real reverse-geocoding provider here once one is set up; nothing else
// in this function needs to change.
const METROS = [
  { name: "New York Metro", latMin: 40.3, latMax: 41.1, lngMin: -74.3, lngMax: -73.5 },
  { name: "Washington, DC Metro", latMin: 38.7, latMax: 39.2, lngMin: -77.3, lngMax: -76.8 },
  { name: "Los Angeles Metro", latMin: 33.6, latMax: 34.4, lngMin: -118.7, lngMax: -117.8 },
  { name: "Chicago Metro", latMin: 41.6, latMax: 42.1, lngMin: -88.0, lngMax: -87.3 },
  { name: "London Metro", latMin: 51.3, latMax: 51.7, lngMin: -0.5, lngMax: 0.3 },
  { name: "Mexico City Metro", latMin: 19.2, latMax: 19.6, lngMin: -99.3, lngMax: -98.9 },
  { name: "São Paulo Metro", latMin: -23.8, latMax: -23.3, lngMin: -46.8, lngMax: -46.3 },
  { name: "Lagos Metro", latMin: 6.4, latMax: 6.7, lngMin: 3.2, lngMax: 3.6 },
  { name: "Mumbai Metro", latMin: 18.9, latMax: 19.3, lngMin: 72.7, lngMax: 73.1 },
  { name: "Manila Metro", latMin: 14.4, latMax: 14.8, lngMin: 120.9, lngMax: 121.2 },
];

function regionLabel(lat: number, lng: number): string {
  for (const m of METROS) {
    if (lat >= m.latMin && lat <= m.latMax && lng >= m.lngMin && lng <= m.lngMax) return m.name;
  }
  const latBucket = Math.round(lat * 2) / 2;
  const lngBucket = Math.round(lng * 2) / 2;
  const ns = latBucket >= 0 ? "N" : "S";
  const ew = lngBucket >= 0 ? "E" : "W";
  return `Region ${Math.abs(latBucket).toFixed(1)}${ns} ${Math.abs(lngBucket).toFixed(1)}${ew}`;
}

function isMetroRegion(region: string): boolean {
  return METROS.some((m) => m.name === region);
}

// Finer-grained bucket for Verified Location Intelligence -- a POI-level
// product needs a tighter area than the metro-wide `regionLabel` buckets
// (which can span an entire city). No real points-of-interest dataset is
// integrated anywhere in this project (that would need a 3rd-party POI/
// places API), so this is a coordinate-grid proxy for "one small area,"
// not a named venue. Labeled honestly as "Area near {lat},{lng}" rather
// than a venue name -- see describeProduct().
const POI_GRID_DECIMALS = 2; // ~1.1km cells
function poiAreaId(lat: number, lng: number): string {
  const latR = (Math.round(lat * 10 ** POI_GRID_DECIMALS) / 10 ** POI_GRID_DECIMALS).toFixed(POI_GRID_DECIMALS);
  const lngR = (Math.round(lng * 10 ** POI_GRID_DECIMALS) / 10 ** POI_GRID_DECIMALS).toFixed(POI_GRID_DECIMALS);
  return `poi_${latR}_${lngR}`;
}
function poiAreaLabel(poiId: string): string {
  const m = /^poi_(-?[\d.]+)_(-?[\d.]+)$/.exec(poiId);
  if (!m) return poiId;
  return `Area near ${m[1]}, ${m[2]}`;
}

// Monday-start week bucket (UTC). Not true ISO-8601 week numbering -- just
// a stable, simple way to batch reports into weekly product periods.
function weekBucket(d: Date): { key: string; start: Date; end: Date } {
  const day = d.getUTCDay();
  const diffToMonday = (day + 6) % 7;
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diffToMonday));
  const end = new Date(start.getTime() + 7 * 86400000);
  return { key: start.toISOString().slice(0, 10), start, end };
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Coarse heuristics for the Physical AI Sensor Bundle's per-episode
// "environment type" and "terrain indicator" -- there's no real indoor/
// outdoor sensor classification or terrain-mapping pipeline in this
// project, so these are documented best-effort proxies off fields that
// already exist (the `activity` heuristic and the barometer-derived
// altitude range), not a trained classifier.
function deriveEnvironmentType(activity: string | null | undefined): string {
  if (activity === "driving") return "vehicle";
  if (activity === "walking") return "outdoor";
  if (activity === "stationary") return "indoor_or_stationary";
  return "unknown";
}
function deriveTerrainIndicator(altitudeRange: { min: number; max: number } | null | undefined): string {
  if (!altitudeRange) return "unknown";
  const span = (altitudeRange.max ?? 0) - (altitudeRange.min ?? 0);
  return span > 20 ? "varied_elevation" : "flat";
}

// Best-effort proxy for "is this data unusually valuable right now" --
// there is no dedicated "major news event" flag anywhere in the reports
// table (checked: no such column exists; `trending_score` is a decaying
// 24h virality score, not a durable event marker). The closest real,
// stable signal is the report's own `category` -- 'crisis' covers
// disasters/emergencies, 'politics' covers elections/political upheaval.
// A product qualifies for the event premium when a majority of its
// contributing reports share one of those categories, so a handful of
// unrelated crisis-tagged reports mixed into an otherwise ordinary weekly
// batch don't trigger it. Flagged to Jerry as a good candidate for a
// dedicated admin-curated "major_event" flag if more precision is wanted.
function isMajorEventGroup(members: Candidate[]): boolean {
  if (members.length === 0) return false;
  const majorCount = members.filter((m) => m.category === "crisis" || m.category === "politics").length;
  return majorCount / members.length > 0.5;
}

function describeProduct(productType: ProductType, region: string, start: Date, reportCount: number) {
  const label = PRODUCT_LABELS[productType];
  const monthYear = start.toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
  const regionDisplay = productType === "verified_location_intelligence" ? poiAreaLabel(region) : region;
  const title = `${label}: ${regionDisplay}, ${monthYear}`;
  const verification =
    "Every reading comes from a specific, consented recording captured live through the VozIt app during intentional eyewitness reporting -- not inferred from an app's passive background location access.";
  const descriptions: Record<ProductType, string> = {
    geo_telemetry_bundle: `Anonymized GPS paths, altitude, and motion data aggregated from ${reportCount} consented citizen-reporter recordings in ${region} during the week of ${start.toISOString().slice(0, 10)}.`,
    weather_ground_truth: `Ground-level barometric pressure and altitude readings aggregated from ${reportCount} consented recordings in ${region}, for weather model validation.`,
    motion_analytics: `Device motion (acceleration, angular velocity) and coarse activity classification aggregated from ${reportCount} consented recordings in ${region}.`,
    urban_activity: `Anonymized report density and time-of-day activity patterns across ${reportCount} citizen reports in ${region}.`,
    event_telemetry: `Telemetry correlated with ${reportCount} citizen reports categorized as real-world events in ${region}.`,
    physical_ai_sensor_bundle: `${reportCount} consent-verified motion episodes from ${region} -- accelerometer, gyroscope, and magnetometer summaries paired with GPS paths and activity/environment classification, for robot learning and embodied-AI world models. ${verification}`,
    pedestrian_mobility_dataset: `Anonymized pedestrian movement paths, speed, and dwell indicators aggregated from ${reportCount} consented recordings in ${region}, delivered as GeoJSON with derived mobility metrics. ${verification}`,
    environmental_ground_truth: `Barometric pressure, altitude, and GPS readings from ${reportCount} consented recordings in ${region}, correlated with each report's event category -- including ground-level pressure during storms, floods, and other weather events, valuable for insurance claims validation and climate model training. ${verification}`,
    alternative_data_feed: `Daily aggregated mobility and activity index for ${region}, derived from consented citizen reporting -- no raw GPS paths, trend data only. Subscription feed. ${verification}`,
    verified_location_intelligence: `Anonymized visit patterns and dwell indicators near ${regionDisplay}, aggregated from ${reportCount} consented recordings. Unlike typical bid-stream location data -- where only roughly one-third of records pass basic accuracy standards -- every data point here is consent-confirmed, from a real device-captured recording. ${verification}`,
  };
  return { title, description: descriptions[productType] };
}

function suggestedPrice(productType: ProductType, dataPoints: number, periodStart: Date, region: string, eventMultiplier: number): number {
  const base = dataPoints * BASE_RATE_PER_READING[productType];
  const ageDays = (Date.now() - periodStart.getTime()) / 86400000;
  const recency = ageDays < 7 ? 2 : ageDays < 30 ? 1.5 : 1;
  const metroPremium = isMetroRegion(region) ? 1.5 : 1;
  return Math.max(25, Math.round(base * recency * metroPremium * eventMultiplier * 100) / 100);
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function logPipeline(
  supabase: SupabaseClient,
  status: "success" | "partial" | "error",
  details: unknown,
  productsCreated: number,
  error: string | null
) {
  await supabase.from("pipeline_logs").insert({
    operation: "package-data-products",
    status,
    details,
    products_created: productsCreated,
    error,
  });
}

type Candidate = {
  reportId: string;
  userId: string;
  readingCount: number;
  category: string | null;
  createdAt: string;
  durationSeconds: number | null;
  anonymizedPath: string;
  generalConsent: boolean;
  advertisingConsent: boolean;
  anonymized?: any;
};

// Shared by every per-type product insert below -- uploads the full/sample
// JSON, flips the row to "ready", and writes the data_product_reports
// junction (same revenue_share_weight math for every type, since
// attribute_data_sale() reads this table generically regardless of
// product_type).
async function finalizeProduct(
  supabase: SupabaseClient,
  productId: string,
  fullContent: unknown,
  sampleContent: unknown,
  members: Array<{ reportId: string; userId: string; readingCount: number }>,
  totalDataPoints: number,
  errors: string[]
) {
  const fullJson = JSON.stringify(fullContent);
  const fullPath = `${productId}/full.json`;
  const samplePath = `${productId}/sample.json`;

  const [fullUpload, sampleUpload] = await Promise.all([
    supabase.storage.from("data-products").upload(fullPath, fullJson, { contentType: "application/json", upsert: true }),
    supabase.storage.from("data-products").upload(samplePath, JSON.stringify(sampleContent), { contentType: "application/json", upsert: true }),
  ]);
  if (fullUpload.error) errors.push(`full upload failed for ${productId}: ${fullUpload.error.message}`);
  if (sampleUpload.error) errors.push(`sample upload failed for ${productId}: ${sampleUpload.error.message}`);

  await supabase
    .from("data_products")
    .update({ sample_data_path: samplePath, full_data_path: fullPath, status: "ready", updated_at: new Date().toISOString() })
    .eq("id", productId);

  const junctionRows = members.map((m) => ({
    data_product_id: productId,
    report_id: m.reportId,
    user_id: m.userId,
    data_points_contributed: m.readingCount || 1,
    revenue_share_weight: totalDataPoints > 0 ? (m.readingCount || 1) / totalDataPoints : 1 / members.length,
  }));
  const { error: juncErr } = await supabase.from("data_product_reports").insert(junctionRows);
  if (juncErr) errors.push(`junction insert failed for ${productId}: ${juncErr.message}`);

  return fullJson;
}

Deno.serve(async (req: Request) => {
  const expected = Deno.env.get("CRON_SECRET");
  if (!expected || req.headers.get("x-cron-secret") !== expected) {
    return jsonResponse({ error: "unauthorized" }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, serviceKey);

  let productsCreated = 0;
  const errors: string[] = [];

  try {
    // Eligibility: published reports with real telemetry + real,
    // non-revoked consent. See the file header -- deliberately not gated
    // on reports.groundstamp_verified_at.
    const { data: publishedReports, error: repErr } = await supabase
      .from("reports")
      .select("id, category, created_at, duration_seconds")
      .eq("status", "published");
    if (repErr) throw repErr;

    const reportMeta = new Map((publishedReports ?? []).map((r: any) => [r.id, r]));

    const { data: packages, error: pkgErr } = await supabase
      .from("telemetry_packages")
      .select("report_id, user_id, anonymized_storage_path, reading_count");
    if (pkgErr) throw pkgErr;

    const { data: consents, error: consentErr } = await supabase
      .from("telemetry_consent")
      .select("report_id, revoked_at, general_consent, advertising_consent");
    if (consentErr) throw consentErr;
    // Keyed by report, not user -- consent is given per recording (see
    // mobile/src/screens/UploadScreen.tsx), not as an account-wide default.
    const consentByReport = new Map<string, { general: boolean; advertising: boolean }>();
    for (const c of consents ?? []) {
      if (c.revoked_at) continue; // revoked -- treat as no consent at all, not a partial one
      consentByReport.set(c.report_id, {
        general: !!c.general_consent,
        advertising: !!c.advertising_consent,
      });
    }

    const { data: already, error: alreadyErr } = await supabase.from("data_product_reports").select("report_id");
    if (alreadyErr) throw alreadyErr;
    const alreadyIncluded = new Set((already ?? []).map((r: any) => r.report_id));

    const eligible: Candidate[] = (packages ?? [])
      .filter((p: any) => {
        if (!reportMeta.has(p.report_id) || alreadyIncluded.has(p.report_id)) return false;
        const consent = consentByReport.get(p.report_id);
        return !!consent && (consent.general || consent.advertising); // at least one real, non-revoked consent
      })
      .map((p: any) => {
        const consent = consentByReport.get(p.report_id)!;
        return {
          reportId: p.report_id,
          userId: p.user_id,
          readingCount: p.reading_count ?? 0,
          category: reportMeta.get(p.report_id)?.category ?? null,
          createdAt: reportMeta.get(p.report_id)?.created_at,
          durationSeconds: reportMeta.get(p.report_id)?.duration_seconds ?? null,
          anonymizedPath: p.anonymized_storage_path,
          generalConsent: consent.general,
          advertisingConsent: consent.advertising,
        };
      });

    if (eligible.length === 0) {
      await logPipeline(supabase, "success", { eligible_count: 0 }, 0, null);
      return jsonResponse({ ok: true, products_created: 0, message: "no eligible telemetry" });
    }

    const exclusions = await loadSensitiveExclusions(supabase);
    let excludedBySensitiveLocation = 0;
    const excludedByCategory: Record<string, number> = {};

    // Load each candidate's anonymized rollup (never the raw copy).
    const loaded: Candidate[] = [];
    for (const c of eligible) {
      const { data: blob, error: dlErr } = await supabase.storage.from("telemetry-anonymized").download(c.anonymizedPath);
      if (dlErr || !blob) {
        errors.push(`download failed for report ${c.reportId}: ${dlErr?.message ?? "no file"}`);
        continue;
      }
      try {
        c.anonymized = JSON.parse(await blob.text());
      } catch (e) {
        errors.push(`parse failed for report ${c.reportId}: ${String((e as Error).message ?? e)}`);
        continue;
      }
      const gps = c.anonymized?.environmental?.initial_gps;
      if (gps) {
        const match = findSensitiveMatch(gps.lat, gps.lng, exclusions);
        if (match) {
          excludedBySensitiveLocation++;
          excludedByCategory[match.category] = (excludedByCategory[match.category] ?? 0) + 1;
          continue; // dropped from every product type, not just redacted at this one point
        }
      }
      loaded.push(c);
    }

    // Group into bucket x week x product-type buckets. A single report can
    // feed multiple product types (it's the same consented data, repackaged
    // for different buyers), but never more than once into the same type.
    // "bucket" is the metro-level region for every type except
    // verified_location_intelligence, which groups on the finer POI grid
    // instead (see poiAreaId).
    const groups = new Map<string, Candidate[]>();
    for (const c of loaded) {
      const gps = c.anonymized?.environmental?.initial_gps;
      if (!gps) continue; // nothing to region-bucket on
      const region = regionLabel(gps.lat, gps.lng);
      const poiArea = poiAreaId(gps.lat, gps.lng);
      const wk = weekBucket(new Date(c.createdAt));
      for (const pt of PRODUCT_TYPES) {
        const needsAdvertisingConsent = ADVERTISING_GATED_TYPES.has(pt);
        if (needsAdvertisingConsent ? !c.advertisingConsent : !c.generalConsent) continue;
        if (pt === "event_telemetry" && (!c.category || c.category === "other")) continue;
        if ((pt === "weather_ground_truth" || pt === "environmental_ground_truth") && !c.anonymized?.environmental?.pressure_range) continue;
        if (pt === "physical_ai_sensor_bundle" && !c.anonymized?.environmental?.motion_summary) continue;
        if (pt === "alternative_data_feed" && !isMetroRegion(region)) continue; // metro editions only here; national edition is built separately below from the whole `loaded` pool
        const bucket = pt === "verified_location_intelligence" ? poiArea : region;
        const key = `${bucket}|||${wk.key}|||${pt}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(c);
      }
    }

    for (const [key, members] of groups) {
      const [bucket, weekStartStr, productTypeStr] = key.split("|||");
      const productType = productTypeStr as ProductType;
      if (members.length < minReportsFor(productType)) continue;
      const weekStart = new Date(weekStartStr);
      const weekEnd = new Date(weekStart.getTime() + 7 * 86400000);
      const region = bucket; // for verified_location_intelligence this is a poiAreaId, not a metro name -- describeProduct() formats it correctly

      const totalDataPoints = members.reduce((sum, m) => sum + (m.readingCount || 1), 0);
      const contributingUsers = new Set(members.map((m) => m.userId)).size;
      const eventMultiplier = isMajorEventGroup(members) ? 3 : 1;

      const sources = await Promise.all(
        members.map(async (m) => {
          const env = m.anonymized.environmental ?? {};
          return {
            source_hash: await sha256Hex(m.userId),
            report_timestamp_utc: m.createdAt,
            category: m.category,
            gps: env.initial_gps ?? null,
            gps_path: env.gps_path ?? [],
            altitude_range: env.altitude_range ?? null,
            pressure_range: env.pressure_range ?? null,
            motion_summary: env.motion_summary ?? null,
            activity: env.activity ?? null,
            environment_type: deriveEnvironmentType(env.activity),
            terrain_indicator: deriveTerrainIndicator(env.altitude_range),
            reading_count: m.readingCount,
          };
        })
      );

      const { title, description } = describeProduct(productType, region, weekStart, members.length);
      const junctionMembers = members.map((m) => ({ reportId: m.reportId, userId: m.userId, readingCount: m.readingCount }));

      let fullProduct: any;
      let price: number;
      let pricingModel: "one_time" | "subscription" = "one_time";
      let subscriptionScope: "metro" | "national" | null = null;

      if (productType === "pedestrian_mobility_dataset") {
        // GeoJSON with temporal attributes, plus the derived metrics the
        // prompt asked for -- average walking speed and dwell time are
        // computed for real from gps_path's per-point timestamps (the
        // anonymized rollup keeps one point per second with a real
        // timestamp -- see mobile/TELEMETRY_SCHEMA.md); "common routes" is
        // the raw set of per-report path segments, not route-clustered (no
        // route-matching service exists in this stack, so this is labeled
        // as path samples rather than claiming named routes); the density
        // heatmap is a coarse lat/lng grid point count.
        const features: any[] = [];
        const densityGrid: Record<string, number> = {};
        let speedSum = 0;
        let speedSamples = 0;
        let dwellSecondsTotal = 0;
        for (const s of sources) {
          const path = s.gps_path as Array<{ lat: number; lng: number; timestamp?: number }>;
          for (const pt of path) {
            const cell = `${Math.round(pt.lat * 100) / 100},${Math.round(pt.lng * 100) / 100}`;
            densityGrid[cell] = (densityGrid[cell] ?? 0) + 1;
          }
          for (let i = 1; i < path.length; i++) {
            const a = path[i - 1];
            const b = path[i];
            if (a.timestamp == null || b.timestamp == null) continue;
            const dtSec = (b.timestamp - a.timestamp) / 1000;
            if (dtSec <= 0) continue;
            const R = 6371000;
            const dLat = ((b.lat - a.lat) * Math.PI) / 180;
            const dLng = ((b.lng - a.lng) * Math.PI) / 180;
            const h =
              Math.sin(dLat / 2) ** 2 +
              Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
            const distMeters = 2 * R * Math.asin(Math.sqrt(h));
            const speed = distMeters / dtSec;
            if (distMeters < 2) {
              dwellSecondsTotal += dtSec; // barely moved between consecutive points -- counted as dwell, not travel
            } else if (s.activity === "walking") {
              speedSum += speed;
              speedSamples++;
            }
          }
          features.push({
            type: "Feature",
            geometry: { type: "LineString", coordinates: path.map((p) => [p.lng, p.lat]) },
            properties: { report_timestamp_utc: s.report_timestamp_utc, activity: s.activity, category: s.category },
          });
        }
        fullProduct = {
          schema_version: "1.0",
          product_type: productType,
          region,
          time_range: { start: weekStart.toISOString(), end: weekEnd.toISOString() },
          data_points: totalDataPoints,
          contributing_sources: contributingUsers,
          geojson: { type: "FeatureCollection", features },
          derived_metrics: {
            avg_walking_speed_mps: speedSamples > 0 ? Math.round((speedSum / speedSamples) * 100) / 100 : null,
            dwell_time_seconds_total: Math.round(dwellSecondsTotal),
            density_grid: densityGrid,
          },
          metadata: {
            collection_method: "VozIt citizen journalism app -- consented capture during eyewitness video recording",
            anonymization: "GPS rounded to 3 decimal places (~110m); user IDs hashed; per-second sensor traces dropped entirely, aggregate rollups only; no PII included",
            consent: "All data is from reporters who gave a separate, specific consent at upload time; revoking consent removes that reporter's data from future products.",
            license: "See marketplace listing terms",
            note: "'Common routes' are per-report path samples, not route-clustered -- no route-matching service is integrated.",
          },
        };
      } else if (productType === "verified_location_intelligence") {
        const hourCounts = new Array(24).fill(0);
        for (const m of members) {
          const h = new Date(m.createdAt).getUTCHours();
          hourCounts[h]++;
        }
        const durations = members.map((m) => m.durationSeconds).filter((d): d is number => d != null && d > 0);
        const avgDuration = durations.length > 0 ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null;
        fullProduct = {
          schema_version: "1.0",
          product_type: productType,
          poi_area_id: region,
          time_range: { start: weekStart.toISOString(), end: weekEnd.toISOString() },
          visit_count: members.length,
          contributing_sources: contributingUsers,
          time_of_day_distribution: hourCounts,
          // Proxy only -- these are independent recordings, not a tracked
          // continuous visit, so this is each recording's own duration
          // (reports.duration_seconds), not true dwell-time-at-location.
          avg_recording_duration_seconds: avgDuration,
          sources: sources.map(({ source_hash, report_timestamp_utc, category, activity }) => ({ source_hash, report_timestamp_utc, category, activity })),
          metadata: {
            collection_method: "VozIt citizen journalism app -- consented capture during eyewitness video recording",
            anonymization: "GPS rounded to 3 decimal places (~110m); user IDs hashed; no PII included",
            consent: "All data is from reporters who gave a separate, specific consent at upload time; revoking consent removes that reporter's data from future products.",
            verification: "Every data point is consent-confirmed and comes from a real, device-captured recording -- not inferred background tracking -- unlike typical bid-stream location data.",
            license: "See marketplace listing terms",
          },
        };
      } else if (productType === "alternative_data_feed") {
        fullProduct = buildAltFeedContent(members, region, "metro", weekStart, weekEnd);
        pricingModel = "subscription";
        subscriptionScope = "metro";
      } else {
        fullProduct = {
          schema_version: "1.0",
          product_type: productType,
          region,
          time_range: { start: weekStart.toISOString(), end: weekEnd.toISOString() },
          data_points: totalDataPoints,
          contributing_sources: contributingUsers,
          sources,
          metadata: {
            collection_method: "VozIt citizen journalism app -- consented capture during eyewitness video recording",
            anonymization:
              "GPS rounded to 3 decimal places (~110m); user IDs hashed; per-second sensor traces dropped entirely, aggregate rollups only; no PII included",
            consent: "All data is from reporters who gave a separate, specific consent at upload time; revoking consent removes that reporter's data from future products.",
            license: "See marketplace listing terms",
          },
        };
      }

      price =
        pricingModel === "subscription"
          ? ALT_FEED_METRO_MONTHLY
          : suggestedPrice(productType, totalDataPoints, weekStart, region, eventMultiplier);

      const sample = Array.isArray(fullProduct.sources) ? { ...fullProduct, sources: fullProduct.sources.slice(0, 100) } : fullProduct;
      const fullJsonPreview = JSON.stringify(fullProduct);
      const fileSizeBytes = new TextEncoder().encode(fullJsonPreview).length;

      const { data: inserted, error: insErr } = await supabase
        .from("data_products")
        .insert({
          product_type: productType,
          title,
          description,
          region,
          time_range_start: weekStart.toISOString(),
          time_range_end: weekEnd.toISOString(),
          report_count: members.length,
          data_point_count: totalDataPoints,
          contributing_users: contributingUsers,
          file_size_bytes: fileSizeBytes,
          suggested_price: price,
          marketplace_tags: PRODUCT_TAGS[productType],
          pricing_model: pricingModel,
          subscription_scope: subscriptionScope,
          status: "packaging",
        })
        .select("id")
        .single();

      if (insErr || !inserted) {
        errors.push(`insert data_product failed for ${key}: ${insErr?.message ?? "no row returned"}`);
        continue;
      }

      const productId = inserted.id as string;
      await finalizeProduct(supabase, productId, fullProduct, sample, junctionMembers, totalDataPoints, errors);
      productsCreated++;
    }

    // Alternative Data Feed, national edition -- one feed spanning every
    // eligible region this run (not bucketed by metro or by week), priced
    // flat per the prompt. "National" here means "everything this run,"
    // since there's no real country-boundary logic anywhere in this
    // schema (location_lat/lng carry no country code) -- labeled "Global"
    // rather than overclaiming a specific country's coverage.
    const nationalCandidates = loaded.filter(
      (c) => c.anonymized?.environmental?.initial_gps && c.advertisingConsent && !alreadyIncludedInGroups(c, groups)
    );
    if (nationalCandidates.length >= MIN_REPORTS_FOR_NATIONAL_FEED) {
      const times = nationalCandidates.map((c) => new Date(c.createdAt).getTime());
      const rangeStart = new Date(Math.min(...times));
      const rangeEnd = new Date();
      const totalDataPoints = nationalCandidates.reduce((sum, m) => sum + (m.readingCount || 1), 0);
      const contributingUsers = new Set(nationalCandidates.map((m) => m.userId)).size;
      const fullProduct = buildAltFeedContent(nationalCandidates, "Global", "national", rangeStart, rangeEnd);
      const sample = fullProduct;
      const fullJsonPreview = JSON.stringify(fullProduct);
      const fileSizeBytes = new TextEncoder().encode(fullJsonPreview).length;
      const { title, description } = describeProduct("alternative_data_feed", "Global", rangeStart, nationalCandidates.length);

      const { data: inserted, error: insErr } = await supabase
        .from("data_products")
        .insert({
          product_type: "alternative_data_feed",
          title: `${title} (National)`,
          description,
          region: "Global",
          time_range_start: rangeStart.toISOString(),
          time_range_end: rangeEnd.toISOString(),
          report_count: nationalCandidates.length,
          data_point_count: totalDataPoints,
          contributing_users: contributingUsers,
          file_size_bytes: fileSizeBytes,
          suggested_price: ALT_FEED_NATIONAL_MONTHLY,
          marketplace_tags: PRODUCT_TAGS.alternative_data_feed,
          pricing_model: "subscription",
          subscription_scope: "national",
          status: "packaging",
        })
        .select("id")
        .single();

      if (insErr || !inserted) {
        errors.push(`insert national alternative_data_feed failed: ${insErr?.message ?? "no row returned"}`);
      } else {
        const productId = inserted.id as string;
        const junctionMembers = nationalCandidates.map((m) => ({ reportId: m.reportId, userId: m.userId, readingCount: m.readingCount }));
        await finalizeProduct(supabase, productId, fullProduct, sample, junctionMembers, totalDataPoints, errors);
        productsCreated++;
      }
    }

    await logPipeline(
      supabase,
      errors.length ? "partial" : "success",
      {
        eligible_count: eligible.length,
        loaded_count: loaded.length,
        group_count: groups.size,
        excluded_by_sensitive_location: excludedBySensitiveLocation,
        excluded_by_category: excludedByCategory,
        errors,
      },
      productsCreated,
      errors.length ? errors.join("; ") : null
    );

    return jsonResponse({ ok: true, products_created: productsCreated, errors });
  } catch (e) {
    const message = String((e as Error)?.message ?? e);
    await logPipeline(supabase, "error", {}, productsCreated, message);
    return jsonResponse({ ok: false, error: message }, 500);
  }
});

// A candidate already used by ANY group this run is excluded from the
// national Alternative Data Feed too -- otherwise the same report's
// revenue_share_weight gets diluted across an unbounded number of extra
// products with no real limit. (It can still legitimately appear in
// several of the per-type/per-metro groups above, same as every other
// product type -- this only keeps the *national* feed from double-pulling
// a report that's already feeding its own metro's alternative_data_feed
// edition.)
function alreadyIncludedInGroups(c: Candidate, groups: Map<string, Candidate[]>): boolean {
  for (const [key, members] of groups) {
    if (!key.endsWith("|||alternative_data_feed")) continue;
    if (members.includes(c)) return true;
  }
  return false;
}

// Daily aggregated mobility index -- no raw GPS paths, deliberately, per
// the prompt ("hedge funds want trends, not individual traces").
function buildAltFeedContent(members: Candidate[], region: string, scope: "metro" | "national", start: Date, end: Date) {
  const byDay = new Map<string, { reportCount: number; dataPoints: number }>();
  for (const m of members) {
    const day = new Date(m.createdAt).toISOString().slice(0, 10);
    const bucket = byDay.get(day) ?? { reportCount: 0, dataPoints: 0 };
    bucket.reportCount++;
    bucket.dataPoints += m.readingCount || 1;
    byDay.set(day, bucket);
  }
  const timeSeries = Array.from(byDay.entries())
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, v]) => ({ date, report_count: v.reportCount, data_point_count: v.dataPoints }));

  return {
    schema_version: "1.0",
    product_type: "alternative_data_feed",
    scope,
    region,
    time_range: { start: start.toISOString(), end: end.toISOString() },
    contributing_sources: new Set(members.map((m) => m.userId)).size,
    time_series: timeSeries,
    metadata: {
      collection_method: "VozIt citizen journalism app -- consented capture during eyewitness video recording",
      note: "Aggregated daily index only -- no individual GPS traces are included in this feed.",
      consent: "All data is from reporters who gave a separate, specific advertising/retail-use consent at upload time; revoking consent removes that reporter's data from future feeds.",
      license: "See marketplace listing terms -- subscription product, billed monthly.",
      billing: "Pricing is set here (metro $500/mo, national $2,000/mo); actual recurring invoicing/delivery (API or S3 drop) to a buyer is not wired up yet -- no B2B subscription billing exists in this codebase today, only Stripe Connect for reporter payouts.",
    },
  };
}
