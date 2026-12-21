// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-auth'
import { generateApiKey, defaultRateLimitForTier } from '@/lib/api-keys'

// GET /api/admin/api-keys -- list all API keys and usage (never returns
// the raw secret -- only key_prefix, same "show it once, display the
// prefix forever after" pattern as every other credential in this app).
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req)
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status })

  const { data, error } = await auth.admin
    .from('api_keys')
    .select('id, buyer_name, buyer_category, key_prefix, tier, rate_limit_per_hour, allowed_products, is_active, created_at, last_used_at')
    .order('created_at', { ascending: false })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ api_keys: data ?? [] })
}

// POST /api/admin/api-keys -- create a new API key for a buyer. The raw
// key is returned ONCE in this response and never again.
export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req)
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status })

  const body = await req.json().catch(() => ({}))
  const { buyer_name, buyer_category, tier = 'trial', allowed_products = [] } = body
  if (!buyer_name) return NextResponse.json({ error: 'buyer_name is required' }, { status: 400 })

  const validTiers = ['trial', 'starter', 'professional', 'enterprise']
  if (!validTiers.includes(tier)) return NextResponse.json({ error: `tier must be one of ${validTiers.join(', ')}` }, { status: 400 })

  const { rawKey, keyHash, keyPrefix } = generateApiKey()
  const { data: inserted, error } = await auth.admin
    .from('api_keys')
    .insert({
      buyer_name,
      buyer_category: buyer_category ?? null,
      key_hash: keyHash,
      key_prefix: keyPrefix,
      tier,
      rate_limit_per_hour: defaultRateLimitForTier(tier),
      allowed_products: Array.isArray(allowed_products) ? allowed_products : [],
      is_active: true,
    })
    .select('id, buyer_name, tier, rate_limit_per_hour, allowed_products, created_at')
    .single()

  if (error || !inserted) return NextResponse.json({ error: error?.message ?? 'insert failed' }, { status: 500 })

  return NextResponse.json({ api_key: inserted, raw_key: rawKey, warning: 'Save this key now -- it will not be shown again.' })
}
export const dynamic = 'force-dynamic'
