import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import type { DataProductRow } from "./marketplace-utils.ts";
import {
  type AdRecord,
  adGridId,
  buildFootTrafficIndex,
  buildVisitPatternReport,
  buildVerifiedAudienceSegment,
  buildEventImpactAnalysis,
  footTrafficPrice,
  visitPatternPrice,
  audienceSegmentPrice,
  eventImpactPrice,
} from "./advertising-coarsen.ts";

const AD_TIER_TYPES = new Set(["foot_traffic_index", "visit_pattern_report", "verified_audience_segment", "event_impact_analysis"]);

// Builds a smaller replacement data product from a just-archived product's
// SURVIVING contributors, after a consent revocation pulled the whole
// original listing. This is the "separate future job" that
// list-data-products/index.ts explicitly deferred when it was built
// (prompt 2) -- prompt 3 asked for it directly ("update the data product
// to exclude their readings and re-package"), so this is where it lands.
//
// Deliberately a standalone implementation rather than importing from
// package-data-products/index.ts -- that function's packaging loop is
// grouping many candidates into many products at once; this one rebuilds
// exactly one product from a known, already-narrowed set of surviving
// report IDs. Some constants (MIN_REPORTS_PER_PRODUCT) and the JSON shape
// are intentionally kept identical to that file so a repackaged product is
// indistinguishable in structure from a freshly packaged one.

const MIN_REPORTS_PER_PRODUCT = 10;

// Advertising-tier products carry their own, higher aggregation floors
// (Prompt 6) -- reusing the standard tier's floor of 10 here would let a
// repackage silently ship an advertising product well below the minimum
// the original packaging run enforced.
const MIN_REPORTS_PER_AD_TYPE: Record<string, number> = {
  foot_traffic_index: 50,
  visit_pattern_report: 50,
  verified_audience_segment: 100,
  event_impact_analysis: 25,
};

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function isMetroRegion(region: string): boolean {
  // Mirrors package-data-products' METROS list by name check only -- a
  // repackaged product already has its region string fixed (inherited from
  // the archived product), so this just needs to know whether that name
  // looks like one of the named metros (always true in practice, since
  // "Region 38.5N 77.0W"-style fallback labels never match) for the same
  // pricing premium logic.
  return !/^Region /.test(region);
}

// Mirrors package-data-products' per-type base rate (Prompt 5) so a
// repackaged premium product (physical_ai_sensor_bundle, environmental_
// ground_truth, verified_location_intelligence) doesn't silently fall
// back to the original $0.001/reading rate after a consent revocation.
// Event-premium (3x for crisis/politics-majority batches) is intentionally
// NOT recomputed here -- that would need re-reading every surviving
// report's category and redoing the majority check, and this path only
// ever repackages what already existed, never appends something new that
// could change the outcome.
const BASE_RATE_PER_READING: Record<string, number> = {
  physical_ai_sensor_bundle: 0.003,
  environmental_ground_truth: 0.002,
  verified_location_intelligence: 0.002,
};

function suggestedPrice(dataPoints: number, periodStart: Date, region: string, productType: string): number {
  const base = dataPoints * (BASE_RATE_PER_READING[productType] ?? 0.001);
  const ageDays = (Date.now() - periodStart.getTime()) / 86400000;
  const recency = ageDays < 7 ? 2 : ageDays < 30 ? 1.5 : 1;
  const metroPremium = isMetroRegion(region) ? 1.5 : 1;
  return Math.max(25, Math.round(base * recency * metroPremium * 100) / 100);
}

export type RepackageResult = { repackaged: boolean; reason?: string; newProductId?: string };

