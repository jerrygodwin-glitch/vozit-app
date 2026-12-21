import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

// Automated Ground Truth Dividend payout processor. Batches each
// reporter's pending dividends, screens, and pays via the real payout
// infrastructure -- see src/app/api/internal/execute-dividend-payout for
// why the actual provider calls happen there (reusing the real,
// already-live Stripe/PayPal/Wise/Payoneer/Flutterwave/Chipper/Remitly/
// Circle integrations) rather than a second copy of all 8 written here in
// Deno.
//
// Auth: machine-to-machine, verify_jwt=false, same CRON_SECRET pattern as
// every other pipeline function.

const MIN_PAYOUT_THRESHOLD = 1.0;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function logPipeline(supabase: any, status: "success" | "partial" | "error", details: unknown, error: string | null) {
  await supabase.from("pipeline_logs").insert({ operation: "process-dividend-payouts", status, details, products_created: 0, error });
}

async function callExecutePayout(siteUrl: string, cronSecret: string, userId: string, dividendIds: string[], amount: number) {
  const res = await fetch(`${siteUrl}/api/internal/execute-dividend-payout`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-internal-secret": cronSecret },
    body: JSON.stringify({ user_id: userId, dividend_ids: dividendIds, amount }),
  });
  return await res.json().catch(() => ({ ok: false, reason: "invalid_response" }));
}

async function notifySetupNeeded(siteUrl: string, cronSecret: string, userId: string, amount: number) {
  try {
    await fetch(`${siteUrl}/api/internal/send-push`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-internal-secret": cronSecret },
      body: JSON.stringify({
        user_id: userId,
        title: "Ground Truth Dividend",
        body: `You have a Ground Truth Dividend waiting! Set up a payout method to receive $${amount.toFixed(2)}.`,
        data: { type: "ground_truth_dividend", screen: "payout_settings" },
      }),
    });
  } catch (e) {
    console.error("[process-dividend-payouts] setup-needed push failed", userId, String((e as Error)?.message ?? e));
  }
}

Deno.serve(async (req: Request) => {
  const expected = Deno.env.get("CRON_SECRET");
  if (!expected || req.headers.get("x-cron-secret") !== expected) {
    return jsonResponse({ error: "unauthorized" }, 401);
  }
  const siteUrl = Deno.env.get("SITE_URL");
  if (!siteUrl) return jsonResponse({ ok: false, error: "SITE_URL not configured" }, 500);

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  let paidCount = 0;
  let heldCount = 0; // below threshold or below provider minimum -- left pending, not a failure
  let failedCount = 0;
  const errors: string[] = [];

  try {
    const { data: pending, error: pendErr } = await supabase
      .from("ground_truth_dividends")
      .select("id, user_id, amount")
      .eq("status", "pending_payout");
    if (pendErr) throw pendErr;

    const byUser = new Map<string, { ids: string[]; total: number }>();
    for (const d of pending ?? []) {
      const g = byUser.get(d.user_id) ?? { ids: [], total: 0 };
      g.ids.push(d.id);
      g.total += Number(d.amount);
      byUser.set(d.user_id, g);
    }

    for (const [userId, group] of byUser) {
      const amount = Math.round(group.total * 100) / 100;
      if (amount < MIN_PAYOUT_THRESHOLD) {
        heldCount++;
        continue; // accumulate further -- not a failure, just not enough yet
      }

      const result = await callExecutePayout(siteUrl, expected, userId, group.ids, amount);

      if (result.ok) {
        await supabase
          .from("ground_truth_dividends")
          .update({ status: "paid", paid_at: new Date().toISOString() })
          .in("id", group.ids);
        paidCount += group.ids.length;
        continue;
      }

      if (result.reason === "no_provider") {
        heldCount++;
        await notifySetupNeeded(siteUrl, expected, userId, amount);
        continue; // stays pending_payout -- nothing broken, reporter just hasn't set up a provider
      }
      if (result.reason === "below_provider_minimum") {
        heldCount++;
        continue; // stays pending_payout -- accumulates toward the provider's real minimum
      }
      if (result.reason === "blocked" || result.reason === "manual_review") {
        await supabase
          .from("ground_truth_dividends")
          .update({ status: result.holdType === "sanctions_hold" ? "sanctions_hold" : "compliance_hold" })
          .in("id", group.ids);
        failedCount += group.ids.length;
        errors.push(`user ${userId}: ${result.reason} (${result.holdType ?? "compliance_hold"})`);
        continue;
      }

      // provider_failed, insufficient_platform_funds, error, or anything
      // else unrecognized -- treat as a transient failure for
      // retry-failed-payouts to pick up tomorrow.
      await supabase
        .from("ground_truth_dividends")
        .update({ status: "payout_failed", retry_count: 1 })
        .in("id", group.ids);
      failedCount += group.ids.length;
      errors.push(`user ${userId}: ${result.reason ?? "unknown"} -- ${result.error ?? ""}`);
    }

    await logPipeline(
      supabase,
      errors.length ? "partial" : "success",
      { reporters_processed: byUser.size, paid_count: paidCount, held_count: heldCount, failed_count: failedCount, errors },
      errors.length ? errors.join("; ") : null
    );
    return jsonResponse({ ok: true, paid: paidCount, held: heldCount, failed: failedCount, errors });
  } catch (e) {
    const message = String((e as Error)?.message ?? e);
    await logPipeline(supabase, "error", {}, message);
    return jsonResponse({ ok: false, error: message }, 500);
  }
});
