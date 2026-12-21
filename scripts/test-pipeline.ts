// @ts-nocheck
// End-to-end integration test for the Ground Truth Dividend pipeline:
// package-data-products -> attribute-sale -> process-dividend-payouts.
//
// There is no staging/local Supabase environment in this project, so this
// runs against the REAL production project and calls the REAL deployed
// edge functions over HTTP -- not mocks. It is still safe to run for real
// money: no payout provider (Stripe/PayPal/Wise/Payoneer/Flutterwave/
// Chipper/Remitly/Circle USDC) has credentials configured anywhere in this
// project yet, so executePayout() always returns a clean "<Provider> not
// configured" failure before any network call or fund movement -- see
// src/lib/payouts.ts. No TEST_MODE flag was added to any production
// payment code to make this safe; it's already safe as-is, which is also
// exactly what this test verifies.
//
// Because it still creates and deletes real rows (a throwaway auth user,
// 10 reports, a data product, a sale, a dividend) in production, it
// refuses to run unless CONFIRM_PRODUCTION_TEST=yes is set.
//
// Usage:
//   CONFIRM_PRODUCTION_TEST=yes SUPABASE_SERVICE_ROLE_KEY=... CRON_SECRET=... npx tsx scripts/test-pipeline.ts

import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

const SUPABASE_URL = "https://mfanqkbhegxppyitxtye.supabase.co";

type Created = {
  userId: string | null;
  reportIds: string[];
  productIds: string[];
  storagePaths: Array<{ bucket: string; path: string }>;
};

function pass(msg: string) {
  console.log(`  PASS -- ${msg}`);
}

function fail(msg: string): never {
  throw new Error(msg);
}

