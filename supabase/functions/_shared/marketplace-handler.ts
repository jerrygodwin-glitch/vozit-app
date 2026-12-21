import { createClient } from "jsr:@supabase/supabase-js@2";
import type { Marketplace, DataProductRow } from "./marketplace-utils.ts";
import { listOnMarketplace, delistFromMarketplace } from "./marketplace-connectors.ts";

// Shared by all 5 per-marketplace Edge Functions (marketplace-aws,
// marketplace-snowflake, marketplace-datarade, marketplace-troveo,
// marketplace-opendatabay). Each one is a thin wrapper around this: an
// admin-triggered action (list/update/delist one product, used by the
// orchestrator and for manual on-demand calls) when the shared cron secret
// is present, otherwise treated as an inbound webhook from that
// marketplace and just logged.
//
// None of these five marketplaces has documented webhook signature
// verification I could confirm (see the commit this shipped in for why) --
// AWS Data Exchange likely delivers events via SNS/EventBridge once a real
// subscription exists, but there's no real subscription to verify against
// yet. So webhooks are logged as received, not cryptographically verified.
// Add real verification here once each marketplace's actual webhook setup
// exists.

const PRODUCT_COLUMNS =
  "id, product_type, title, description, region, time_range_start, time_range_end, report_count, data_point_count, contributing_users, schema_version, sample_data_path, full_data_path, file_size_bytes, suggested_price, status, marketplace_listings, troveo_exclusive, created_at, updated_at";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

export function makeMarketplaceHandler(marketplace: Marketplace) {
  return async (req: Request): Promise<Response> => {
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const cronSecret = Deno.env.get("CRON_SECRET");
    const isAdminCall = Boolean(cronSecret) && req.headers.get("x-cron-secret") === cronSecret;

    if (!isAdminCall) {
      // Inbound webhook from the marketplace itself (purchase/lead/access
      // notification) -- logged for manual review, not acted on
      // automatically, since there's nothing in `reports`/`earnings` yet
      // for a real sale to update (no marketplace has ever sold anything).
      let body: unknown = null;
      try {
        body = await req.json();
      } catch {
        body = await req.text().catch(() => null);
      }
      await supabase.from("pipeline_logs").insert({
        operation: `marketplace_webhook_${marketplace}`,
        status: "success",
        details: { headers: Object.fromEntries(req.headers.entries()), body },
        products_created: 0,
        error: null,
      });
      return jsonResponse({ ok: true, received: true });
    }

    let payload: { action?: "list" | "update" | "delist"; data_product_id?: string };
    try {
      payload = await req.json();
    } catch {
      return jsonResponse({ error: "invalid JSON body" }, 400);
    }

    if (!payload.action || !payload.data_product_id) {
      return jsonResponse({ error: "expected { action: 'list' | 'update' | 'delist', data_product_id }" }, 400);
    }

    const { data: product, error: fetchErr } = await supabase.from("data_products").select(PRODUCT_COLUMNS).eq("id", payload.data_product_id).single();
    if (fetchErr || !product) {
      return jsonResponse({ error: `data product not found: ${fetchErr?.message ?? "no row"}` }, 404);
    }

    const result =
      payload.action === "delist"
        ? await delistFromMarketplace(supabase, marketplace, product as DataProductRow)
        : await listOnMarketplace(supabase, marketplace, product as DataProductRow);

    return jsonResponse({ ok: result.success, ...result });
  };
}
