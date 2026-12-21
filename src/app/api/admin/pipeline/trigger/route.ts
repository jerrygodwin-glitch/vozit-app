// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-auth'
import { logAdminAction } from '@/lib/security'
import { captureError } from '@/lib/monitoring'

const JOB_TO_FUNCTION: Record<string, string> = {
  'package-data-products': 'package-data-products',
  'list-data-products': 'list-data-products',
  'process-dividend-payouts': 'process-dividend-payouts',
  'retry-failed-payouts': 'retry-failed-payouts',
  'pipeline-health-check': 'pipeline-health-check',
}

// POST /api/admin/pipeline/trigger — lets Jerry manually kick off any
// pipeline job out of band from its cron schedule (e.g. to re-run a
// payout sweep right after fixing a held account) instead of waiting
// for the next scheduled run.
export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req)
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status })
  const { admin, user, ip } = auth

  try {
    const { job } = await req.json()
    const fn = JOB_TO_FUNCTION[job]
    if (!fn) {
      return NextResponse.json({ error: `unknown job. must be one of: ${Object.keys(JOB_TO_FUNCTION).join(', ')}` }, { status: 400 })
    }

    const supabaseUrl = 'https://mfanqkbhegxppyitxtye.supabase.co'
    const cronSecret = process.env.CRON_SECRET
    if (!cronSecret) {
      return NextResponse.json({ error: 'CRON_SECRET not configured' }, { status: 500 })
    }

    const res = await fetch(`${supabaseUrl}/functions/v1/${fn}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-cron-secret': cronSecret },
      body: JSON.stringify({ triggered_by: 'admin', admin_id: user.id }),
    })
    const result = await res.json().catch(() => ({}))

    await logAdminAction(admin, {
      adminId: user.id,
      action: 'pipeline_manual_trigger',
      targetType: 'pipeline_job',
      targetId: job,
      details: { status: res.status, result },
      ipAddress: ip,
    })

    return NextResponse.json({ ok: res.ok, job, status: res.status, result })
  } catch (e: any) {
    captureError(e, { route: 'POST /api/admin/pipeline/trigger' })
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}
export const dynamic = 'force-dynamic'
