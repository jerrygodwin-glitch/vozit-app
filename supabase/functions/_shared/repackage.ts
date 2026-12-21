import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import type { DataProductRow } from "./marketplace-utils.ts";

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

function suggestedPrice(dataPoints: number, periodStart: Date, region: string): number {
  const base = dataPoints * 0.001;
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

  const { data: reportRows, error: repErr } = await supabase.from("reports").select("id, created_at").in("id", reportIds);
  if (repErr) return { repackaged: false, reason: `could not read reports: ${repErr.message}` };
  const createdAtByReport = new Map((reportRows ?? []).map((r: any) => [r.id, r.created_at]));
  const pkgByReport = new Map((packages ?? []).map((p: any) => [p.report_id, p]));

  const sources: any[] = [];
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
    sources.push({
      source_hash: await sha256Hex(s.user_id),
      report_timestamp_utc: createdAtByReport.get(s.report_id) ?? archivedProduct.time_range_start,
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

  if (sources.length < MIN_REPORTS_PER_PRODUCT) {
    return { repackaged: false, reason: `only ${sources.length} surviving report(s) had a readable anonymized package, below the minimum of ${MIN_REPORTS_PER_PRODUCT}` };
  }

  const weekStart = new Date(archivedProduct.time_range_start);

  const fullProduct = {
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
      consent: "All data from reporters who explicitly opted in to telemetry data sharing, verified via GroundStamp before inclusion",
      license: "See marketplace listing terms",
      note: `Repackaged ${new Date().toISOString().slice(0, 10)} after a contributor revoked consent; ${revokedReportIds.size} report(s) removed from the original product.`,
    },
  };
  const sample = { ...fullProduct, sources: fullProduct.sources.slice(0, 100) };
  const fullJson = JSON.stringify(fullProduct);
  const fileSizeBytes = new TextEncoder().encode(fullJson).length;
  const price = suggestedPrice(totalDataPoints, weekStart, archivedProduct.region);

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
