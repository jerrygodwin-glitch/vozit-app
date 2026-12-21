// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { captureError } from '@/lib/monitoring'
import { verifyWebhookSignature, resolveDataProductId, attributeSale } from '@/lib/marketplace-webhooks'

// AWS Data Exchange sale notification -> Ground Truth Dividend attribution.
// See src/lib/marketplace-webhooks.ts for why nothing calls this
// automatically today, and what's real about it anyway.
const MARKETPLACE = 'aws_data_exchange' as const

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
    const { product_id, marketplace_listing_id, sale_id, sale_amount, marketplace_fee, buyer_category, sale_timestamp } = payload
    if (!sale_id || !(Number(sale_amount) > 0)) {
      return NextResponse.json({ error: 'sale_id and a positive sale_amount are required' }, { status: 400 })
    }

    const dataProductId = await resolveDataProductId(admin, MARKETPLACE, product_id, marketplace_listing_id)
    const result = await attributeSale({
      marketplace: MARKETPLACE,
      marketplace_sale_id: String(sale_id),
      data_product_id: dataProductId,
      gross_amount: Number(sale_amount),
      marketplace_fee: marketplace_fee != null ? Number(marketplace_fee) : null,
      buyer_category: buyer_category || null,
      sale_timestamp: sale_timestamp || new Date().toISOString(),
    })

    if (!result.ok) {
      captureError(new Error(result.error || 'attribution failed'), { route: 'POST /api/webhooks/aws-data-exchange' })
      return NextResponse.json({ error: result.error || 'attribution failed' }, { status: 502 })
    }
    return NextResponse.json({ ok: true, already_processed: !!result.already_processed, dividend_count: result.dividend_count ?? 0 })
  } catch (e: any) {
    captureError(e, { route: 'POST /api/webhooks/aws-data-exchange' })
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}
export const dynamic = 'force-dynamic'
