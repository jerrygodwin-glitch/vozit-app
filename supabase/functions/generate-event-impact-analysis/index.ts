import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { type AdRecord, loadSensitiveExclusions, findSensitiveMatch, eventGridId, buildEventImpactAnalysis, MIN_EVENT_REPORTERS, eventImpactPrice } from "../_shared/advertising-coarsen.ts";

// Event Impact Analysis (Prompt 6, advertising sub-pipeline). The prompt
// asks for this to be "ON-DEMAND -- triggered when a cluster of 10+
// verified reports appears in the same geographic area within 24 hours."
// Built as a frequent poll (every 15 minutes, see the cron migration)
// rather than a synchronous database trigger, so it stays fully automated
// (no human step) while detecting a real event within 15 minutes of the
// 10th qualifying report -- "on-demand" enough for a data product, not a
// live feed.
//
// Eligibility (2026-12-30): "verified" here means reports.status =
// 'published', not reports.groundstamp_verified_at -- GroundStamp is a
// separate, not-yet-built video-verification product, and nothing writes
// to that column today, so gating cluster detection on it meant this
// function could never detect a single event. See the matching note in
// package-data-products/index.ts.
//
// Two different thresholds are used deliberately:
//   - 10+ published reports (any consent status) in the same ~11km area
//     within 24h is what makes this an "event" worth analyzing at all --
//     this is just detecting that something newsworthy happened, using
//     each report's own public location (reports.location_lat/lng), not
//     gated by telemetry consent.
//   - Once detected, the actual packaged product only uses
//     advertising-consented, coarsened telemetry, and needs at least 25
//     unique contributors before it's aggregated enough to sell -- lower
//     than the general 50-reporter floor (events are inherently more
//     localized/time-boxed than a routine weekly batch), but still well
//     above "a handful of individual traces." If fewer than 25 reporters
//     consented, no product is created for that event at all.
//
// Auth: machine-to-machine, same CRON_SECRET pattern as every other
// pipeline function.

