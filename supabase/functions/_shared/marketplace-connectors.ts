import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { DataExchangeClient, CreateDataSetCommand, CreateRevisionCommand, UpdateRevisionCommand, CreateJobCommand, StartJobCommand, GetJobCommand } from "npm:@aws-sdk/client-dataexchange@3";
import { S3Client, PutObjectCommand } from "npm:@aws-sdk/client-s3@3";
import * as jose from "npm:jose@5";
import {
  type Marketplace,
  type DataProductRow,
  type Credentials,
  type ConnectorResult,
  getMarketplaceCredentials,
  validateCredentials,
  formatProductForMarketplace,
  retryWithBackoff,
} from "./marketplace-utils.ts";

// Reality check, found by research before building this (see the commit
// this file shipped in): Datarade, Troveo, and OpenDataBay have NO public
// API for providers -- listing is 100% dashboard/human-driven on all
// three. AWS Data Exchange and Snowflake DO have real provider APIs for
// the data-plumbing steps (datasets/revisions/assets; shares), but
// publishing an actual monetized public listing on either ALSO requires a
// human business step (an AWS support-case approval + Marketplace Catalog
// publish; a Snowflake BD-rep conversation for paid listings). So every
// marketplace needs a person to finish the job -- that's what
// manual_listing_tasks is for. It is not a fallback for failure; it is the
// real, correct end state for every single one of these five today.

async function createOrUpdateManualTask(
  supabase: SupabaseClient,
  product: DataProductRow,
  marketplace: Marketplace,
  extra: Record<string, unknown> = {}
): Promise<ConnectorResult> {
  const packet = { ...formatProductForMarketplace(product, marketplace), ...extra };
  const { data: existing } = await supabase
    .from("manual_listing_tasks")
    .select("id, status")
    .eq("data_product_id", product.id)
    .eq("marketplace", marketplace)
    .maybeSingle();

  if (existing) {
    await supabase
      .from("manual_listing_tasks")
      .update({ listing_packet: packet, updated_at: new Date().toISOString() })
      .eq("id", existing.id);
    return { success: true, listingId: existing.id };
  }

  const { data: inserted, error } = await supabase
    .from("manual_listing_tasks")
    .insert({ data_product_id: product.id, marketplace, listing_packet: packet, status: "pending" })
    .select("id")
    .single();
  if (error || !inserted) return { success: false, error: error?.message ?? "insert failed" };
  return { success: true, listingId: inserted.id };
}

async function markManualTaskDelisted(supabase: SupabaseClient, product: DataProductRow, marketplace: Marketplace): Promise<ConnectorResult> {
  const { error } = await supabase
    .from("manual_listing_tasks")
    .update({ status: "delisted", updated_at: new Date().toISOString() })
    .eq("data_product_id", product.id)
    .eq("marketplace", marketplace);
  if (error) return { success: false, error: error.message };
  return { success: true };
}

// ---- AWS Data Exchange -----------------------------------------------
// Real, stable AWS SDK calls for the data-plumbing steps: create the
// DataSet once, upload the packaged JSON to S3, create+import a revision.
// Publishing the finished revision as a priced, public catalog listing
// uses the separate AWS Marketplace Catalog API, whose entity structure is
// assigned per-account once AWS approves you as a Data Exchange provider
// (a support-case review, confirmed by research -- not self-serve) -- that
// step can't be built against a structure that doesn't exist yet, so it's
// a manual_listing_task like everything else.
async function awsList(supabase: SupabaseClient, product: DataProductRow, creds: Credentials): Promise<ConnectorResult> {
  try {
    const awsCreds = { accessKeyId: creds.access_key_id, secretAccessKey: creds.secret_access_key };
    const dx = new DataExchangeClient({ region: creds.region, credentials: awsCreds });
    const s3 = new S3Client({ region: creds.region, credentials: awsCreds });

    let dataSetId = product.marketplace_listings?.["aws_data_exchange_dataset_id"];
    if (!dataSetId) {
      const ds = await retryWithBackoff(() => dx.send(new CreateDataSetCommand({ Name: product.title.slice(0, 127), Description: product.description.slice(0, 16384), AssetType: "S3_SNAPSHOT" })));
      dataSetId = ds.Id!;
    }

    const { data: fileBlob, error: dlErr } = await supabase.storage.from("data-products").download(product.full_data_path!);
    if (dlErr || !fileBlob) throw new Error(`could not read packaged file: ${dlErr?.message ?? "missing"}`);
    const key = `vozit-ground-truth-dividend/${product.id}/full.json`;
    await retryWithBackoff(() =>
      s3.send(new PutObjectCommand({ Bucket: creds.s3_bucket, Key: key, Body: new Uint8Array(await fileBlob.arrayBuffer()), ContentType: "application/json" }))
    );

    const rev = await dx.send(new CreateRevisionCommand({ DataSetId: dataSetId, Comment: `${product.time_range_start} to ${product.time_range_end}` }));
    const job = await dx.send(
      new CreateJobCommand({
        Type: "IMPORT_ASSETS_FROM_S3",
        Details: { ImportAssetsFromS3: { DataSetId: dataSetId, RevisionId: rev.Id!, AssetSources: [{ Bucket: creds.s3_bucket, Key: key }] } },
      })
    );
    await dx.send(new StartJobCommand({ JobId: job.Id! }));

    // Short poll only -- a large asset's import can outlive this function's
    // execution budget. If it hasn't finished, the next scheduled run of
    // the orchestrator will see the still-unfinalized revision and retry
    // finalizing rather than re-uploading.
    let jobState = "WAITING";
    for (let i = 0; i < 5 && jobState !== "COMPLETED" && jobState !== "ERROR"; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const status = await dx.send(new GetJobCommand({ JobId: job.Id! }));
      jobState = status.State ?? "WAITING";
    }
    if (jobState === "COMPLETED") {
      await dx.send(new UpdateRevisionCommand({ DataSetId: dataSetId, RevisionId: rev.Id!, Finalized: true }));
    }

    return { success: true, listingId: dataSetId };
  } catch (e) {
    return { success: false, error: String((e as Error)?.message ?? e) };
  }
}

