// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { getAuthedUser } from '@/lib/supabase-server'
import { captureError } from '@/lib/monitoring'

// GET /api/account/export — "Download your data" for the Settings page.
// Mirrors the mobile app's equivalent export in DataPrivacyScreen.tsx
// (same five tables), just server-side and returned as one JSON response
// instead of building the file on-device. Every query is on the
// session-scoped client from getAuthedUser, so RLS already limits every
// table to this user's own rows -- no admin client needed here.
export async function GET(req: NextRequest) {
  try {
    const { user, supabase } = await getAuthedUser(req)
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const [profileRes, reportsRes, earningsRes, licensesRes, telemetryRes, payoutsRes] = await Promise.all([
      supabase.from('users').select('username, display_name, email, bio, country, tier, created_at').eq('id', user.id).single(),
      supabase.from('reports').select('id, title, status, created_at').eq('user_id', user.id),
      supabase.from('earnings').select('id, amount, source, report_id, created_at').eq('user_id', user.id),
      supabase.from('licenses').select('report_id, price, status, licensee_org, created_at').eq('reporter_id', user.id),
      supabase.from('telemetry_consent').select('report_id, consent_timestamp, revoked_at, general_consent, advertising_consent').eq('user_id', user.id),
      supabase.from('payout_records').select('id, amount_usd, source, status, created_at').eq('user_id', user.id),
    ])

    return NextResponse.json({
      exported_at: new Date().toISOString(),
      profile: profileRes.data || null,
      reports: reportsRes.data || [],
      earnings: earningsRes.data || [],
      licenses: licensesRes.data || [],
      telemetry_consent: telemetryRes.data || [],
      payouts: payoutsRes.data || [],
    })
  } catch (e: any) {
    captureError(e, { route: 'GET /api/account/export' })
    return NextResponse.json({ error: 'Could not prepare your data export. Please try again.' }, { status: 500 })
  }
}
export const dynamic = 'force-dynamic'
