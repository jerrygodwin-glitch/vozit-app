import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";

// Ground Truth Dividend data-product packaging engine.
//
// Runs daily via pg_cron + pg_net (see migration add_ground_truth_dividend_packaging_pipeline
// and the cron job created alongside this function), and can also be invoked
// on demand with the same shared-secret header. It is intentionally
// self-gating rather than faked: the eligibility query below only ever
// selects reports where `groundstamp_verified_at` is set, which nothing
// writes to yet (GroundStamp verification isn't wired up -- see
// supabase/functions/verify-report/index.ts). Until that lands, this
// function runs for real on schedule and correctly produces zero products,
// rather than mocking verification to produce fake output.
//
// Auth: this is a machine-to-machine endpoint (cron, not a user), so it's
// deployed with verify_jwt=false and checks its own shared secret instead --
// see the CRON_SECRET edge function secret and the matching Vault secret
// named "cron_secret" that the scheduled job reads from.

const MIN_REPORTS_PER_PRODUCT = 10;

const PRODUCT_TYPES = [
  "geo_telemetry_bundle",
  "weather_ground_truth",
  "motion_analytics",
  "urban_activity",
  "event_telemetry",
] as const;
type ProductType = (typeof PRODUCT_TYPES)[number];

const PRODUCT_LABELS: Record<ProductType, string> = {
  geo_telemetry_bundle: "Ground Truth Telemetry",
  weather_ground_truth: "Weather Ground Truth",
  motion_analytics: "Motion Analytics",
  urban_activity: "Urban Activity Mapping",
  event_telemetry: "Event Telemetry",
};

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

function describeProduct(productType: ProductType, region: string, start: Date, reportCount: number) {
  const label = PRODUCT_LABELS[productType];
  const monthYear = start.toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
  const title = `${label}: ${region}, ${monthYear}`;
  const descriptions: Record<ProductType, string> = {
    geo_telemetry_bundle: `Anonymized GPS paths, altitude, and motion data aggregated from ${reportCount} consented, GroundStamp-verified citizen-reporter recordings in ${region} during the week of ${start.toISOString().slice(0, 10)}.`,
    weather_ground_truth: `Ground-level barometric pressure and altitude readings aggregated from ${reportCount} consented recordings in ${region}, for weather model validation.`,
    motion_analytics: `Device motion (acceleration, angular velocity) and coarse activity classification aggregated from ${reportCount} consented recordings in ${region}.`,
    urban_activity: `Anonymized report density and time-of-day activity patterns across ${reportCount} citizen reports in ${region}.`,
    event_telemetry: `Telemetry correlated with ${reportCount} citizen reports categorized as real-world events in ${region}.`,
  };
  return { title, description: descriptions[productType] };
}

