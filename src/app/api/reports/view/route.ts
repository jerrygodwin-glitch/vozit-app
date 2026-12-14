// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { rateLimit } from '@/lib/security'

// POST /api/reports/view — records a real view of a report's detail page
// and returns the fresh count. No login required (most viewers are
// anonymous); de-duped per IP+report via the existing rate-limit store
// rather than a new table, so refreshing or replaying the page doesn't
// inflate the count — it just returns the existing total instead of
// incrementing again.
const VIEW_DEDUPE_WINDOW_SECONDS = 1800 // 30 min

export async function POST(req: NextRequest) {
  try {
    const { report_id } = await req.json()
    if (!report_id) return NextResponse.json({ error: 'report_id required' }, { status: 400 })

    const admin = createAdminClient()
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'unknown'

    const limit = await rateLimit(`view:${report_id}:${ip}`, 1, VIEW_DEDUPE_WINDOW_SECONDS, admin)
    if (limit.allowed) {
      await admin.rpc('increment_report_views', { rid: report_id })
    }

    const { data } = await admin.from('reports').select('view_count').eq('id', report_id).single()
    return NextResponse.json({ view_count: data?.view_count ?? 0 })
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}
export const dynamic = 'force-dynamic'
