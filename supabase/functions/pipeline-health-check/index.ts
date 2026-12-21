import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

// Weekly Ground Truth Dividend pipeline health check. Reads real counts
// off every table the pipeline touches; nothing here is fabricated.
//
// "Marketplace credential expiry warnings": no marketplace_credentials
// row has an expiry field at all (the Credentials jsonb is API-key-based,
// not token-based, for every one of the 5 marketplaces) -- so instead of
// faking an expiry check against a field that doesn't exist, this reports
// which marketplaces currently have NO active credentials configured,
// which is the real, checkable equivalent of "needs attention."
//
// "Sends a summary to Jerry's email (or logs it)": no transactional email
// provider (Resend/SendGrid/etc.) exists anywhere in this codebase --
// only Supabase Auth's own built-in emails (password reset, signup
// confirmation), which can't send arbitrary custom content. Taking the
// prompt's own offered fallback: this logs the full report to
// pipeline_logs with status/type 'health_check' rather than building a
// fake "email sent" step. See the Prompt 4 wrap-up for what real email
// delivery would take to add.
//
// Auth: machine-to-machine, verify_jwt=false, same CRON_SECRET pattern.

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const MARKETPLACES = ["aws_data_exchange", "snowflake", "datarade", "troveo", "opendatabay"];

Deno.serve(async (req: Request) => {
  const expected = Deno.env.get("CRON_SECRET");
  if (!expected || req.headers.get("x-cron-secret") !== expected) {
    return jsonResponse({ error: "unauthorized" }, 401);
  }

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  try {
    const [
      productsLast24h,
      pipelineErrorsLast24h,
      listedByMarketplace,
      delistedTasks,
      salesLast24h,
      pendingDividends,
      overdueDividends,
      failedPayouts,
      manualReviewDividends,
      activeCredentials,
      storageRows,
    ] = await Promise.all([
      supabase.from("data_products").select("id, status", { count: "exact" }).gte("created_at", since24h),
      supabase.from("pipeline_logs").select("id, operation, error", { count: "exact" }).eq("status", "error").gte("created_at", since24h),
      supabase.from("data_products").select("marketplace_listings").eq("status", "listed"),
      supabase.from("manual_listing_tasks").select("marketplace", { count: "exact" }).eq("status", "delisted"),
      supabase.from("data_sales").select("gross_amount, marketplace").gte("sale_timestamp", since24h),
      supabase.from("ground_truth_dividends").select("amount", { count: "exact" }).eq("status", "pending_payout"),
      supabase.from("ground_truth_dividends").select("id, amount, created_at", { count: "exact" }).eq("status", "pending_payout").lt("created_at", new Date(Date.now() - 7 * 86400000).toISOString()),
      supabase.from("ground_truth_dividends").select("id", { count: "exact" }).eq("status", "payout_failed"),
      supabase.from("ground_truth_dividends").select("id", { count: "exact" }).in("status", ["manual_review", "compliance_hold", "sanctions_hold"]),
      supabase.from("marketplace_credentials").select("marketplace").eq("is_active", true),
      supabase.schema("storage").from("objects").select("bucket_id, metadata"),
    ]);

    const listingCounts: Record<string, number> = {};
    for (const p of listedByMarketplace.data ?? []) {
      for (const mp of Object.keys(p.marketplace_listings ?? {})) {
        listingCounts[mp] = (listingCounts[mp] ?? 0) + 1;
      }
    }

    const activeMarketplaceSet = new Set((activeCredentials.data ?? []).map((c: any) => c.marketplace));
    const marketplacesNeedingCredentials = MARKETPLACES.filter((m) => !activeMarketplaceSet.has(m));

    const salesTotal = (salesLast24h.data ?? []).reduce((sum: number, s: any) => sum + Number(s.gross_amount), 0);

    // storage.objects isn't guaranteed queryable this way on every project
    // (depends on exposed schema grants) -- degrade gracefully rather than
    // failing the whole health check over a non-critical metric.
    let storageByBucket: Record<string, number> = {};
    if (!storageRows.error) {
      for (const row of storageRows.data ?? []) {
        const size = Number(row.metadata?.size ?? 0);
        storageByBucket[row.bucket_id] = (storageByBucket[row.bucket_id] ?? 0) + size;
      }
    }

    const pendingTotal = (pendingDividends.data ?? []).reduce((sum: number, d: any) => sum + Number(d.amount), 0);
    const overdueTotal = (overdueDividends.data ?? []).reduce((sum: number, d: any) => sum + Number(d.amount), 0);

    const report = {
      generated_at: new Date().toISOString(),
      products_packaged_last_24h: productsLast24h.count ?? 0,
      pipeline_errors_last_24h: pipelineErrorsLast24h.count ?? 0,
      pipeline_errors_detail: (pipelineErrorsLast24h.data ?? []).map((e: any) => ({ operation: e.operation, error: e.error })),
      active_listings_by_marketplace: listingCounts,
      delisted_tasks_total: delistedTasks.count ?? 0,
      sales_last_24h: { count: (salesLast24h.data ?? []).length, total_gross_usd: Math.round(salesTotal * 100) / 100 },
      pending_payouts: { count: pendingDividends.count ?? 0, total_usd: Math.round(pendingTotal * 100) / 100 },
      overdue_pending_payouts_over_7_days: { count: overdueDividends.count ?? 0, total_usd: Math.round(overdueTotal * 100) / 100 },
      failed_payouts_awaiting_retry: failedPayouts.count ?? 0,
      items_needing_manual_review: manualReviewDividends.count ?? 0,
      marketplaces_missing_credentials: marketplacesNeedingCredentials,
      storage_usage_bytes_by_bucket: storageByBucket,
    };

    await supabase.from("pipeline_logs").insert({
      operation: "pipeline-health-check",
      status: "success",
      details: report,
      products_created: 0,
      error: null,
    });

    return jsonResponse({ ok: true, report });
  } catch (e) {
    const message = String((e as Error)?.message ?? e);
    await supabase.from("pipeline_logs").insert({ operation: "pipeline-health-check", status: "error", details: {}, products_created: 0, error: message });
    return jsonResponse({ ok: false, error: message }, 500);
  }
});
