// @ts-nocheck
import crypto from 'crypto'

// Shared by the 5 marketplace sale webhooks under src/app/api/webhooks/.
// Real web app code calling a live, deployed Supabase edge function --
// unlike supabase/functions/_shared/marketplace-connectors.ts, which lives
// in Deno-land because nothing in the Next.js app ever calls it, these
// routes ARE Next.js API routes, so a shared lib file here is the right
// place for them.
//
// IMPORTANT CONTEXT (found while building supabase/functions/_shared/
// marketplace-connectors.ts in the previous prompt): none of VozIt's 5
// target marketplaces document a real outbound webhook/signing scheme a
// third-party seller can register an arbitrary callback URL for. AWS Data
// Exchange notifies providers via SNS topics the provider subscribes to,
// not an HTTPS POST to a URL of their choosing; the other four are
// dashboard/manual today. So nothing will call these endpoints
// automatically yet -- same conclusion as that prompt. They're still built
// as real, signature-verified endpoints (HMAC-SHA256 over the raw body,
// keyed by a per-marketplace secret stored the same Vault-backed way as
// each marketplace's API credentials), ready for the day any of these five
// adds real seller webhooks, or for a manual/semi-automated bridge (Jerry,
// or a small script, computing the same signature) in the meantime.

const SUPABASE_URL = 'https://mfanqkbhegxppyitxtye.supabase.co'

export type Marketplace = 'aws_data_exchange' | 'snowflake' | 'datarade' | 'troveo' | 'opendatabay'

export function verifyWebhookSignature(rawBody: string, signatureHex: string | null, secret: string): boolean {
  if (!signatureHex) return false
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex')
  const a = Buffer.from(signatureHex, 'hex')
  const b = Buffer.from(expected, 'hex')
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

// A real listing ID only exists in our DB for AWS (DataSet id) and
// Snowflake (Share name) -- the other 3 marketplaces' real, marketplace-
// assigned listing IDs are never captured here, since those listings are
// created by a human pasting a pre-filled packet into that marketplace's
// own dashboard (see manual_listing_tasks). For those three, the caller
// should pass data_product_id directly rather than relying on this lookup.
export async function resolveDataProductId(
  admin: any,
  marketplace: Marketplace,
  productId?: string | null,
  marketplaceListingId?: string | null
): Promise<string | null> {
  if (productId) return productId
  if (!marketplaceListingId) return null
  const { data } = await admin
    .from('data_products')
    .select('id')
    .eq(`marketplace_listings->>${marketplace}`, marketplaceListingId)
    .maybeSingle()
  return data?.id ?? null
}

export async function attributeSale(params: {
  marketplace: Marketplace
  marketplace_sale_id: string
  data_product_id: string | null
  gross_amount: number
  marketplace_fee?: number | null
  buyer_category?: string | null
  sale_timestamp?: string | null
}): Promise<{ ok: boolean; error?: string; already_processed?: boolean; dividend_count?: number }> {
  if (!process.env.CRON_SECRET) return { ok: false, error: 'CRON_SECRET is not configured on the web app (needed to call attribute-sale)' }
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/attribute-sale`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-cron-secret': process.env.CRON_SECRET },
      body: JSON.stringify(params),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) return { ok: false, error: data?.error || `attribute-sale returned ${res.status}` }
    return data
  } catch (e: any) {
    return { ok: false, error: e.message }
  }
}
