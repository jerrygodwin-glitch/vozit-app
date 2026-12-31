import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import {
  type AdRecord,
  type SegmentDefinition,
  loadSensitiveExclusions,
  findSensitiveMatch,
  adGridId,
  hourBucket,
  buildFootTrafficIndex,
  buildVisitPatternReport,
  buildVerifiedAudienceSegment,
  MIN_UNIQUE_REPORTERS,
  MIN_SEGMENT_REPORTERS,
  footTrafficPrice,
  visitPatternPrice,
  audienceSegmentPrice,
} from "../_shared/advertising-coarsen.ts";

// Advertising / location-intelligence sub-pipeline (Prompt 6). Runs daily
// at 2:30am UTC, 30 minutes after the standard-tier package-data-products
// run. Reads the SAME anonymized telemetry rollups that engine reads, but
// is gated on a completely independent consent flag
// (telemetry_consent.advertising_consent) and applies a second, heavier
// coarsening pass before anything is packaged -- see
// ../_shared/advertising-coarsen.ts for the exact rules.
//
// Eligibility (2026-12-30): published reports + real, non-revoked
// advertising_consent, full stop -- deliberately not gated on
// reports.groundstamp_verified_at (GroundStamp is a separate, not-yet-built
// video-verification product; nothing writes to that column today, so
// gating on it here would mean this function always produces zero
// products). See the matching note in package-data-products/index.ts.
//
// Builds 3 of the 4 advertising product types here (foot_traffic_index,
// visit_pattern_report, verified_audience_segment). The 4th,
// event_impact_analysis, is deliberately a separate function
// (generate-event-impact-analysis) on its own frequent schedule, since it's
// event-triggered rather than a daily/weekly batch.
//
// Auth: machine-to-machine, same CRON_SECRET pattern as every other
// pipeline function.

const CROSS_VISIT_MIN_SHARED = 5; // privacy floor: never surface a co-visitation pair this small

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
  for (const m of METROS) if (lat >= m.latMin && lat <= m.latMax && lng >= m.lngMin && lng <= m.lngMax) return m.name;
  const latBucket = Math.round(lat * 2) / 2;
  const lngBucket = Math.round(lng * 2) / 2;
  return `Region ${Math.abs(latBucket).toFixed(1)}${latBucket >= 0 ? "N" : "S"} ${Math.abs(lngBucket).toFixed(1)}${lngBucket >= 0 ? "E" : "W"}`;
}
function isMetroRegion(region: string): boolean {
  return METROS.some((m) => m.name === region);
}

function weekBucket(d: Date): { key: string; start: Date; end: Date } {
  const day = d.getUTCDay();
  const diffToMonday = (day + 6) % 7;
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diffToMonday));
  const end = new Date(start.getTime() + 7 * 86400000);
  return { key: start.toISOString().slice(0, 10), start, end };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function logPipeline(supabase: SupabaseClient, status: "success" | "partial" | "error", details: unknown, productsCreated: number, error: string | null) {
  await supabase.from("pipeline_logs").insert({ operation: "coarsen-for-advertising", status, details, products_created: productsCreated, error });
}

async function logCompliance(supabase: SupabaseClient, action: string, details: unknown, regulation: string, dataProductId: string | null = null) {
  await supabase.from("compliance_log").insert({ action, details, regulation, data_product_id: dataProductId });
}

async function finalizeAdProduct(
  supabase: SupabaseClient,
  productId: string,
  fullContent: unknown,
  members: Array<{ reportId: string; userId: string; readingCount: number }>,
  totalDataPoints: number,
  errors: string[]
) {
  const fullJson = JSON.stringify(fullContent);
  const fullPath = `${productId}/full.json`;
  const sampleContent = fullContent; // advertising-tier output is already fully aggregated -- no per-record rows to truncate for a "sample"
  const samplePath = `${productId}/sample.json`;

  const [fullUpload, sampleUpload] = await Promise.all([
    supabase.storage.from("data-products-advertising").upload(fullPath, fullJson, { contentType: "application/json", upsert: true }),
    supabase.storage.from("data-products-advertising").upload(samplePath, JSON.stringify(sampleContent), { contentType: "application/json", upsert: true }),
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
    // Attribution for these 4 types is equal-share at sale time (see
    // attribute_data_sale()), which ignores this weight -- stored anyway
    // for a non-null, internally-consistent value.
    revenue_share_weight: totalDataPoints > 0 ? (m.readingCount || 1) / totalDataPoints : 1 / members.length,
  }));
  const { error: juncErr } = await supabase.from("data_product_reports").insert(junctionRows);
  if (juncErr) errors.push(`junction insert failed for ${productId}: ${juncErr.message}`);
}