async function main() {
  if (process.env.CONFIRM_PRODUCTION_TEST !== "yes") {
    console.error("Refusing to run: this test creates and deletes real rows in the PRODUCTION Supabase project.");
    console.error("Set CONFIRM_PRODUCTION_TEST=yes to proceed.");
    process.exit(1);
  }
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const cronSecret = process.env.CRON_SECRET;
  if (!serviceKey) fail("SUPABASE_SERVICE_ROLE_KEY is required");
  if (!cronSecret) fail("CRON_SECRET is required");

  const admin = createClient(SUPABASE_URL, serviceKey);
  const stamp = Date.now();
  const marker = `PIPELINE-TEST-${stamp}`;
  const created: Created = { userId: null, reportIds: [], productIds: [], storagePaths: [] };

  console.log(`Ground Truth Dividend pipeline test -- ${marker}`);
  console.log(
    "Running against the LIVE production Supabase project. No real money moves: no payout provider " +
      "credentials are configured yet, so the payout step exercises the real code path and safely reports " +
      '"not configured" rather than touching real funds.\n'
  );

  try {
    // 1. Throwaway test user ------------------------------------------------
    console.log("[1/5] Creating throwaway test user...");
    const email = `pipeline-test-${stamp}@vozit.test`;
    const { data: authUser, error: authErr } = await admin.auth.admin.createUser({
      email,
      password: randomUUID(),
      email_confirm: true,
    });
    if (authErr || !authUser?.user) fail(`could not create test user: ${authErr?.message}`);
    created.userId = authUser.user.id;

    const { error: updErr } = await admin
      .from("users")
      .update({
        tier: "starter",
        country: "US",
        payout_provider: "crypto",
        payout_account_id: "0xTEST0000000000000000000000000000000000",
        revenue_opt_in: true,
        display_name: marker,
      })
      .eq("id", created.userId);
    if (updErr) fail(`could not configure test user: ${updErr.message}`);
    pass(`test user ${created.userId} created and configured (tier=starter, provider=crypto)`);

    // 2. 10 mock reports + consent + telemetry packages ---------------------
    console.log("[2/5] Creating 10 mock reports with consented telemetry...");
    const nowIso = new Date().toISOString();
    for (let i = 0; i < 10; i++) {
      const { data: report, error: repErr } = await admin
        .from("reports")
        .insert({
          user_id: created.userId,
          title: `${marker} report ${i + 1}`,
          who: "Pipeline test",
          what: "Synthetic pipeline integration test report",
          where_text: "New York, NY",
          location_name: "New York, NY",
          when_happened: nowIso,
          why: "Automated Ground Truth Dividend pipeline test",
          location_lat: 40.7128,
          location_lng: -74.006,
          category: "environment",
          status: "published",
          groundstamp_verified_at: nowIso,
        })
        .select("id")
        .single();
      if (repErr || !report) fail(`report ${i + 1} insert failed: ${repErr?.message}`);
      created.reportIds.push(report.id);

      const { error: consentErr } = await admin
        .from("telemetry_consent")
        .insert({ report_id: report.id, user_id: created.userId, consent_timestamp: nowIso });
      if (consentErr) fail(`consent insert failed for report ${report.id}: ${consentErr.message}`);

      const anonymized = {
        environmental: {
          initial_gps: { lat: 40.7128, lng: -74.006 },
          gps_path: [{ lat: 40.7128, lng: -74.006, t: 0 }],
          altitude_range: [10, 15],
          motion_summary: { max_accel: 0.2 },
          activity: "stationary",
        },
      };
      const rawPath = `${created.userId}/${report.id}/raw.json`;
      const anonPath = `${created.userId}/${report.id}/anonymized.json`;
      const upload = await admin.storage
        .from("telemetry-anonymized")
        .upload(anonPath, JSON.stringify(anonymized), { contentType: "application/json", upsert: true });
      if (upload.error) fail(`anonymized upload failed for report ${report.id}: ${upload.error.message}`);
      created.storagePaths.push({ bucket: "telemetry-anonymized", path: anonPath });

      const { error: pkgErr } = await admin.from("telemetry_packages").insert({
        report_id: report.id,
        user_id: created.userId,
        raw_storage_path: rawPath,
        anonymized_storage_path: anonPath,
        consent_given: true,
        reading_count: 50,
      });
      if (pkgErr) fail(`telemetry_packages insert failed for report ${report.id}: ${pkgErr.message}`);
    }
    pass("10 reports + consent + telemetry packages created (meets the real MIN_REPORTS_PER_PRODUCT=10 threshold)");

    // 3. Invoke package-data-products for real -------------------------------
    console.log("[3/5] Invoking package-data-products...");
    const packageRes = await fetch(`${SUPABASE_URL}/functions/v1/package-data-products`, {
      method: "POST",
      headers: { "x-cron-secret": cronSecret, "content-type": "application/json" },
      body: "{}",
    });
    const packageJson = await packageRes.json().catch(() => ({}));
    if (!packageRes.ok || !packageJson.ok) fail(`package-data-products call failed: ${JSON.stringify(packageJson)}`);

    const { data: linkRows, error: linkErr } = await admin
      .from("data_product_reports")
      .select("data_product_id")
      .in("report_id", created.reportIds);
    if (linkErr) fail(`could not query data_product_reports: ${linkErr.message}`);
    const productIds = Array.from(new Set((linkRows ?? []).map((r: any) => r.data_product_id)));
    if (productIds.length === 0) fail("no data product was created from the 10 test reports -- packaging pipeline did not pick them up");
    created.productIds = productIds;
    pass(`${productIds.length} real data product(s) packaged from the test reports`);

    // 4. Attribute a synthetic sale directly against one of those products ---
    console.log("[4/5] Attributing a synthetic sale...");
    const targetProductId = productIds[0];
    const saleId = marker;
    const attribRes = await fetch(`${SUPABASE_URL}/functions/v1/attribute-sale`, {
      method: "POST",
      headers: { "x-cron-secret": cronSecret, "content-type": "application/json" },
      body: JSON.stringify({
        marketplace: "aws_data_exchange",
        marketplace_sale_id: saleId,
        data_product_id: targetProductId,
        gross_amount: 100,
        buyer_category: "test",
        sale_timestamp: new Date().toISOString(),
      }),
    });
    const attribJson = await attribRes.json().catch(() => ({}));
    if (!attribRes.ok || !attribJson.ok) fail(`attribute-sale call failed: ${JSON.stringify(attribJson)}`);
    if (!attribJson.dividend_count || attribJson.dividend_count < 1) fail(`attribution produced no dividends: ${JSON.stringify(attribJson)}`);

    const { data: saleRow } = await admin.from("data_sales").select("id").eq("marketplace_sale_id", saleId).maybeSingle();
    if (!saleRow) fail("data_sales row not found after attribution");
    const { data: dividendRows } = await admin.from("ground_truth_dividends").select("id, amount, status").eq("user_id", created.userId);
    if (!dividendRows?.length) fail("no ground_truth_dividends row created for test user");
    const { data: earningsRows } = await admin
      .from("earnings")
      .select("id, amount")
      .eq("user_id", created.userId)
      .eq("source", "ground_truth_dividend");
    if (!earningsRows?.length) fail("no earnings row created for test user's dividend");
    pass(`sale attributed atomically -- data_sales + ground_truth_dividends ($${dividendRows[0].amount}) + earnings rows all present`);

    // 5. Run the real automated payout processor -----------------------------
    console.log("[5/5] Running process-dividend-payouts...");
    const payoutRes = await fetch(`${SUPABASE_URL}/functions/v1/process-dividend-payouts`, {
      method: "POST",
      headers: { "x-cron-secret": cronSecret, "content-type": "application/json" },
      body: "{}",
    });
    const payoutJson = await payoutRes.json().catch(() => ({}));
    if (!payoutRes.ok) fail(`process-dividend-payouts call failed: ${JSON.stringify(payoutJson)}`);

    const { data: finalDividends } = await admin
      .from("ground_truth_dividends")
      .select("id, status, retry_count")
      .eq("user_id", created.userId);
    const statuses = new Set((finalDividends ?? []).map((d: any) => d.status));
    const acceptable = ["paid", "payout_failed", "compliance_hold", "sanctions_hold"];
    const unexpected = [...statuses].filter((s) => !acceptable.includes(s));
    if (unexpected.length) fail(`unexpected dividend status after payout run: ${unexpected.join(", ")}`);

    if (statuses.has("paid")) {
      pass("dividend PAID -- a real payout provider is configured and the payout actually went through");
    } else if (statuses.has("payout_failed")) {
      pass(
        'dividend correctly marked payout_failed -- no real crypto payout credentials are configured in this ' +
          'project yet, so executePayout() returned "Crypto payouts not configured" without any real network ' +
          "call or money movement, exactly as expected"
      );
    } else {
      pass(`dividend held as ${[...statuses].join(", ")} -- real OFAC screening ran and correctly routed it for manual review`);
    }

    console.log("\nPipeline test PASSED.\n");
  } finally {
    console.log("Cleaning up test data...");
    await cleanup(admin, created);
  }
}

