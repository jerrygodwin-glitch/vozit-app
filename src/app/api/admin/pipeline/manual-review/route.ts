// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-auth'
import { logAdminAction } from '@/lib/security'
import { captureError } from '@/lib/monitoring'

// GET /api/admin/pipeline/manual-review — everything currently stuck
// needing a human: compliance/sanctions holds, and dividends that
// exhausted their automatic retries.
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req)
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status })
  const { admin } = auth

  try {
    const { data: dividends, error } = await admin
      .from('ground_truth_dividends')
      .select('id, user_id, amount, status, retry_count, buyer_category, created_at')
      .in('status', ['manual_review', 'compliance_hold', 'sanctions_hold'])
      .order('created_at', { ascending: true })
    if (error) throw error

    const userIds = Array.from(new Set((dividends || []).map((d: any) => d.user_id)))
    const { data: users } = userIds.length
      ? await admin.from('users').select('id, display_name, username, country, payout_provider').in('id', userIds)
      : { data: [] }
    const userMap = Object.fromEntries((users || []).map((u: any) => [u.id, u]))

    // The most recent OFAC screening per user, for context on WHY it's held.
    const { data: screenings } = userIds.length
      ? await admin.from('ofac_screenings').select('user_id, result, risk_level, details, created_at').in('user_id', userIds).order('created_at', { ascending: false })
      : { data: [] }
    const screeningByUser: Record<string, any> = {}
    for (const s of screenings || []) {
      if (!screeningByUser[s.user_id]) screeningByUser[s.user_id] = s
    }

    const items = (dividends || []).map((d: any) => ({
      ...d,
      user: userMap[d.user_id] || null,
      screening: screeningByUser[d.user_id] || null,
    }))

    return NextResponse.json({ items, count: items.length })
  } catch (e: any) {
    captureError(e, { route: 'GET /api/admin/pipeline/manual-review' })
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}

// POST /api/admin/pipeline/manual-review — resolve one or more held
// dividends. action: 'approve' re-queues them for the next automated
// payout run (status back to pending_payout, retry_count reset); 'reject'
// marks them permanently unpaid (status = 'rejected') -- past dividends
// already paid are never touched by either action, only ones still held.
export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req)
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status })
  const { admin, user, ip } = auth

  try {
    const { dividend_ids, action, note } = await req.json()
    if (!Array.isArray(dividend_ids) || dividend_ids.length === 0) {
      return NextResponse.json({ error: 'dividend_ids[] is required' }, { status: 400 })
    }
    if (action !== 'approve' && action !== 'reject') {
      return NextResponse.json({ error: "action must be 'approve' or 'reject'" }, { status: 400 })
    }

    const { data: held } = await admin
      .from('ground_truth_dividends')
      .select('id')
      .in('id', dividend_ids)
      .in('status', ['manual_review', 'compliance_hold', 'sanctions_hold'])
    const validIds = (held || []).map((d: any) => d.id)
    if (validIds.length === 0) {
      return NextResponse.json({ error: 'none of the given dividend_ids are currently held for review' }, { status: 400 })
    }

    if (action === 'approve') {
      await admin.from('ground_truth_dividends').update({ status: 'pending_payout', retry_count: 0 }).in('id', validIds)
    } else {
      await admin.from('ground_truth_dividends').update({ status: 'rejected' }).in('id', validIds)
    }

    await logAdminAction(admin, {
      adminId: user.id,
      action: `pipeline_manual_review_${action}`,
      targetType: 'ground_truth_dividends',
      targetId: validIds.join(','),
      details: { note: note || null, count: validIds.length },
      ipAddress: ip,
    })

    return NextResponse.json({ ok: true, resolved: validIds, action })
  } catch (e: any) {
    captureError(e, { route: 'POST /api/admin/pipeline/manual-review' })
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}
export const dynamic = 'force-dynamic'
