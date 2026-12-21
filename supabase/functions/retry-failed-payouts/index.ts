import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

// Retries Ground Truth Dividend payouts that failed on their first
// attempt (status = 'payout_failed'). Batches by reporter the same way
// process-dividend-payouts does -- a failed batch retries as one batch,
// since it failed together.
//
// Auth: machine-to-machine, verify_jwt=false, same CRON_SECRET pattern as
// every other pipeline function.

const MAX_RETRIES = 3;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function logPipeline(supabase: any, status: "success" | "partial" | "error", details: unknown, error: string | null) {
  await supabase.from("pipeline_logs").insert({ operation: "retry-failed-payouts", status, details, products_created: 0, error });
}

async function callExecutePayout(siteUrl: string, cronSecret: string, userId: string, dividendIds: string[], amount: number) {
  const res = await fetch(`${siteUrl}/api/internal/execute-dividend-payout`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-internal-secret": cronSecret },
    body: JSON.stringify({ user_id: userId, dividend_ids: dividendIds, amount }),
  });
  return await res.json().catch(() => ({ ok: false, reason: "invalid_response" }));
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
  let retriedCount = 0;
  let movedToManualReview = 0;
  const errors: string[] = [];

  try {
    const { data: failed, error: failErr } = await supabase
      .from("ground_truth_dividends")
      .select("id, user_id, amount, retry_count")
      .eq("status", "payout_failed")
      .lt("retry_count", MAX_RETRIES);
    if (failErr) throw failErr;

    const byUser = new Map<string, { ids: string[]; total: number; maxRetry: number }>();
    for (const d of failed ?? []) {
      const g = byUser.get(d.user_id) ?? { ids: [], total: 0, maxRetry: 0 };
      g.ids.push(d.id);
      g.total += Number(d.amount);
      g.maxRetry = Math.max(g.maxRetry, d.retry_count ?? 0);
      byUser.set(d.user_id, g);
    }

    for (const [userId, group] of byUser) {
      const amount = Math.round(group.total * 100) / 100;
      const result = await callExecutePayout(siteUrl, expected, userId, group.ids, amount);
      retriedCount += group.ids.length;

      if (result.ok) {
        await supabase.from("ground_truth_dividends").update({ status: "paid", paid_at: new Date().toISOString() }).in("id", group.ids);
        paidCount += group.ids.length;
        continue;
      }

      // A "permanent" provider error (invalid/closed account) or hitting
      // the retry cap both mean the same thing: stop retrying
      // automatically, a human needs to look at this.
      const nextRetry = group.maxRetry + 1;
      if (result.permanent || nextRetry >= MAX_RETRIES || result.reason === "blocked" || result.reason === "manual_review") {
        await supabase
          .from("ground_truth_dividends")
          .update({ status: result.holdType === "sanctions_hold" ? "sanctions_hold" : "manual_review", retry_count: nextRetry })
          .in("id", group.ids);
        movedToManualReview += group.ids.length;
        errors.push(`user ${userId}: moved to manual review after retry ${nextRetry} -- ${result.reason ?? "unknown"}: ${result.error ?? ""}`);
        continue;
      }

      // Still under the cap -- stays payout_failed for tomorrow's run.
      await supabase.from("ground_truth_dividends").update({ retry_count: nextRetry }).in("id", group.ids);
      errors.push(`user ${userId}: retry ${nextRetry} failed -- ${result.reason ?? "unknown"}: ${result.error ?? ""}`);
    }

    await logPipeline(
      supabase,
      errors.length ? "partial" : "success",
      { retried_count: retriedCount, paid_count: paidCount, moved_to_manual_review: movedToManualReview, errors },
      errors.length ? errors.join("; ") : null
    );
    return jsonResponse({ ok: true, retried: retriedCount, paid: paidCount, moved_to_manual_review: movedToManualReview, errors });
  } catch (e) {
    const message = String((e as Error)?.message ?? e);
    await logPipeline(supabase, "error", {}, message);
    return jsonResponse({ ok: false, error: message }, 500);
  }
});
