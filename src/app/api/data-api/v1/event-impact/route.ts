// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { requireApiKey } from '@/lib/data-api-auth'

// GET /api/data-api/v1/event-impact?event_id=<data_products.id>
export async function GET(req: NextRequest) {
  const auth = await requireApiKey(req, 'event_impact_analysis')
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status })

  const { searchParams } = new URL(req.url)
  const eventId = searchParams.get('event_id')
  if (!eventId) return NextResponse.json({ error: 'event_id query parameter is required' }, { status: 400 })

  const admin = createAdminClient()
  const { data: product } = await admin
    .from('data_products')
    .select('id, full_data_path, status')
    .eq('id', eventId)
    .eq('product_type', 'event_impact_analysis')
    .maybeSingle()

  if (!product || !['ready', 'listed'].includes(product.status) || !product.full_data_path) {
    return NextResponse.json({ error: 'Event Impact Analysis not found' }, { status: 404 })
  }

  const { data: blob, error: dlErr } = await admin.storage.from('data-products-advertising').download(product.full_data_path)
  if (dlErr || !blob) return NextResponse.json({ error: 'Could not load the packaged event data' }, { status: 500 })

  try {
    return NextResponse.json(JSON.parse(await blob.text()))
  } catch {
    return NextResponse.json({ error: 'Packaged event data is corrupt' }, { status: 500 })
  }
}
export const dynamic = 'force-dynamic'
