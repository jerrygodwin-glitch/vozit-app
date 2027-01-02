// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { getAuthedUser, createAdminClient, verifyPassword } from '@/lib/supabase-server'
import { validatePassword, rateLimit, RATE_LIMITS } from '@/lib/security'
import { captureError } from '@/lib/monitoring'
import { sendEmail } from '@/lib/email'

// POST /api/account/password — changes the signed-in user's password.
// Requires the CURRENT password, re-verified server-side (not just trusted
// from the client), before the new one is set — same step-up-auth bar as
// /api/account/delete and /api/account/email.
export async function POST(req: NextRequest) {
  try {
    const { user, supabase } = await getAuthedUser(req)
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const limit = await rateLimit(`account-sensitive:${user.id}`, RATE_LIMITS.auth.max, RATE_LIMITS.auth.window, supabase)
    if (!limit.allowed) return NextResponse.json({ error: 'Too many attempts. Please wait a few minutes and try again.' }, { status: 429 })

    const { currentPassword, newPassword } = await req.json()
    if (!currentPassword || typeof currentPassword !== 'string') {
      return NextResponse.json({ error: 'Enter your current password.' }, { status: 400 })
    }
    if (!user.email) return NextResponse.json({ error: 'Your account has no email on file. Contact support.' }, { status: 400 })

    const passwordOk = await verifyPassword(user.email, currentPassword)
    if (!passwordOk) return NextResponse.json({ error: 'Current password is incorrect.' }, { status: 401 })

    const pwCheck = validatePassword(newPassword || '')
    if (!pwCheck.valid) return NextResponse.json({ error: 'Password too weak', details: pwCheck.errors }, { status: 400 })

    const admin = createAdminClient()
    const { error: updateError } = await admin.auth.admin.updateUserById(user.id, { password: newPassword })
    if (updateError) {
      captureError(updateError, { route: 'POST /api/account/password (updateUserById)', userId: user.id })
      return NextResponse.json({ error: 'Could not update your password. Please try again.' }, { status: 500 })
    }

    // Best-effort security notice -- no-ops cleanly if RESEND_API_KEY isn't
    // set (see src/lib/email.ts), so this never blocks the actual change.
    sendEmail({
      to: user.email,
      subject: 'Your VozIt! password was changed',
      html: `<p>Your VozIt! account password was just changed. If this wasn't you, contact <a href="mailto:support@vozit.net">support@vozit.net</a> immediately.</p>`,
    }).catch(() => {})

    return NextResponse.json({ ok: true })
  } catch (e: any) {
    captureError(e, { route: 'POST /api/account/password' })
    return NextResponse.json({ error: 'Could not update your password. Please try again.' }, { status: 500 })
  }
}
export const dynamic = 'force-dynamic'