function suggestedPrice(dataPoints: number, periodStart: Date, region: string): number {
  const base = dataPoints * 0.001;
  const ageDays = (Date.now() - periodStart.getTime()) / 86400000;
  const recency = ageDays < 7 ? 2 : ageDays < 30 ? 1.5 : 1;
  const metroPremium = isMetroRegion(region) ? 1.5 : 1;
  return Math.max(25, Math.round(base * recency * metroPremium * 100) / 100);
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
  anonymizedPath: string;
  anonymized?: any;
};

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
    // Eligibility: published + GroundStamp-verified reports only. Nothing
    // sets groundstamp_verified_at today, so this is the real gate, not a
    // placeholder -- see the file header.
    const { data: verifiedReports, error: repErr } = await supabase
      .from("reports")
      .select("id, category, created_at")
      .eq("status", "published")
      .not("groundstamp_verified_at", "is", null);
    if (repErr) throw repErr;

    const reportMeta = new Map((verifiedReports ?? []).map((r: any) => [r.id, r]));

    const { data: packages, error: pkgErr } = await supabase
      .from("telemetry_packages")
      .select("report_id, user_id, anonymized_storage_path, reading_count");
    if (pkgErr) throw pkgErr;

    const { data: consents, error: consentErr } = await supabase
      .from("telemetry_consent")
      .select("report_id, revoked_at");
    if (consentErr) throw consentErr;
    const nonRevokedReportIds = new Set((consents ?? []).filter((c: any) => !c.revoked_at).map((c: any) => c.report_id));

    const { data: already, error: alreadyErr } = await supabase.from("data_product_reports").select("report_id");
    if (alreadyErr) throw alreadyErr;
    const alreadyIncluded = new Set((already ?? []).map((r: any) => r.report_id));

    const eligible: Candidate[] = (packages ?? [])
      .filter(
        (p: any) =>
          reportMeta.has(p.report_id) && nonRevokedReportIds.has(p.report_id) && !alreadyIncluded.has(p.report_id)
      )
      .map((p: any) => ({
        reportId: p.report_id,
        userId: p.user_id,
        readingCount: p.reading_count ?? 0,
        category: reportMeta.get(p.report_id)?.category ?? null,
        createdAt: reportMeta.get(p.report_id)?.created_at,
        anonymizedPath: p.anonymized_storage_path,
      }));

    if (eligible.length === 0) {
      await logPipeline(supabase, "success", { eligible_count: 0 }, 0, null);
      return jsonResponse({ ok: true, products_created: 0, message: "no eligible telemetry" });
    }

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
        loaded.push(c);
      } catch (e) {
        errors.push(`parse failed for report ${c.reportId}: ${String((e as Error).message ?? e)}`);
      }
    }

    // Group into region x week x product-type buckets. A single report can
    // feed multiple product types (it's the same consented data, repackaged
    // for different buyers), but never more than once into the same type.
    const groups = new Map<string, Candidate[]>();
    for (const c of loaded) {
      const gps = c.anonymized?.environmental?.initial_gps;
      if (!gps) continue; // nothing to region-bucket on
      const region = regionLabel(gps.lat, gps.lng);
      const wk = weekBucket(new Date(c.createdAt));
      for (const pt of PRODUCT_TYPES) {
        if (pt === "event_telemetry" && (!c.category || c.category === "other")) continue;
        if (pt === "weather_ground_truth" && !c.anonymized?.environmental?.pressure_range) continue;
        const key = `${region}|||${wk.key}|||${pt}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(c);
      }
    }

    for (const [key, members] of groups) {
      if (members.length < MIN_REPORTS_PER_PRODUCT) continue;
      const [region, weekStartStr, productTypeStr] = key.split("|||");
      const productType = productTypeStr as ProductType;
      const weekStart = new Date(weekStartStr);
      const weekEnd = new Date(weekStart.getTime() + 7 * 86400000);

      const totalDataPoints = members.reduce((sum, m) => sum + (m.readingCount || 1), 0);
      const contributingUsers = new Set(members.map((m) => m.userId)).size;

      const sources = await Promise.all(
        members.map(async (m) => ({
          source_hash: await sha256Hex(m.userId),
          report_timestamp_utc: m.createdAt,
          gps: m.anonymized.environmental?.initial_gps ?? null,
          gps_path: m.anonymized.environmental?.gps_path ?? [],
          altitude_range: m.anonymized.environmental?.altitude_range ?? null,
          pressure_range: m.anonymized.environmental?.pressure_range ?? null,
          motion_summary: m.anonymized.environmental?.motion_summary ?? null,
          activity: m.anonymized.environmental?.activity ?? null,
          reading_count: m.readingCount,
        }))
      );

      const { title, description } = describeProduct(productType, region, weekStart, members.length);

      const fullProduct = {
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
          consent: "All data from reporters who explicitly opted in to telemetry data sharing, verified via GroundStamp before inclusion",
          license: "See marketplace listing terms",
        },
      };
      const sample = { ...fullProduct, sources: fullProduct.sources.slice(0, 100) };

      const fullJson = JSON.stringify(fullProduct);
      const fileSizeBytes = new TextEncoder().encode(fullJson).length;
      const price = suggestedPrice(totalDataPoints, weekStart, region);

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
          status: "packaging",
        })
        .select("id")
        .single();

      if (insErr || !inserted) {
        errors.push(`insert data_product failed for ${key}: ${insErr?.message ?? "no row returned"}`);
        continue;
      }

      const productId = inserted.id as string;
      const fullPath = `${productId}/full.json`;
      const samplePath = `${productId}/sample.json`;

      const [fullUpload, sampleUpload] = await Promise.all([
        supabase.storage.from("data-products").upload(fullPath, fullJson, { contentType: "application/json", upsert: true }),
        supabase.storage.from("data-products").upload(samplePath, JSON.stringify(sample), { contentType: "application/json", upsert: true }),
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

      productsCreated++;
    }

    await logPipeline(
      supabase,
      errors.length ? "partial" : "success",
      { eligible_count: eligible.length, loaded_count: loaded.length, group_count: groups.size, errors },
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
