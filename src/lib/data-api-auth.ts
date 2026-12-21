// @ts-nocheck
import { NextRequest } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { hashApiKey } from '@/lib/api-keys'
import { rateLimit } from '@/lib/security'

// Shared by every /api/data-api/v1/* route (Prompt 6's Direct API Access
// channel). Reuses the same Supabase-backed rateLimit() every other rate
// limit in this codebase goes through (src/lib/security.ts), keyed per
// API key rather than per IP -- an enterprise buyer's quota is about
// their account, not which of their servers happened to make the call.
export async function requireApiKey(req: NextRequest, productType?: string) {
  const header = req.headers.get('authorization') || ''
  const rawKey = header.startsWith('Bearer ') ? header.slice(7).trim() : req.headers.get('x-api-key')?.trim()
  if (!rawKey) {
    return { error: 'Missing API key. Pass it as "Authorization: Bearer <key>".', status: 401 }
  }

  const admin = createAdminClient()
  const keyHash = hashApiKey(rawKey)
  const { data: keyRow } = await admin
    .from('api_keys')
    .select('id, buyer_name, tier, rate_limit_per_hour, allowed_products, is_active')
    .eq('key_hash', keyHash)
    .maybeSingle()

  if (!keyRow || !keyRow.is_active) {
    return { error: 'Invalid or revoked API key.', status: 401 }
  }

  if (productType && keyRow.allowed_products?.length && !keyRow.allowed_products.includes(productType)) {
    return { error: `This API key is not provisioned for "${productType}".`, status: 403 }
  }

  const { allowed } = await rateLimit(`data_api:${keyRow.id}`, keyRow.rate_limit_per_hour, 3600, admin)
  if (!allowed) {
    return { error: 'Rate limit exceeded for this API key.', status: 429 }
  }

  admin.from('api_keys').update({ last_used_at: new Date().toISOString() }).eq('id', keyRow.id).then(() => {})

  return { admin, keyRow }
}