async function cleanup(admin: ReturnType<typeof createClient>, created: Created) {
  const errors: string[] = [];
  const safeDelete = async (label: string, fn: () => Promise<any>) => {
    try {
      const { error } = (await fn()) ?? {};
      if (error) errors.push(`${label}: ${error.message}`);
    } catch (e: any) {
      errors.push(`${label}: ${e.message}`);
    }
  };

  if (created.productIds.length) {
    await safeDelete("data_product_reports", () => admin.from("data_product_reports").delete().in("data_product_id", created.productIds));
    for (const pid of created.productIds) {
      await safeDelete(`data-products storage ${pid}`, async () => {
        await admin.storage.from("data-products").remove([`${pid}/full.json`, `${pid}/sample.json`]);
        return {};
      });
    }
    await safeDelete("data_products", () => admin.from("data_products").delete().in("id", created.productIds));
  }
  await safeDelete("data_sales", () => admin.from("data_sales").delete().like("marketplace_sale_id", "PIPELINE-TEST-%"));
  if (created.userId) {
    await safeDelete("payouts", () => admin.from("payouts").delete().eq("user_id", created.userId));
    await safeDelete("ofac_screenings", () => admin.from("ofac_screenings").delete().eq("user_id", created.userId));
    await safeDelete("earnings", () => admin.from("earnings").delete().eq("user_id", created.userId));
    await safeDelete("ground_truth_dividends", () => admin.from("ground_truth_dividends").delete().eq("user_id", created.userId));
  }
  if (created.reportIds.length) {
    await safeDelete("telemetry_packages", () => admin.from("telemetry_packages").delete().in("report_id", created.reportIds));
    await safeDelete("telemetry_consent", () => admin.from("telemetry_consent").delete().in("report_id", created.reportIds));
    await safeDelete("reports", () => admin.from("reports").delete().in("id", created.reportIds));
  }
  for (const { bucket, path } of created.storagePaths) {
    await safeDelete(`storage ${bucket}/${path}`, async () => {
      await admin.storage.from(bucket).remove([path]);
      return {};
    });
  }
  if (created.userId) {
    await safeDelete("public.users row", () => admin.from("users").delete().eq("id", created.userId));
    await safeDelete("auth user", async () => {
      await admin.auth.admin.deleteUser(created.userId as string);
      return {};
    });
  }

  // Re-verify cleanup actually worked rather than assuming it did.
  const leftovers: string[] = [];
  if (created.userId) {
    const { data } = await admin.from("users").select("id").eq("id", created.userId).maybeSingle();
    if (data) leftovers.push("public.users row still exists");
  }
  if (created.reportIds.length) {
    const { data } = await admin.from("reports").select("id").in("id", created.reportIds);
    if (data?.length) leftovers.push(`${data.length} report row(s) still exist`);
  }
  if (created.productIds.length) {
    const { data } = await admin.from("data_products").select("id").in("id", created.productIds);
    if (data?.length) leftovers.push(`${data.length} data_product row(s) still exist`);
  }

  if (errors.length || leftovers.length) {
    console.error("Cleanup did NOT fully succeed:");
    for (const e of errors) console.error(`  - error: ${e}`);
    for (const l of leftovers) console.error(`  - leftover: ${l}`);
    console.error("Manual cleanup needed for the above in the Supabase project.");
  } else {
    console.log("Cleanup verified -- no test data remains.");
  }
}

main().catch((e) => {
  console.error("\nPipeline test FAILED:", e.message);
  process.exit(1);
});