Deno.serve(async (req: Request) => {
  const expected = Deno.env.get("CRON_SECRET");
  if (!expected || req.headers.get("x-cron-secret") !== expected) {
    return jsonResponse({ error: "unauthorized" }, 401);
  }

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  let productsCreated = 0;
  const errors: string[] = [];

  try {
    const { data: publishedReports, error: repErr } = await supabase
      .from("reports")
      .select("id, created_at, duration_seconds")
      .eq("status", "published");
    if (repErr) throw repErr;
    const reportMeta = new Map((publishedReports ?? []).map((r: any) => [r.id, r]));

    const { data: packages, error: pkgErr } = await supabase
      .from("telemetry_packages")
      .select("report_id, user_id, anonymized_storage_path, reading_count");
    if (pkgErr) throw pkgErr;

    const { data: consents, error: consentErr } = await supabase
      .from("telemetry_consent")
      .select("report_id, advertising_consent, revoked_at");
    if (consentErr) throw consentErr;
    const advertisingConsentedIds = new Set(
      (consents ?? []).filter((c: any) => c.advertising_consent && !c.revoked_at).map((c: any) => c.report_id)
    );

    // Scoped exclusion: only reports already packaged into one of THESE 4
    // advertising-tier types are off the table. A report already used by
    // the standard tier (geo_telemetry_bundle, etc.) is still fair game
    // here -- the two tiers run on independent consent, not a shared
    // "used once, done forever" rule.
    const { data: alreadyRows, error: alreadyErr } = await supabase
      .from("data_product_reports")
      .select("report_id, data_products!inner(product_type)")
      .in("data_products.product_type", ["foot_traffic_index", "visit_pattern_report", "verified_audience_segment"]);
    if (alreadyErr) throw alreadyErr;
    const alreadyIncluded = new Set((alreadyRows ?? []).map((r: any) => r.report_id));

    const eligible = (packages ?? []).filter(
      (p: any) => reportMeta.has(p.report_id) && advertisingConsentedIds.has(p.report_id) && !alreadyIncluded.has(p.report_id)
    );

    await logCompliance(
      supabase,
      "consent_checked",
      { eligible_telemetry_packages: (packages ?? []).length, advertising_consented_reports: advertisingConsentedIds.size, eligible_after_dedup: eligible.length },
      "ccpa"
    );

    if (eligible.length === 0) {
      await logPipeline(supabase, "success", { eligible_count: 0 }, 0, null);
      return jsonResponse({ ok: true, products_created: 0, message: "no advertising-consented telemetry eligible" });
    }

    const exclusions = await loadSensitiveExclusions(supabase);

    const records: AdRecord[] = [];
    let excludedBySensitiveLocation = 0;
    const excludedByCategory: Record<string, number> = {};

    for (const p of eligible) {
      const { data: blob, error: dlErr } = await supabase.storage.from("telemetry-anonymized").download(p.anonymized_storage_path);
      if (dlErr || !blob) {
        errors.push(`download failed for report ${p.report_id}: ${dlErr?.message ?? "no file"}`);
        continue;
      }
      let anonymized: any;
      try {
        anonymized = JSON.parse(await blob.text());
      } catch (e) {
        errors.push(`parse failed for report ${p.report_id}: ${String((e as Error).message ?? e)}`);
        continue;
      }
      const gps = anonymized.environmental?.initial_gps;
      if (!gps) continue;

      const match = findSensitiveMatch(gps.lat, gps.lng, exclusions);
      if (match) {
        excludedBySensitiveLocation++;
        excludedByCategory[match.category] = (excludedByCategory[match.category] ?? 0) + 1;
        continue;
      }

      const meta = reportMeta.get(p.report_id);
      records.push({
        reportId: p.report_id,
        userId: p.user_id,
        readingCount: p.reading_count ?? 0,
        timestampUtc: meta.created_at,
        hourBucket: hourBucket(meta.created_at),
        gridId: adGridId(gps.lat, gps.lng),
        eventGridId: "", // not used by the daily batch -- only generate-event-impact-analysis needs this
        durationSeconds: meta.duration_seconds ?? null,
        activity: anonymized.environmental?.activity ?? null,
        pressureAvg: anonymized.environmental?.pressure_range?.avg ?? null,
      });
    }

    if (excludedBySensitiveLocation > 0) {
      await logCompliance(
        supabase,
        "sensitive_location_excluded",
        { excluded_count: excludedBySensitiveLocation, by_category: excludedByCategory },
        "ftc_sensitive_location"
      );
    }
    await logCompliance(
      supabase,
      "coarsening_applied",
      { records_processed: records.length, gps_precision: "2_decimal_places", timestamp_precision: "1_hour_bucket", motion_sensor_data: "removed", source_identifiers: "removed" },
      "oregon_cpa"
    );

    // ---- Foot Traffic Index (region x week) ----
    const regionGroups = new Map<string, AdRecord[]>();
    for (const r of records) {
      const gps2 = r.gridId.replace("adgrid_", "").split("_").map(Number);
      const region = regionLabel(gps2[0], gps2[1]);
      const wk = weekBucket(new Date(r.timestampUtc));
      const key = `${region}|||${wk.key}`;
      if (!regionGroups.has(key)) regionGroups.set(key, []);
      regionGroups.get(key)!.push(r);
    }
    for (const [key, members] of regionGroups) {
      const [region, weekStartStr] = key.split("|||");
      const uniqueUsers = new Set(members.map((m) => m.userId)).size;
      if (uniqueUsers < MIN_UNIQUE_REPORTERS) continue;
      const weekStart = new Date(weekStartStr);
      const weekEnd = new Date(weekStart.getTime() + 7 * 86400000);
      const content = buildFootTrafficIndex(members, region, weekStart, weekEnd);
      const totalDataPoints = members.reduce((s, m) => s + (m.readingCount || 1), 0);
      const price = footTrafficPrice(uniqueUsers);

      const { data: inserted, error: insErr } = await supabase
        .from("data_products")
        .insert({
          product_type: "foot_traffic_index",
          title: `Foot Traffic Index: ${region}, week of ${weekStartStr}`,
          description: `Aggregated, relative foot-traffic activity index for ${region} -- derived from ${members.length} consented citizen recordings. Not scraped from an app's background location access; every contributor explicitly opted in to advertising-tier sharing.`,
          region,
          time_range_start: weekStart.toISOString(),
          time_range_end: weekEnd.toISOString(),
          report_count: members.length,
          data_point_count: totalDataPoints,
          contributing_users: uniqueUsers,
          file_size_bytes: new TextEncoder().encode(JSON.stringify(content)).length,
          suggested_price: price,
          marketplace_tags: ["foot traffic", "location intelligence", "consent-verified", "advertising"],
          pricing_model: "subscription",
          subscription_scope: "metro",
          status: "packaging",
        })
        .select("id")
        .single();
      if (insErr || !inserted) {
        errors.push(`insert foot_traffic_index failed for ${key}: ${insErr?.message ?? "no row"}`);
        continue;
      }
      await logCompliance(supabase, "aggregation_minimum_enforced", { product_type: "foot_traffic_index", unique_reporters: uniqueUsers, minimum_required: MIN_UNIQUE_REPORTERS }, "general", inserted.id);
      await finalizeAdProduct(supabase, inserted.id, content, members.map((m) => ({ reportId: m.reportId, userId: m.userId, readingCount: m.readingCount })), totalDataPoints, errors);
      productsCreated++;
    }

    // ---- Visit Pattern Report (grid cell x week) + cross-visitation ----
    const gridGroups = new Map<string, AdRecord[]>();
    const userGrids = new Map<string, Set<string>>();
    for (const r of records) {
      const wk = weekBucket(new Date(r.timestampUtc));
      const key = `${r.gridId}|||${wk.key}`;
      if (!gridGroups.has(key)) gridGroups.set(key, []);
      gridGroups.get(key)!.push(r);
      if (!userGrids.has(r.userId)) userGrids.set(r.userId, new Set());
      userGrids.get(r.userId)!.add(r.gridId);
    }
    for (const [key, members] of gridGroups) {
      const [gridId, weekStartStr] = key.split("|||");
      const uniqueUsers = new Set(members.map((m) => m.userId));
      if (uniqueUsers.size < MIN_UNIQUE_REPORTERS) continue;
      const weekStart = new Date(weekStartStr);
      const weekEnd = new Date(weekStart.getTime() + 7 * 86400000);

      const coVisitCounts = new Map<string, number>();
      for (const uid of uniqueUsers) {
        for (const g of userGrids.get(uid) ?? []) {
          if (g === gridId) continue;
          coVisitCounts.set(g, (coVisitCounts.get(g) ?? 0) + 1);
        }
      }
      const crossVisitation = Array.from(coVisitCounts.entries())
        .filter(([, count]) => count >= CROSS_VISIT_MIN_SHARED)
        .sort(([, a], [, b]) => b - a)
        .slice(0, 5)
        .map(([grid_id, shared_visitor_count]) => ({ grid_id, shared_visitor_count }));

      const content = buildVisitPatternReport(members, gridId, weekStart, weekEnd, crossVisitation);
      const totalDataPoints = members.reduce((s, m) => s + (m.readingCount || 1), 0);
      const price = visitPatternPrice(uniqueUsers.size);

      const { data: inserted, error: insErr } = await supabase
        .from("data_products")
        .insert({
          product_type: "visit_pattern_report",
          title: `Visit Pattern Report: ${gridId}, week of ${weekStartStr}`,
          description: `Aggregated visit patterns, dwell indicators, and peak-hour analysis for a ~1.1km area -- derived from ${members.length} consented recordings. Every contributor explicitly opted in to advertising-tier sharing.`,
          region: gridId,
          time_range_start: weekStart.toISOString(),
          time_range_end: weekEnd.toISOString(),
          report_count: members.length,
          data_point_count: totalDataPoints,
          contributing_users: uniqueUsers.size,
          file_size_bytes: new TextEncoder().encode(JSON.stringify(content)).length,
          suggested_price: price,
          marketplace_tags: ["visit patterns", "dwell time", "retail analytics", "commercial real estate"],
          pricing_model: "one_time",
          subscription_scope: null,
          status: "packaging",
        })
        .select("id")
        .single();
      if (insErr || !inserted) {
        errors.push(`insert visit_pattern_report failed for ${key}: ${insErr?.message ?? "no row"}`);
        continue;
      }
      await logCompliance(supabase, "aggregation_minimum_enforced", { product_type: "visit_pattern_report", unique_reporters: uniqueUsers.size, minimum_required: MIN_UNIQUE_REPORTERS }, "general", inserted.id);
      await finalizeAdProduct(supabase, inserted.id, content, members.map((m) => ({ reportId: m.reportId, userId: m.userId, readingCount: m.readingCount })), totalDataPoints, errors);
      productsCreated++;
    }

    // ---- Verified Audience Segment (rule-based, whole eligible pool for the week) ----
    const byWeek = new Map<string, AdRecord[]>();
    for (const r of records) {
      const wk = weekBucket(new Date(r.timestampUtc));
      if (!byWeek.has(wk.key)) byWeek.set(wk.key, []);
      byWeek.get(wk.key)!.push(r);
    }
    for (const [weekKey, weekRecords] of byWeek) {
      const weekStart = new Date(weekKey);
      const weekEnd = new Date(weekStart.getTime() + 7 * 86400000);

      const commuterUsers = new Map<string, AdRecord[]>();
      const weekendUsers = new Map<string, AdRecord[]>();
      const frequentVisitors = new Map<string, Map<string, AdRecord[]>>(); // userId -> gridId -> records

      for (const r of weekRecords) {
        const d = new Date(r.timestampUtc);
        const dow = d.getUTCDay();
        const hour = d.getUTCHours();
        const isWeekday = dow >= 1 && dow <= 5;
        const isRushHour = (hour >= 6 && hour < 9) || (hour >= 16 && hour < 19);
        if (isWeekday && isRushHour) {
          if (!commuterUsers.has(r.userId)) commuterUsers.set(r.userId, []);
          commuterUsers.get(r.userId)!.push(r);
        }
        if (dow === 0 || dow === 6) {
          if (!weekendUsers.has(r.userId)) weekendUsers.set(r.userId, []);
          weekendUsers.get(r.userId)!.push(r);
        }
        if (!frequentVisitors.has(r.userId)) frequentVisitors.set(r.userId, new Map());
        const byGrid = frequentVisitors.get(r.userId)!;
        if (!byGrid.has(r.gridId)) byGrid.set(r.gridId, []);
        byGrid.get(r.gridId)!.push(r);
      }

      const segments: SegmentDefinition[] = [];

      const commuterMatching = Array.from(commuterUsers.entries()).filter(([, recs]) => recs.length >= 3);
      if (commuterMatching.length >= MIN_SEGMENT_REPORTERS) {
        segments.push({
          segmentId: `commuter_${weekKey}`,
          segmentLabel: "Weekday Commuter Pattern",
          definition: ">=3 recordings on weekdays between 6-9am or 4-7pm local-equivalent UTC hours",
          matchingUserIds: new Set(commuterMatching.map(([uid]) => uid)),
          matchingRecords: commuterMatching.flatMap(([, recs]) => recs),
        });
      }

      const weekendMatching = Array.from(weekendUsers.entries()).filter(([, recs]) => recs.length >= 2);
      if (weekendMatching.length >= MIN_SEGMENT_REPORTERS) {
        segments.push({
          segmentId: `weekend_leisure_${weekKey}`,
          segmentLabel: "Weekend Leisure Pattern",
          definition: ">=2 recordings on Saturday or Sunday",
          matchingUserIds: new Set(weekendMatching.map(([uid]) => uid)),
          matchingRecords: weekendMatching.flatMap(([, recs]) => recs),
        });
      }

      const frequentMatching: Array<[string, AdRecord[]]> = [];
      for (const [uid, byGrid] of frequentVisitors) {
        for (const [, recs] of byGrid) {
          if (recs.length >= 3) {
            frequentMatching.push([uid, recs]);
            break; // one qualifying grid is enough to count this user once
          }
        }
      }
      if (frequentMatching.length >= MIN_SEGMENT_REPORTERS) {
        segments.push({
          segmentId: `frequent_area_visitors_${weekKey}`,
          segmentLabel: "Frequent Area Visitors",
          definition: ">=3 recordings in the same ~1.1km area within the week",
          matchingUserIds: new Set(frequentMatching.map(([uid]) => uid)),
          matchingRecords: frequentMatching.flatMap(([, recs]) => recs),
        });
      }

      for (const seg of segments) {
        const content = buildVerifiedAudienceSegment(seg, weekStart, weekEnd);
        const totalDataPoints = seg.matchingRecords.reduce((s, r) => s + (r.readingCount || 1), 0);
        const price = audienceSegmentPrice(seg.matchingUserIds.size);
        const { data: inserted, error: insErr } = await supabase
          .from("data_products")
          .insert({
            product_type: "verified_audience_segment",
            title: `Verified Audience Segment: ${seg.segmentLabel}, week of ${weekKey}`,
            description: `${seg.segmentLabel} -- a behavioral audience segment of ${seg.matchingUserIds.size} consent-verified contributors, built from rule-based movement-pattern definitions over consented recordings. No device IDs or individual traces are included.`,
            region: "Multiple",
            time_range_start: weekStart.toISOString(),
            time_range_end: weekEnd.toISOString(),
            report_count: seg.matchingRecords.length,
            data_point_count: totalDataPoints,
            contributing_users: seg.matchingUserIds.size,
            file_size_bytes: new TextEncoder().encode(JSON.stringify(content)).length,
            suggested_price: price,
            marketplace_tags: ["audience segment", "advertising", "DSP-compatible", "behavioral data"],
            pricing_model: "one_time",
            subscription_scope: null,
            status: "packaging",
          })
          .select("id")
          .single();
        if (insErr || !inserted) {
          errors.push(`insert verified_audience_segment failed for ${seg.segmentId}: ${insErr?.message ?? "no row"}`);
          continue;
        }
        await logCompliance(supabase, "aggregation_minimum_enforced", { product_type: "verified_audience_segment", unique_reporters: seg.matchingUserIds.size, minimum_required: MIN_SEGMENT_REPORTERS }, "general", inserted.id);
        const members = seg.matchingRecords.map((r) => ({ reportId: r.reportId, userId: r.userId, readingCount: r.readingCount }));
        await finalizeAdProduct(supabase, inserted.id, content, members, totalDataPoints, errors);
        productsCreated++;
      }
    }

    await logPipeline(
      supabase,
      errors.length ? "partial" : "success",
      { eligible_count: eligible.length, records_after_exclusion: records.length, excluded_sensitive_location: excludedBySensitiveLocation, errors },
      productsCreated,
      errors.length ? errors.join("; ") : null
    );
    return jsonResponse({ ok: true, products_created: productsCreated, excluded_sensitive_location: excludedBySensitiveLocation, errors });
  } catch (e) {
    const message = String((e as Error)?.message ?? e);
    await logPipeline(supabase, "error", {}, productsCreated, message);
    return jsonResponse({ ok: false, error: message }, 500);
  }
});