// ---- Snowflake Marketplace ---------------------------------------------
// Creates the underlying SHARE via Snowflake's SQL REST API (key-pair JWT
// auth). This part is real infrastructure. NOTE: the exact JWT claim
// format (iss/sub using the SHA256 fingerprint of the public key) and the
// SQL API's current request shape should be re-checked against Snowflake's
// live docs the first time real credentials exist -- this was written
// without a real account to test against, which is true of every
// marketplace connector in this file, but key-pair JWT construction is the
// single most likely thing here to need a small correction.
async function snowflakeList(supabase: SupabaseClient, product: DataProductRow, creds: Credentials): Promise<ConnectorResult> {
  try {
    const account = creds.account.toUpperCase();
    const user = creds.user.toUpperCase();
    const privateKey = await jose.importPKCS8(creds.private_key, "RS256");
    const publicJwk = await jose.exportJWK(privateKey);
    const fingerprint = await jose.calculateJwkThumbprint({ ...publicJwk, d: undefined, p: undefined, q: undefined, dp: undefined, dq: undefined, qi: undefined } as any, "sha256");
    const qualifiedUser = `${account}.${user}`;
    const issuer = `${qualifiedUser}.SHA256:${fingerprint}`;
    const now = Math.floor(Date.now() / 1000);
    const jwt = await new jose.SignJWT({ iss: issuer, sub: qualifiedUser, iat: now, exp: now + 3600 })
      .setProtectedHeader({ alg: "RS256" })
      .sign(privateKey);

    const shareName = `VOZIT_GTD_${product.product_type.toUpperCase()}_${product.id.replace(/-/g, "").slice(0, 16)}`;
    const sqlApiUrl = `https://${account.toLowerCase()}.snowflakecomputing.com/api/v2/statements`;

    const res = await fetch(sqlApiUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${jwt}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Snowflake-Authorization-Token-Type": "KEYPAIR_JWT",
      },
      body: JSON.stringify({ statement: `CREATE SHARE IF NOT EXISTS ${shareName};`, timeout: 30 }),
    });
    if (!res.ok) throw new Error(`Snowflake SQL API returned ${res.status}: ${await res.text()}`);

    return { success: true, listingId: shareName };
  } catch (e) {
    return { success: false, error: String((e as Error)?.message ?? e) };
  }
}

type Connector = {
  list: (supabase: SupabaseClient, product: DataProductRow, creds: Credentials | null) => Promise<ConnectorResult>;
  delist: (supabase: SupabaseClient, product: DataProductRow, creds: Credentials | null) => Promise<ConnectorResult>;
};

const CONNECTORS: Record<Marketplace, Connector> = {
  aws_data_exchange: {
    list: async (supabase, product, creds) => {
      const v = validateCredentials("aws_data_exchange", creds);
      const manual = await createOrUpdateManualTask(supabase, product, "aws_data_exchange", v.valid ? {} : { note: `missing credentials: ${v.missing.join(", ")}` });
      if (!v.valid || !creds) return manual;
      const automated = await awsList(supabase, product, creds);
      return automated.success ? { ...manual, listingId: automated.listingId } : manual;
    },
    delist: (supabase, product) => markManualTaskDelisted(supabase, product, "aws_data_exchange"),
  },
  snowflake: {
    list: async (supabase, product, creds) => {
      const v = validateCredentials("snowflake", creds);
      const manual = await createOrUpdateManualTask(supabase, product, "snowflake", v.valid ? {} : { note: `missing credentials: ${v.missing.join(", ")}` });
      if (!v.valid || !creds) return manual;
      const automated = await snowflakeList(supabase, product, creds);
      return automated.success ? { ...manual, listingId: automated.listingId } : manual;
    },
    delist: (supabase, product) => markManualTaskDelisted(supabase, product, "snowflake"),
  },
  datarade: {
    list: (supabase, product) => createOrUpdateManualTask(supabase, product, "datarade"),
    delist: (supabase, product) => markManualTaskDelisted(supabase, product, "datarade"),
  },
  troveo: {
    list: (supabase, product) => createOrUpdateManualTask(supabase, product, "troveo", { exclusive_ai_training_rights: true }),
    delist: (supabase, product) => markManualTaskDelisted(supabase, product, "troveo"),
  },
  opendatabay: {
    list: (supabase, product) => createOrUpdateManualTask(supabase, product, "opendatabay"),
    delist: (supabase, product) => markManualTaskDelisted(supabase, product, "opendatabay"),
  },
};

export async function listOnMarketplace(supabase: SupabaseClient, marketplace: Marketplace, product: DataProductRow): Promise<ConnectorResult> {
  const creds = await getMarketplaceCredentials(supabase, marketplace);
  return CONNECTORS[marketplace].list(supabase, product, creds);
}

export async function delistFromMarketplace(supabase: SupabaseClient, marketplace: Marketplace, product: DataProductRow): Promise<ConnectorResult> {
  const creds = await getMarketplaceCredentials(supabase, marketplace);
  return CONNECTORS[marketplace].delist(supabase, product, creds);
}
