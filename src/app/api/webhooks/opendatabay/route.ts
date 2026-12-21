// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { captureError } from '@/lib/monitoring'
import { verifyWebhookSignature, attributeSale } from '@/lib/marketplace-webhooks'

// OpenDataBay sale notification -> Ground Truth Dividend attribution.
// OpenDataBay has no documented public provider API (confirmed researching
// the previous prompt) -- its real listing ID is never captured in our DB
// (see manual_listing_tasks), so the caller here must pass data_product_id
// directly rather than a marketplace_listing_id lookup. See
// src/lib/marketplace-webhooks.ts for why nothing calls this automatically
// today, and what's real about it anyway.
const MARKETPLACE = 'opendatabay' as const

export async function POST(req: NextRequest) {
  const admin = createAdminClient()
  const rawBody = await req.text()

  try {
    const { data: creds } = await admin.rpc('get_marketplace_credentials', { p_marketplace: MARKETPLACE })
    const secret = creds?.webhook_secret
    if (!secret) return NextResponse.json({ error: 'webhook not configured for this marketplace yet' }, { status: 503 })

    if (!verifyWebhookSignature(rawBody, req.headers.get('x-vozit-signature'), secret)) {
      return NextResponse.json({ error: 'invalid signature' }, { status: 401 })
    }

    const payload = JSON.parse(rawBody)
    const { product_id, sale_id, sale_amount, marketplace_fee, buyer_category, sale_timestamp } = payload
    if (!sale_id || !(Number(sale_amount) > 0)) {
      return NextResponse.json({ error: 'sale_id and a positive sale_amount are required' }, { status: 400 })
    }
    if (!product_id) {
      return NextResponse.json({ error: 'product_id (VozIt data_products.id) is required -- OpenDataBay has no real listing ID we capture' }, { status: 400 })
    }

    const result = await attributeSale({
      marketplace: MARKETPLACE,
      marketplace_sale_id: String(sale_id),
      data_product_id: product_id,
      gross_amount: Number(sale_amount),
      marketplace_fee: marketplace_fee != null ? Number(marketplace_fee) : null,
      buyer_category: buyer_category || null,
      sale_timestamp: sale_timestamp || new Date().toISOString(),
    })

    if (!result.ok) {
      captureError(new Error(result.error || 'attribution failed'), { route: 'POST /api/webhooks/opendatabay' })
      return NextResponse.json({ error: result.error || 'attribution failed' }, { status: 502 })
    }
    return NextResponse.json({ ok: true, already_processed: !!result.already_processed, dividend_count: result.dividend_count ?? 0 })
  } catch (e: any) {
    captureError(e, { route: 'POST /api/webhooks/opendatabay' })
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}
export const dynamic = 'force-dynamic'