export async function repackageAfterRevocation(
  supabase: SupabaseClient,
  archivedProduct: DataProductRow,
  revokedReportIds: Set<string>
): Promise<RepackageResult> {
  const { data: members, error: membersErr } = await supabase
    .from("data_product_reports")
    .select("report_id, user_id, data_points_contributed")
    .eq("data_product_id", archivedProduct.id);
  if (membersErr) return { repackaged: false, reason: `could not read contributors: ${membersErr.message}` };

  const survivors = (members ?? []).filter((m: any) => !revokedReportIds.has(m.report_id));
  if (survivors.length < MIN_REPORTS_PER_PRODUCT) {
    return { repackaged: false, reason: `only ${survivors.length} surviving report(s), below the minimum of ${MIN_REPORTS_PER_PRODUCT}` };
  }

  const reportIds = survivors.map((s: any) => s.report_id);
  const { data: packages, error: pkgErr } = await supabase
    .from("telemetry_packages")
    .select("report_id, anonymized_storage_path, reading_count")
    .in("report_id", reportIds);
  if (pkgErr) return { repackaged: false, reason: `could not read telemetry packages: ${pkgErr.message}` };

  const { data: reportRows, error: repErr } = await supabase.from("reports").select("id, created_at, duration_seconds").in("id", reportIds);
  if (repErr) return { repackaged: false, reason: `could not read reports: ${repErr.message}` };
  const createdAtByReport = new Map((reportRows ?? []).map((r: any) => [r.id, r.created_at]));
  const durationByReport = new Map((reportRows ?? []).map((r: any) => [r.id, r.duration_seconds]));
  const pkgByReport = new Map((packages ?? []).map((p: any) => [p.report_id, p]));

  const isAdTier = AD_TIER_TYPES.has(archivedProduct.product_type);
  const sources: any[] = [];
  const adRecords: AdRecord[] = [];
  let totalDataPoints = 0;
  const contributingUsersSet = new Set<string>();

  for (const s of survivors) {
    const pkg = pkgByReport.get(s.report_id);
    if (!pkg) continue; // telemetry package vanished since packaging -- skip rather than fail the whole repackage
    const { data: blob, error: dlErr } = await supabase.storage.from("telemetry-anonymized").download(pkg.anonymized_storage_path);
    if (dlErr || !blob) continue;
    let anonymized: any;
    try {
      anonymized = JSON.parse(await blob.text());
    } catch {
      continue;
    }
    const readingCount = pkg.reading_count ?? s.data_points_contributed ?? 1;
    totalDataPoints += readingCount;
    contributingUsersSet.add(s.user_id);
    const timestampUtc = createdAtByReport.get(s.report_id) ?? archivedProduct.time_range_start;

    if (isAdTier) {
      const gps = anonymized.environmental?.initial_gps;
      if (!gps) continue; // no location -- can't place this survivor in an advertising-tier aggregate
      adRecords.push({
        reportId: s.report_id,
        userId: s.user_id,
        readingCount,
        timestampUtc,
        hourBucket: "",
        gridId: adGridId(gps.lat, gps.lng),
        eventGridId: archivedProduct.region, // event_impact_analysis stores its grid id directly in `region`
        durationSeconds: durationByReport.get(s.report_id) ?? null,
        activity: anonymized.environmental?.activity ?? null,
        pressureAvg: anonymized.environmental?.pressure_range?.avg ?? null,
      });
      continue; // advertising-tier never builds the generic sources[] shape below
    }

    sources.push({
      source_hash: await sha256Hex(s.user_id),
      report_timestamp_utc: timestampUtc,
      gps: anonymized.environmental?.initial_gps ?? null,
      gps_path: anonymized.environmental?.gps_path ?? [],
      altitude_range: anonymized.environmental?.altitude_range ?? null,
      pressure_range: anonymized.environmental?.pressure_range ?? null,
      motion_summary: anonymized.environmental?.motion_summary ?? null,
      activity: anonymized.environmental?.activity ?? null,
      reading_count: readingCount,
      user_id: s.user_id,
      report_id: s.report_id,
    });
  }

  if (isAdTier) {
    const minForType = MIN_REPORTS_PER_AD_TYPE[archivedProduct.product_type] ?? MIN_REPORTS_PER_PRODUCT;
    const uniqueSurvivors = new Set(adRecords.map((r) => r.userId)).size;
    if (uniqueSurvivors < minForType) {
      return { repackaged: false, reason: `only ${uniqueSurvivors} surviving unique contributor(s) with usable location, below the minimum of ${minForType} for ${archivedProduct.product_type}` };
    }
  }

  if (!isAdTier && sources.length < MIN_REPORTS_PER_PRODUCT) {
    return { repackaged: false, reason: `only ${sources.length} surviving report(s) had a readable anonymized package, below the minimum of ${MIN_REPORTS_PER_PRODUCT}` };
  }

  const weekStart = new Date(archivedProduct.time_range_start);
  const weekEnd = new Date(archivedProduct.time_range_end);
  const isSubscription = archivedProduct.pricing_model === "subscription";
  const uniqueAdUsers = new Set(adRecords.map((r) => r.userId));

  if (isAdTier) {
    // verified_audience_segment's identity (segment_id/label/definition) is
    // only ever written once, into the original full.json -- recover it
    // from the archived product's own file rather than re-parsing it out
    // of the title string.
    let segmentMeta = { segmentId: archivedProduct.id, segmentLabel: archivedProduct.title, definition: archivedProduct.description };
    if (archivedProduct.product_type === "verified_audience_segment" && archivedProduct.full_data_path) {
      const { data: origBlob } = await supabase.storage.from("data-products-advertising").download(archivedProduct.full_data_path);
      if (origBlob) {
        try {
          const orig = JSON.parse(await origBlob.text());
          segmentMeta = { segmentId: orig.segment_id ?? segmentMeta.segmentId, segmentLabel: orig.segment_label ?? segmentMeta.segmentLabel, definition: orig.definition ?? segmentMeta.definition };
        } catch {
          /* fall back to the title-derived defaults above */
        }
      }
    }

    const fullProductAd =
      archivedProduct.product_type === "foot_traffic_index"
        ? buildFootTrafficIndex(adRecords, archivedProduct.region, weekStart, weekEnd)
        : archivedProduct.product_type === "visit_pattern_report"
        ? buildVisitPatternReport(adRecords, archivedProduct.region, weekStart, weekEnd, [] /* cross-visitation needs the full contemporaneous batch, not available on a single-product repackage -- see repackage.ts header */)
        : archivedProduct.product_type === "verified_audience_segment"
        ? buildVerifiedAudienceSegment({ ...segmentMeta, matchingUserIds: uniqueAdUsers, matchingRecords: adRecords }, weekStart, weekEnd)
        : buildEventImpactAnalysis(
            adRecords,
            archivedProduct.region,
            weekStart,
            weekEnd,
            adRecords.filter((r) => new Date(r.timestampUtc).getTime() < weekStart.getTime()).length,
            adRecords.filter((r) => { const t = new Date(r.timestampUtc).getTime(); return t >= weekStart.getTime() && t <= weekEnd.getTime(); }).length,
            adRecords.filter((r) => new Date(r.timestampUtc).getTime() > weekEnd.getTime()).length
          );

    (fullProductAd as any).metadata.note = `${(fullProductAd as any).metadata.note} Repackaged ${new Date().toISOString().slice(0, 10)} after a contributor revoked consent; ${revokedReportIds.size} report(s) removed from the original product.`;

    const adPrice =
      archivedProduct.product_type === "foot_traffic_index"
        ? footTrafficPrice(uniqueAdUsers.size)
        : archivedProduct.product_type === "visit_pattern_report"
        ? visitPatternPrice(uniqueAdUsers.size)
        : archivedProduct.product_type === "verified_audience_segment"
        ? audienceSegmentPrice(uniqueAdUsers.size)
        : eventImpactPrice(uniqueAdUsers.size);

    const fullJsonAd = JSON.stringify(fullProductAd);
    const fileSizeBytesAd = new TextEncoder().encode(fullJsonAd).length;

    const { data: insertedAd, error: insErrAd } = await supabase
      .from("data_products")
      .insert({
        product_type: archivedProduct.product_type,
        title: `${archivedProduct.title} (updated)`,
        description: `${archivedProduct.description} Updated after a contributor revoked telemetry consent; the revoked reports' data has been removed.`,
        region: archivedProduct.region,
        time_range_start: archivedProduct.time_range_start,
        time_range_end: archivedProduct.time_range_end,
        report_count: adRecords.length,
        data_point_count: totalDataPoints,
        contributing_users: uniqueAdUsers.size,
        schema_version: archivedProduct.schema_version,
        file_size_bytes: fileSizeBytesAd,
        suggested_price: adPrice,
        marketplace_tags: archivedProduct.marketplace_tags ?? [],
        pricing_model: archivedProduct.pricing_model ?? "one_time",
        subscription_scope: archivedProduct.subscription_scope ?? null,
        status: "packaging",
      })
      .select("id")
      .single();
    if (insErrAd || !insertedAd) return { repackaged: false, reason: `insert failed: ${insErrAd?.message ?? "no row returned"}` };

    const newAdProductId = insertedAd.id as string;
    const fullPathAd = `${newAdProductId}/full.json`;
    const samplePathAd = `${newAdProductId}/sample.json`;
    const [fullUploadAd, sampleUploadAd] = await Promise.all([
      supabase.storage.from("data-products-advertising").upload(fullPathAd, fullJsonAd, { contentType: "application/json", upsert: true }),
      supabase.storage.from("data-products-advertising").upload(samplePathAd, fullJsonAd, { contentType: "application/json", upsert: true }),
    ]);
    if (fullUploadAd.error || sampleUploadAd.error) {
      return { repackaged: false, reason: `storage upload failed: ${fullUploadAd.error?.message ?? sampleUploadAd.error?.message}` };
    }
    await supabase
      .from("data_products")
      .update({ sample_data_path: samplePathAd, full_data_path: fullPathAd, status: "ready", updated_at: new Date().toISOString() })
      .eq("id", newAdProductId);

    const junctionRowsAd = adRecords.map((r) => ({
      data_product_id: newAdProductId,
      report_id: r.reportId,
      user_id: r.userId,
      data_points_contributed: r.readingCount,
      revenue_share_weight: totalDataPoints > 0 ? r.readingCount / totalDataPoints : 1 / adRecords.length,
    }));
    await supabase.from("data_product_reports").insert(junctionRowsAd);

    return { repackaged: true, newProductId: newAdProductId };
  }

  // alternative_data_feed's whole pitch is "no raw GPS traces" -- the
  // generic sources[] rebuild below carries gps_path/altitude_range/etc,
  // which would silently reintroduce exactly what that product type
  // promises buyers it never includes. Rebuild it as the same day-bucketed
  // index package-data-products.ts produces instead.
  const fullProduct: any =
    archivedProduct.product_type === "alternative_data_feed"
      ? (() => {
          const byDay = new Map<string, { reportCount: number; dataPoints: number }>();
          for (const s of sources) {
            const day = new Date(s.report_timestamp_utc).toISOString().slice(0, 10);
            const bucket = byDay.get(day) ?? { reportCount: 0, dataPoints: 0 };
            bucket.reportCount++;
            bucket.dataPoints += s.reading_count || 1;
            byDay.set(day, bucket);
          }
          return {
            schema_version: archivedProduct.schema_version,
            product_type: archivedProduct.product_type,
            scope: archivedProduct.subscription_scope ?? "metro",
            region: archivedProduct.region,
            time_range: { start: archivedProduct.time_range_start, end: archivedProduct.time_range_end },
            contributing_sources: contributingUsersSet.size,
            time_series: Array.from(byDay.entries())
              .sort(([a], [b]) => (a < b ? -1 : 1))
              .map(([date, v]) => ({ date, report_count: v.reportCount, data_point_count: v.dataPoints })),
            metadata: {
              note: `Repackaged ${new Date().toISOString().slice(0, 10)} after a contributor revoked consent; ${revokedReportIds.size} report(s) removed from the original feed. No individual GPS traces are included in this feed.`,
              consent: "All data is from reporters who gave a separate, specific advertising/retail-use consent at upload time; revoking consent removes that reporter's data from future feeds.",
              license: "See marketplace listing terms -- subscription product, billed monthly.",
            },
          };
        })()
      : {
          schema_version: archivedProduct.schema_version,
          product_type: archivedProduct.product_type,
          region: archivedProduct.region,
          time_range: { start: archivedProduct.time_range_start, end: archivedProduct.time_range_end },
          data_points: totalDataPoints,
          contributing_sources: contributingUsersSet.size,
          sources: sources.map(({ user_id, report_id, ...rest }) => rest), // strip internal-only fields before publishing
          metadata: {
            collection_method: "VozIt citizen journalism app -- consented capture during eyewitness video recording",
            anonymization:
              "GPS rounded to 3 decimal places (~110m); user IDs hashed; per-second sensor traces dropped entirely, aggregate rollups only; no PII included",
            consent: "All data is from reporters who gave a separate, specific consent at upload time; revoking consent removes that reporter's data from future products.",
            license: "See marketplace listing terms",
            note: `Repackaged ${new Date().toISOString().slice(0, 10)} after a contributor revoked consent; ${revokedReportIds.size} report(s) removed from the original product.`,
          },
        };
  const sample = Array.isArray(fullProduct.sources) ? { ...fullProduct, sources: fullProduct.sources.slice(0, 100) } : fullProduct;
  const fullJson = JSON.stringify(fullProduct);
  const fileSizeBytes = new TextEncoder().encode(fullJson).length;
  const price = isSubscription ? archivedProduct.suggested_price ?? 500 : suggestedPrice(totalDataPoints, weekStart, archivedProduct.region, archivedProduct.product_type);

  const { data: inserted, error: insErr } = await supabase
    .from("data_products")
    .insert({
      product_type: archivedProduct.product_type,
      title: `${archivedProduct.title} (updated)`,
      description: `${archivedProduct.description} Updated after a contributor revoked telemetry consent; the revoked reports' data has been removed.`,
      region: archivedProduct.region,
      time_range_start: archivedProduct.time_range_start,
      time_range_end: archivedProduct.time_range_end,
      report_count: sources.length,
      data_point_count: totalDataPoints,
      contributing_users: contributingUsersSet.size,
      schema_version: archivedProduct.schema_version,
      file_size_bytes: fileSizeBytes,
      suggested_price: price,
      marketplace_tags: archivedProduct.marketplace_tags ?? [],
      pricing_model: archivedProduct.pricing_model ?? "one_time",
      subscription_scope: archivedProduct.subscription_scope ?? null,
      status: "packaging",
    })
    .select("id")
    .single();
  if (insErr || !inserted) return { repackaged: false, reason: `insert failed: ${insErr?.message ?? "no row returned"}` };

  const newProductId = inserted.id as string;
  const fullPath = `${newProductId}/full.json`;
  const samplePath = `${newProductId}/sample.json`;

  const [fullUpload, sampleUpload] = await Promise.all([
    supabase.storage.from("data-products").upload(fullPath, fullJson, { contentType: "application/json", upsert: true }),
    supabase.storage.from("data-products").upload(samplePath, JSON.stringify(sample), { contentType: "application/json", upsert: true }),
  ]);
  if (fullUpload.error || sampleUpload.error) {
    return { repackaged: false, reason: `storage upload failed: ${fullUpload.error?.message ?? sampleUpload.error?.message}` };
  }

  await supabase
    .from("data_products")
    .update({ sample_data_path: samplePath, full_data_path: fullPath, status: "ready", updated_at: new Date().toISOString() })
    .eq("id", newProductId);

  const junctionRows = sources.map((s) => ({
    data_product_id: newProductId,
    report_id: s.report_id,
    user_id: s.user_id,
    data_points_contributed: s.reading_count,
    revenue_share_weight: totalDataPoints > 0 ? s.reading_count / totalDataPoints : 1 / sources.length,
  }));
  await supabase.from("data_product_reports").insert(junctionRows);

  return { repackaged: true, newProductId };
}
