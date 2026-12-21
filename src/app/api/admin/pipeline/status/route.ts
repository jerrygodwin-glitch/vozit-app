// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-auth'
import { captureError } from '@/lib/monitoring'

const OPERATIONS = ['package-data-products', 'list-data-products', 'attribute-sale', 'process-dividend-payouts', 'retry-failed-payouts', 'pipeline-health-check']

// GET /api/admin/pipeline/status — last run of each scheduled job, plus
// any errors logged since. Reads pipeline_logs, the one table every
// pipeline function (prompts 1, 3, and 4) already writes to.
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req)
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status })
  const { admin } = auth

  try {
    const lastRuns = await Promise.all(
      OPERATIONS.map(async (op) => {
        const { data } = await admin
          .from('pipeline_logs')
          .select('status, details, error, created_at')
          .eq('operation', op)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()
        return { operation: op, last_run_at: data?.created_at ?? null, last_status: data?.status ?? null, last_error: data?.error ?? null, last_details: data?.details ?? null }
      })
    )

    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
    const { data: recentErrors } = await admin
      .from('pipeline_logs')
      .select('operation, error, created_at')
      .eq('status', 'error')
      .gte('created_at', since24h)
      .order('created_at', { ascending: false })
      .limit(50)

    return NextResponse.json({ jobs: lastRuns, recent_errors: recentErrors || [] })
  } catch (e: any) {
    captureError(e, { route: 'GET /api/admin/pipeline/status' })
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}
export const dynamic = 'force-dynamic'
