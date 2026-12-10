// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { refreshSdnList } from '@/lib/ofac-sdn-list'
import { captureError } from '@/lib/monitoring'

export const maxDuration = 120

// GET /api/cron/refresh-sdn-list — pulls the current OFAC SDN list and
// upserts it locally. Vercel Cron calls this on a schedule (see
// vercel.json) and automatically sends `Authorization: Bearer
// $CRON_SECRET` when that env var is set, which is what we check here.
export async function GET(req: NextRequest) {
  const auth = req.headers.get('authorization')
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const admin = createAdminClient()
    const { count } = await refreshSdnList(admin)
    return NextResponse.json({ ok: true, count })
  } catch (e: any) {
    captureError(e, { route: '/api/cron/refresh-sdn-list' })
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}
