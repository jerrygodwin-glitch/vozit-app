// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { getAuthedUser, createAdminClient } from '@/lib/supabase-server'
import { sanitizeInput } from '@/lib/security'

// POST /api/account/profile — update display_name/bio. Routed through the
// admin client rather than the session-scoped client on purpose: the
// `authenticated` role's column-level GRANT on `users` doesn't include
// display_name/bio/avatar_url (only a specific allowlist -- country,
// payout_provider, etc. -- does), so a direct client update would fail at
// the Postgres grant level even though the "Self update" RLS policy would
// otherwise allow it. This route is the auth-gated equivalent.
export async function POST(req: NextRequest) {
  const { user } = await getAuthedUser(req)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { display_name, bio } = await req.json()
  const update: Record<string, string> = {}
  if (typeof display_name === 'string') {
    const clean = sanitizeInput(display_name, 50).trim()
    if (!clean) return NextResponse.json({ error: 'Display name cannot be empty' }, { status: 400 })
    update.display_name = clean
  }
  if (typeof bio === 'string') update.bio = sanitizeInput(bio, 280)

  if (Object.keys(update).length === 0) return NextResponse.json({ error: 'Nothing to update' }, { status: 400 })

  const admin = createAdminClient()
  const { data, error } = await admin.from('users').update(update).eq('id', user.id).select('display_name, bio').single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}
export const dynamic = 'force-dynamic'
