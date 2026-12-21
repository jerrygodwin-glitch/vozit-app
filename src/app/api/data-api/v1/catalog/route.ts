// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { requireApiKey } from '@/lib/data-api-auth'

const AD_TIER_TYPES = ['foot_traffic_index', 'visit_pattern_report', 'verified_audience_segment', 'event_impact_analysis']

// GET /api/data-api/v1/catalog
// Lists available advertising-tier products (region, time period, price)
// without exposing the underlying packaged data -- a buyer uses this to
// discover what to request from the 3 content endpoints.
export async function GET(req: NextRequest) {
  const auth = await requireApiKey(req)
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status })

  const admin = createAdminClient()
  const { data: products, error } = await admin
    .from('data_products')
    .select('id, product_type, title, region, time_range_start, time_range_end, contributing_users, suggested_price, pricing_model, subscription_scope, marketplace_tags')
    .in('product_type', AD_TIER_TYPES)
    .in('status', ['ready', 'listed'])
    .order('time_range_start', { ascending: false })
    .limit(200)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({
    products: (products ?? []).map((p: any) => ({
      id: p.id,
      product_type: p.product_type,
      title: p.title,
      region: p.region,
      period: { start: p.time_range_start, end: p.time_range_end },
      contributing_sources: p.contributing_users,
      price_usd: p.suggested_price,
      pricing_model: p.pricing_model,
      subscription_scope: p.subscription_scope,
      tags: p.marketplace_tags ?? [],
    })),
  })
}
export const dynamic = 'force-dynamic'
