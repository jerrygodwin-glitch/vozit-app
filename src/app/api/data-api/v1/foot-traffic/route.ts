// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { requireApiKey } from '@/lib/data-api-auth'

// GET /api/data-api/v1/foot-traffic?metro=washington-dc&period=weekly
// foot_traffic_index is packaged weekly (see coarsen-for-advertising) --
// "period" selects how many recent weekly products to return, not a
// resampling of the data. metro matches data_products.region
// case-insensitively against spaces/dashes (e.g. "washington-dc" matches
// "Washington, DC Metro").
export async function GET(req: NextRequest) {
  const auth = await requireApiKey(req, 'foot_traffic_index')
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status })

  const { searchParams } = new URL(req.url)
  const metro = searchParams.get('metro')
  const period = searchParams.get('period') || 'weekly'
  const weeks = period === 'monthly' ? 4 : period === 'quarterly' ? 13 : 1

  if (!metro) return NextResponse.json({ error: 'metro query parameter is required' }, { status: 400 })

  const admin = createAdminClient()
  const normalizedMetro = metro.toLowerCase().replace(/[\s,-]+/g, '')
  const { data: candidates, error } = await admin
    .from('data_products')
    .select('id, region, time_range_start, time_range_end, full_data_path')
    .eq('product_type', 'foot_traffic_index')
    .in('status', ['ready', 'listed'])
    .order('time_range_start', { ascending: false })
    .limit(50)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const matches = (candidates ?? [])
    .filter((p: any) => p.region.toLowerCase().replace(/[\s,-]+/g, '').includes(normalizedMetro))
    .slice(0, weeks)
  if (matches.length === 0) return NextResponse.json({ error: `No Foot Traffic Index data found for metro "${metro}"` }, { status: 404 })

  const periods = await Promise.all(
    matches.map(async (p: any) => {
      if (!p.full_data_path) return null
      const { data: blob } = await admin.storage.from('data-products-advertising').download(p.full_data_path)
      if (!blob) return null
      try {
        return JSON.parse(await blob.text())
      } catch {
        return null
      }
    })
  )

  return NextResponse.json({ metro, period, periods: periods.filter(Boolean) })
}
export const dynamic = 'force-dynamic'
