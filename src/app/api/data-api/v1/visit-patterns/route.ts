// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { requireApiKey } from '@/lib/data-api-auth'

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLng = ((lng2 - lng1) * Math.PI) / 180
  const h = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

// GET /api/data-api/v1/visit-patterns?region=lat,lng,radius&period=monthly
// visit_pattern_report is packaged per ~1.1km grid cell per week (see
// coarsen-for-advertising) -- "radius" matches against any cell whose
// center falls within that distance of the given point, not a true
// radius clip of the underlying data (which is already cell-aggregated).
export async function GET(req: NextRequest) {
  const auth = await requireApiKey(req, 'visit_pattern_report')
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status })

  const { searchParams } = new URL(req.url)
  const region = searchParams.get('region')
  const period = searchParams.get('period') || 'weekly'
  const weeks = period === 'monthly' ? 4 : period === 'quarterly' ? 13 : 1
  if (!region) return NextResponse.json({ error: 'region query parameter is required (format: lat,lng,radius_meters)' }, { status: 400 })

  const [latStr, lngStr, radiusStr] = region.split(',').map((s) => s.trim())
  const lat = Number(latStr)
  const lng = Number(lngStr)
  const radius = Number(radiusStr) || 1000
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return NextResponse.json({ error: 'region must be "lat,lng,radius_meters"' }, { status: 400 })
  }

  const admin = createAdminClient()
  const { data: candidates, error } = await admin
    .from('data_products')
    .select('id, region, time_range_start, full_data_path')
    .eq('product_type', 'visit_pattern_report')
    .in('status', ['ready', 'listed'])
    .order('time_range_start', { ascending: false })
    .limit(500)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const inRadius = (candidates ?? []).filter((p: any) => {
    const m = /^adgrid_(-?[\d.]+)_(-?[\d.]+)$/.exec(p.region)
    if (!m) return false
    return haversineMeters(lat, lng, Number(m[1]), Number(m[2])) <= radius
  });
  const matchesByGrid = new Map<string, any[]>()
  for (const p of inRadius) {
    if (!matchesByGrid.has(p.region)) matchesByGrid.set(p.region, [])
    matchesByGrid.get(p.region)!.push(p)
  }

  if (matchesByGrid.size === 0) return NextResponse.json({ error: 'No Visit Pattern Report data found in that area' }, { status: 404 })

  const reports: any[] = []
  for (const [, items] of matchesByGrid) {
    const recent = items.sort((a: any, b: any) => (a.time_range_start < b.time_range_start ? 1 : -1)).slice(0, weeks)
    for (const p of recent) {
      if (!p.full_data_path) continue
      const { data: blob } = await admin.storage.from('data-products-advertising').download(p.full_data_path)
      if (!blob) continue
      try {
        reports.push(JSON.parse(await blob.text()))
      } catch {}
    }
  }

  return NextResponse.json({ region: { lat, lng, radius_meters: radius }, period, reports })
}
export const dynamic = 'force-dynamic'