const CLUSTER_DETECTION_MIN_REPORTS = 10;
const CLUSTER_DETECTION_WINDOW_HOURS = 24;
const MIN_CONTRIBUTING_REPORTERS = MIN_EVENT_REPORTERS;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function logPipeline(supabase: SupabaseClient, status: "success" | "partial" | "error", details: unknown, productsCreated: number, error: string | null) {
  await supabase.from("pipeline_logs").insert({ operation: "generate-event-impact-analysis", status, details, products_created: productsCreated, error });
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
  const samplePath = `${productId}/sample.json`;
  const [fullUpload, sampleUpload] = await Promise.all([
    supabase.storage.from("data-products-advertising").upload(fullPath, fullJson, { contentType: "application/json", upsert: true }),
    supabase.storage.from("data-products-advertising").upload(samplePath, fullJson, { contentType: "application/json", upsert: true }),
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
    const since = new Date(Date.now() - CLUSTER_DETECTION_WINDOW_HOURS * 3600000).toISOString();
    const { data: recentPublished, error: repErr } = await supabase
      .from("reports")
      .select("id, category, created_at, location_lat, location_lng")
      .eq("status", "published")
      .not("location_lat", "is", null)
      .not("location_lng", "is", null)
      .gte("created_at", since);
    if (repErr) throw repErr;

    const clusters = new Map<string, typeof recentPublished>();
    for (const r of recentPublished ?? []) {
      const grid = eventGridId(Number(r.location_lat), Number(r.location_lng));
      if (!clusters.has(grid)) clusters.set(grid, []);
      (clusters.get(grid) as any[]).push(r);
    }

    const qualifyingClusters = Array.from(clusters.entries()).filter(([, members]) => (members as any[]).length >= CLUSTER_DETECTION_MIN_REPORTS);

    if (qualifyingClusters.length === 0) {
      await logPipeline(supabase, "success", { clusters_checked: clusters.size }, 0, null);
      return jsonResponse({ ok: true, products_created: 0, message: "no qualifying event clusters this pass" });
    }

    const exclusions = await loadSensitiveExclusions(supabase);

    for (const [grid, triggerReports] of qualifyingClusters) {
      const members = triggerReports as any[];
      const times = members.map((m) => new Date(m.created_at).getTime());
      const eventStart = new Date(Math.min(...times));
      const eventEnd = new Date(Math.max(...times));

      // Idempotency: same grid + same event start already produced --
      // this cluster was handled on an earlier 15-minute pass.
      const { data: existing } = await supabase
        .from("data_products")
        .select("id")
        .eq("product_type", "event_impact_analysis")
        .eq("region", grid)
        .eq("time_range_start", eventStart.toISOString())
        .maybeSingle();
      if (existing) continue;

      const categoryCounts: Record<string, number> = {};
      for (const m of members) categoryCounts[m.category ?? "other"] = (categoryCounts[m.category ?? "other"] ?? 0) + 1;
      const dominantCategory = Object.entries(categoryCounts).sort(([, a], [, b]) => b - a)[0]?.[0] ?? "other";

      const beforeWindowStart = new Date(eventStart.getTime() - 24 * 3600000);
      const afterWindowEnd = new Date(eventEnd.getTime() + 24 * 3600000);

      // Gather advertising-consented, coarsened telemetry for this grid
      // across before/during/after. Independent query from the detection
      // step above -- detection used ANY verified report's public
      // location; the sellable content only ever uses
      // advertising-consented telemetry.
      const { data: windowReports, error: wrErr } = await supabase
        .from("reports")
        .select("id, created_at, duration_seconds")
        .eq("status", "published")
        .gte("created_at", beforeWindowStart.toISOString())
        .lte("created_at", afterWindowEnd.toISOString());
      if (wrErr) {
        errors.push(`window reports query failed for ${grid}: ${wrErr.message}`);
        continue;
      }
      const windowReportIds = (windowReports ?? []).map((r: any) => r.id);
      if (windowReportIds.length === 0) continue;
      const windowMetaById = new Map((windowReports ?? []).map((r: any) => [r.id, r]));

      const { data: packages } = await supabase
        .from("telemetry_packages")
        .select("report_id, user_id, anonymized_storage_path, reading_count")
        .in("report_id", windowReportIds);

      const { data: consents } = await supabase
        .from("telemetry_consent")
        .select("report_id, advertising_consent, revoked_at")
        .in("report_id", windowReportIds);
      const consentedIds = new Set((consents ?? []).filter((c: any) => c.advertising_consent && !c.revoked_at).map((c: any) => c.report_id));

      const allRecords: AdRecord[] = [];
      for (const p of packages ?? []) {
        if (!consentedIds.has(p.report_id)) continue;
        const { data: blob } = await supabase.storage.from("telemetry-anonymized").download(p.anonymized_storage_path);
        if (!blob) continue;
        let anonymized: any;
        try {
          anonymized = JSON.parse(await blob.text());
        } catch {
          continue;
        }
        const gps = anonymized.environmental?.initial_gps;
        if (!gps) continue;
        if (eventGridId(gps.lat, gps.lng) !== grid) continue; // this report's actual (coarsened) location, not just its publicly-listed location, must fall in this event's area
        if (findSensitiveMatch(gps.lat, gps.lng, exclusions)) continue;

        const meta = windowMetaById.get(p.report_id);
        allRecords.push({
          reportId: p.report_id,
          userId: p.user_id,
          readingCount: p.reading_count ?? 0,
          timestampUtc: meta.created_at,
          hourBucket: "",
          gridId: grid,
          eventGridId: grid,
          durationSeconds: meta.duration_seconds ?? null,
          activity: anonymized.environmental?.activity ?? null,
          pressureAvg: anonymized.environmental?.pressure_range?.avg ?? null,
        });
      }

      const uniqueUsers = new Set(allRecords.map((r) => r.userId));
      if (uniqueUsers.size < MIN_CONTRIBUTING_REPORTERS) {
        await logCompliance(
          supabase,
          "aggregation_minimum_enforced",
          { product_type: "event_impact_analysis", area: grid, unique_reporters: uniqueUsers.size, minimum_required: MIN_CONTRIBUTING_REPORTERS, outcome: "skipped -- below minimum" },
          "general"
        );
        continue;
      }

      let beforeCount = 0, duringCount = 0, afterCount = 0;
      for (const r of allRecords) {
        const t = new Date(r.timestampUtc).getTime();
        if (t < eventStart.getTime()) beforeCount++;
        else if (t <= eventEnd.getTime()) duringCount++;
        else afterCount++;
      }

      const content = buildEventImpactAnalysis(allRecords, grid, eventStart, eventEnd, beforeCount, duringCount, afterCount);
      const totalDataPoints = allRecords.reduce((s, r) => s + (r.readingCount || 1), 0);
      const price = eventImpactPrice(uniqueUsers.size);
      const label = dominantCategory === "crisis" ? "Crisis Event Impact Analysis" : dominantCategory === "politics" ? "Civic Event Impact Analysis" : "Event Impact Analysis";

      const { data: inserted, error: insErr } = await supabase
        .from("data_products")
        .insert({
          product_type: "event_impact_analysis",
          title: `${label}: ${grid}, ${eventStart.toISOString().slice(0, 10)}`,
          description: `Before/during/after mobility impact analysis for a real-world event covered by ${members.length} published VozIt reports in the same area within 24 hours. Built from ${uniqueUsers.size} consent-verified contributors who explicitly opted in to advertising-tier sharing.`,
          region: grid,
          time_range_start: eventStart.toISOString(),
          time_range_end: eventEnd.toISOString(),
          report_count: allRecords.length,
          data_point_count: totalDataPoints,
          contributing_users: uniqueUsers.size,
          file_size_bytes: new TextEncoder().encode(JSON.stringify(content)).length,
          suggested_price: price,
          marketplace_tags: ["event impact", "breaking", "time-sensitive", "event analysis"],
          pricing_model: "one_time",
          subscription_scope: null,
          status: "packaging",
        })
        .select("id")
        .single();
      if (insErr || !inserted) {
        errors.push(`insert event_impact_analysis failed for ${grid}: ${insErr?.message ?? "no row"}`);
        continue;
      }
      await logCompliance(supabase, "aggregation_minimum_enforced", { product_type: "event_impact_analysis", area: grid, unique_reporters: uniqueUsers.size, minimum_required: MIN_CONTRIBUTING_REPORTERS, outcome: "created" }, "general", inserted.id);
      const junctionMembers = allRecords.map((r) => ({ reportId: r.reportId, userId: r.userId, readingCount: r.readingCount }));
      await finalizeAdProduct(supabase, inserted.id, content, junctionMembers, totalDataPoints, errors);
      productsCreated++;
    }

    await logPipeline(supabase, errors.length ? "partial" : "success", { clusters_checked: clusters.size, qualifying_clusters: qualifyingClusters.length, errors }, productsCreated, errors.length ? errors.join("; ") : null);
    return jsonResponse({ ok: true, products_created: productsCreated, errors });
  } catch (e) {
    const message = String((e as Error)?.message ?? e);
    await logPipeline(supabase, "error", {}, productsCreated, message);
    return jsonResponse({ ok: false, error: message }, 500);
  }
});
