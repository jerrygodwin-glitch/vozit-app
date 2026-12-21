import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

// Central Ground Truth Dividend attribution engine. Called by the 5
// Next.js marketplace webhook routes (src/app/api/webhooks/*) whenever a
// sale comes in -- never called directly by a marketplace itself.
//
// Auth: a machine-to-machine endpoint, so verify_jwt=false and it checks
// its own shared secret instead -- reusing the same CRON_SECRET /
// "cron_secret" Vault secret already set up for package-data-products and
// list-data-products, rather than introducing a second secret for "trusted
// internal caller" auth. The direction here is Next.js -> edge function
// (the reverse of the cron jobs), but the trust model is the same.
//
// The actual sale-record-plus-attribution work happens inside a single
// plpgsql function (attribute_data_sale, see migration
// add_data_sales_and_dividend_attribution) so the whole thing -- the sale
// row, every contributing reporter's dividend, and their earnings credit --
// commits as one Postgres transaction, as asked. This function is just the
// HTTP wrapper plus the best-effort push-notification fanout afterward,
// which must never be allowed to roll back a financial attribution that
// already succeeded.

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function logPipeline(supabase: any, status: "success" | "partial" | "error", details: unknown, error: string | null) {
  await supabase.from("pipeline_logs").insert({ operation: "attribute-sale", status, details, products_created: 0, error });
}

// Best-effort push fanout. Deliberately NOT a separate
// supabase/functions/send-push edge function sending Expo push notifications
// -- this app has no Expo push infrastructure at all (no push_tokens table,
// no expo-server-sdk). Real push already exists and works one way: native
// APNs/FCM via src/lib/push-notifications.ts, reading the real
// device_tokens table, inert today only because no real APNs/FCM
// credentials are configured yet (see that file's header comment). Calling
// out to a small internal Next.js route that reuses that exact function
// avoids building a second, parallel push implementation in Deno.
async function notifyReporter(siteUrl: string, cronSecret: string, userId: string, amount: number, dividendId: string) {
  try {
    await fetch(`${siteUrl}/api/internal/send-push`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-internal-secret": cronSecret },
      body: JSON.stringify({
        user_id: userId,
        title: "Ground Truth Dividend",
        body: `You earned $${amount.toFixed(2)} from telemetry data sales. Tap to view.`,
        data: { type: "ground_truth_dividend", dividend_id: dividendId, amount },
      }),
    });
  } catch (e) {
    console.error("[attribute-sale] push notify failed", userId, String((e as Error)?.message ?? e));
  }
}

Deno.serve(async (req: Request) => {
  const expected = Deno.env.get("CRON_SECRET");
  if (!expected || req.headers.get("x-cron-secret") !== expected) {
    return jsonResponse({ error: "unauthorized" }, 401);
  }

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  let body: any;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ ok: false, error: "invalid JSON body" }, 400);
  }

  const {
    marketplace,
    marketplace_sale_id,
    data_product_id,
    gross_amount,
    marketplace_fee,
    buyer_category,
    sale_timestamp,
  } = body ?? {};

  if (!marketplace || !marketplace_sale_id || !(gross_amount > 0)) {
    return jsonResponse({ ok: false, error: "marketplace, marketplace_sale_id, and a positive gross_amount are required" }, 400);
  }

  try {
    const { data, error } = await supabase.rpc("attribute_data_sale", {
      p_marketplace: marketplace,
      p_marketplace_sale_id: String(marketplace_sale_id),
      p_data_product_id: data_product_id ?? null,
      p_gross_amount: Number(gross_amount),
      p_buyer_category: buyer_category ?? null,
      p_sale_timestamp: sale_timestamp ?? new Date().toISOString(),
      p_marketplace_fee: marketplace_fee != null ? Number(marketplace_fee) : null,
    });
    if (error) throw error;

    const result = data as { ok: boolean; error?: string; dividend_count?: number; dividends?: Array<{ user_id: string; dividend_id: string; amount: number }> };
    if (!result.ok) {
      await logPipeline(supabase, "error", { marketplace, marketplace_sale_id, data_product_id }, result.error ?? "attribution failed");
      return jsonResponse(result, 422);
    }

    // Push notifications are best-effort and happen AFTER the transaction
    // above has already committed -- a push failure here never undoes an
    // attribution that already succeeded.
    const siteUrl = Deno.env.get("SITE_URL");
    const dividends = result.dividends ?? [];
    if (siteUrl && dividends.length > 0) {
      await Promise.all(dividends.map((d) => notifyReporter(siteUrl, expected, d.user_id, d.amount, d.dividend_id)));
    } else if (dividends.length > 0 && !siteUrl) {
      console.error("[attribute-sale] SITE_URL not configured -- skipping push notifications for", dividends.length, "dividend(s)");
    }

    await logPipeline(supabase, "success", { marketplace, marketplace_sale_id, dividend_count: result.dividend_count ?? 0 }, null);
    return jsonResponse(result);
  } catch (e) {
    const message = String((e as Error)?.message ?? e);
    await logPipeline(supabase, "error", { marketplace, marketplace_sale_id }, message);
    return jsonResponse({ ok: false, error: message }, 500);
  }
});
