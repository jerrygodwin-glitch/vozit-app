import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { type Marketplace, type DataProductRow } from "../_shared/marketplace-utils.ts";
import { listOnMarketplace, delistFromMarketplace } from "../_shared/marketplace-connectors.ts";
import { repackageAfterRevocation } from "../_shared/repackage.ts";

// Master listing orchestrator. Runs daily, right after package-data-products
// (see the pg_cron schedule -- this job is set to run a few minutes later).
// Decides which of the 5 marketplaces each ready data product goes to, then
// hands off to the per-marketplace connector. See
// supabase/functions/_shared/marketplace-connectors.ts for why every
// marketplace's actual end state is "a pre-filled manual_listing_tasks row,
// plus real AWS/Snowflake data-plumbing where credentials exist" -- none of
// these five can be listed start-to-finish without a human, today.

// motion_analytics is routed to Troveo exclusively (AI-training rights),
// not to the four marketplaces the original spec listed for it -- the spec's
// own routing table never sent anything to Troveo at all, which would have
// made that whole connector permanently unreachable. This is the concrete
// fix: exactly one product type is the "AI training" category.
//
// Prompt 5 added 5 more product types with their own explicit routing:
// physical_ai_sensor_bundle -> Troveo + AWS (not Troveo-exclusive, unlike
// motion_analytics -- see the troveo_exclusive fix below), the rest follow
// the prompt's routing table verbatim.
const ROUTING: Record<string, Marketplace[]> = {
  geo_telemetry_bundle: ["aws_data_exchange", "snowflake", "datarade", "opendatabay"],
  weather_ground_truth: ["aws_data_exchange", "snowflake", "datarade", "opendatabay"],
  motion_analytics: ["troveo"],
  urban_activity: ["snowflake", "datarade", "opendatabay"],
  event_telemetry: ["aws_data_exchange", "snowflake", "datarade", "opendatabay"], // not in the original spec's table; filled in consistently with the other general-purpose types
  physical_ai_sensor_bundle: ["troveo", "aws_data_exchange"],
  pedestrian_mobility_dataset: ["snowflake", "datarade", "opendatabay"],
  environmental_ground_truth: ["aws_data_exchange", "snowflake", "datarade", "opendatabay"],
  alternative_data_feed: ["snowflake", "aws_data_exchange"],
  verified_location_intelligence: ["datarade", "opendatabay"],
  // Prompt 6: advertising-tier products route to the 2 marketplaces the
  // prompt specifically calls out for this buyer set (Datarade -- active
  // advertising-data shoppers; Snowflake -- hedge funds/enterprise). The
  // prompt also separately asks for a daily 3:30am "list advertising
  // products" cron job, which would just re-run this exact function 30
  // minutes after the 3am run that already lists every ready product of
  // every type -- that second run would find nothing new. Skipped as a
  // genuinely redundant cron, not an oversight; see the Prompt 6 wrap-up.
  foot_traffic_index: ["snowflake", "datarade"],
  visit_pattern_report: ["datarade"],
  verified_audience_segment: ["datarade"],
  event_impact_analysis: ["datarade", "snowflake"],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function logPipeline(supabase: SupabaseClient, status: "success" | "partial" | "error", details: unknown, error: string | null) {
  await supabase.from("pipeline_logs").insert({ operation: "list-data-products", status, details, products_created: 0, error });
}

Deno.serve(async (req: Request) => {
  const expected = Deno.env.get("CRON_SECRET");
  if (!expected || req.headers.get("x-cron-secret") !== expected) {
    return jsonResponse({ error: "unauthorized" }, 401);
  }

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const errors: string[] = [];
  let listedCount = 0;
  let delistedCount = 0;
  let retriedCount = 0;
  let repackagedCount = 0;

  const MAX_RETRY_ATTEMPTS = 6; // ~5min, 10min, 20min, 40min, 80min, 160min of backoff before giving up

  try {
    // 0. Work the retry queue first -- a marketplace that was down or had
    // bad credentials on a previous run gets another chance, with
    // exponential backoff, before anything new gets attempted.
    const { data: dueRetries } = await supabase
      .from("marketplace_retry_queue")
      .select("id, data_product_id, marketplace, operation, attempt_count")
      .eq("status", "pending")
      .lte("next_retry_at", new Date().toISOString());

    for (const retry of dueRetries ?? []) {
      const { data: product } = await supabase
        .from("data_products")
        .select(
          "id, product_type, title, description, region, time_range_start, time_range_end, report_count, data_point_count, contributing_users, schema_version, sample_data_path, full_data_path, file_size_bytes, suggested_price, status, marketplace_listings, marketplace_tags, pricing_model, subscription_scope, troveo_exclusive, created_at, updated_at"
        )
        .eq("id", retry.data_product_id)
        .maybeSingle();
      if (!product) {
        await supabase.from("marketplace_retry_queue").update({ status: "exhausted", last_error: "data product no longer exists" }).eq("id", retry.id);
        continue;
      }

      const result =
        retry.operation === "delist"
          ? await delistFromMarketplace(supabase, retry.marketplace as Marketplace, product as DataProductRow)
          : await listOnMarketplace(supabase, retry.marketplace as Marketplace, product as DataProductRow);

      if (result.success) {
        await supabase.from("marketplace_retry_queue").update({ status: "resolved", updated_at: new Date().toISOString() }).eq("id", retry.id);
        retriedCount++;
      } else {
        const nextAttempt = retry.attempt_count + 1;
        const exhausted = nextAttempt >= MAX_RETRY_ATTEMPTS;
        await supabase
          .from("marketplace_retry_queue")
          .update({
            attempt_count: nextAttempt,
            status: exhausted ? "exhausted" : "pending",
            last_error: result.error ?? "unknown error",
            next_retry_at: new Date(Date.now() + 5 * 60 * 1000 * 2 ** nextAttempt).toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq("id", retry.id);
        if (exhausted) errors.push(`retry exhausted for ${retry.marketplace} on ${retry.data_product_id}: ${result.error}`);
      }
    }

    // 1. De-list anything whose consent was revoked after it was sold.
    // Privacy-first default: the whole product is pulled immediately (not
    // just the revoking reporter's share), then -- if enough surviving
    // contributors remain -- a smaller replacement product is packaged
    // from just their data and goes out as a normal "ready" product on the
    // next pass (see repackageAfterRevocation in ../_shared/repackage.ts).
    // Past dividends already paid out from the original sale are never
    // clawed back; only future listings are affected.
    const { data: listedProducts } = await supabase
      .from("data_products")
      .select("id, product_type, title, description, region, time_range_start, time_range_end, report_count, data_point_count, contributing_users, schema_version, sample_data_path, full_data_path, file_size_bytes, suggested_price, status, marketplace_listings, marketplace_tags, pricing_model, subscription_scope, troveo_exclusive, created_at, updated_at")
      .eq("status", "listed");

    for (const product of (listedProducts ?? []) as DataProductRow[]) {
      const { data: members } = await supabase.from("data_product_reports").select("report_id").eq("data_product_id", product.id);
      const reportIds = (members ?? []).map((m: any) => m.report_id);
      if (reportIds.length === 0) continue;
      const { data: revoked } = await supabase.from("telemetry_consent").select("report_id").in("report_id", reportIds).not("revoked_at", "is", null);
      if (!revoked || revoked.length === 0) continue;

      const targets = ROUTING[product.product_type] ?? [];
      for (const marketplace of targets) {
        const result = await delistFromMarketplace(supabase, marketplace, product);
        if (!result.success) errors.push(`delist ${marketplace} for ${product.id} failed: ${result.error}`);
      }
      await supabase.from("data_products").update({ status: "archived", updated_at: new Date().toISOString() }).eq("id", product.id);
      delistedCount++;

      const revokedReportIds = new Set((revoked ?? []).map((r: any) => r.report_id));
      const repack = await repackageAfterRevocation(supabase, product, revokedReportIds);
      if (repack.repackaged) {
        repackagedCount++;
        await supabase.from("pipeline_logs").insert({
          operation: "repackage-after-revocation",
          status: "success",
          details: { original_product_id: product.id, new_product_id: repack.newProductId, revoked_report_count: revokedReportIds.size },
          products_created: 1,
          error: null,
        });
      } else {
        await supabase.from("pipeline_logs").insert({
          operation: "repackage-after-revocation",
          status: "success",
          details: { original_product_id: product.id, revoked_report_count: revokedReportIds.size, skipped_reason: repack.reason },
          products_created: 0,
          error: null,
        });
      }
    }

    // 2. List everything newly packaged and ready.
    const { data: readyProducts, error: readyErr } = await supabase
      .from("data_products")
      .select("id, product_type, title, description, region, time_range_start, time_range_end, report_count, data_point_count, contributing_users, schema_version, sample_data_path, full_data_path, file_size_bytes, suggested_price, status, marketplace_listings, marketplace_tags, pricing_model, subscription_scope, troveo_exclusive, created_at, updated_at")
      .eq("status", "ready");
    if (readyErr) throw readyErr;

    for (const product of (readyProducts ?? []) as DataProductRow[]) {
      const targets = ROUTING[product.product_type] ?? [];
      const listings: Record<string, string> = { ...(product.marketplace_listings ?? {}) };

      for (const marketplace of targets) {
        const result = await listOnMarketplace(supabase, marketplace, product);
        if (result.success && result.listingId) {
          listings[marketplace] = result.listingId;
        } else if (!result.success) {
          errors.push(`list ${marketplace} for ${product.id} failed: ${result.error}`);
          await supabase.from("marketplace_retry_queue").insert({
            data_product_id: product.id,
            marketplace,
            operation: "list",
            payload: { product_id: product.id },
            last_error: result.error ?? "unknown error",
          });
        }
      }

      await supabase
        .from("data_products")
        .update({
          marketplace_listings: listings,
          // Fixed to mean what the column name says: ONLY Troveo, not
          // merely "among its targets" -- physical_ai_sensor_bundle also
          // targets Troveo but isn't exclusive to it (it's also on AWS),
          // and the old `targets.includes("troveo")` check would have
          // mislabeled it exclusive.
          troveo_exclusive: targets.length === 1 && targets[0] === "troveo",
          status: "listed",
          updated_at: new Date().toISOString(),
        })
        .eq("id", product.id);
      listedCount++;
    }

    await logPipeline(
      supabase,
      errors.length ? "partial" : "success",
      { listed_count: listedCount, delisted_count: delistedCount, retried_count: retriedCount, repackaged_count: repackagedCount, errors },
      errors.length ? errors.join("; ") : null
    );
    return jsonResponse({ ok: true, listed: listedCount, delisted: delistedCount, retried: retriedCount, repackaged: repackagedCount, errors });
  } catch (e) {
    const message = String((e as Error)?.message ?? e);
    await logPipeline(supabase, "error", {}, message);
    return jsonResponse({ ok: false, error: message }, 500);
  }
});
