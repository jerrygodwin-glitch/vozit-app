// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { getAuthedUser, createAdminClient, verifyPassword } from '@/lib/supabase-server'
import { sanitizeInput, rateLimit, RATE_LIMITS } from '@/lib/security'
import { captureError } from '@/lib/monitoring'
import { sendEmail } from '@/lib/email'

// POST /api/account/email — changes the signed-in user's login email.
// Requires the current password, re-verified server-side, same as
// /api/account/password and /api/account/delete. Updates both the Supabase
// Auth record (admin.updateUserById — bypasses the double opt-in "click a
// link in your new inbox" flow on purpose, since the password re-check
// already proved this is the account owner) and the denormalized
// `users.email` column the rest of the app reads from.
export async function POST(req: NextRequest) {
  try {
    const { user, supabase } = await getAuthedUser(req)
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const limit = await rateLimit(`account-sensitive:${user.id}`, RATE_LIMITS.auth.max, RATE_LIMITS.auth.window, supabase)
    if (!limit.allowed) return NextResponse.json({ error: 'Too many attempts. Please wait a few minutes and try again.' }, { status: 429 })

    const { password, newEmail } = await req.json()
    if (!password || typeof password !== 'string') {
      return NextResponse.json({ error: 'Enter your password to confirm.' }, { status: 400 })
    }
    if (!user.email) return NextResponse.json({ error: 'Your account has no email on file. Contact support.' }, { status: 400 })

    const emailClean = sanitizeInput(newEmail || '', 254).toLowerCase().trim()
    if (!emailClean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailClean)) {
      return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 })
    }
    if (emailClean === user.email.toLowerCase()) {
      return NextResponse.json({ error: 'That is already your current email.' }, { status: 400 })
    }

    const passwordOk = await verifyPassword(user.email, password)
    if (!passwordOk) return NextResponse.json({ error: 'Password is incorrect.' }, { status: 401 })

    const admin = createAdminClient()
    const { data: existing } = await admin.from('users').select('id').eq('email', emailClean).neq('id', user.id).maybeSingle()
    if (existing) return NextResponse.json({ error: 'That email is already in use by another account.' }, { status: 409 })

    const oldEmail = user.email
    const { error: authError } = await admin.auth.admin.updateUserById(user.id, { email: emailClean, email_confirm: true })
    if (authError) {
      captureError(authError, { route: 'POST /api/account/email (auth updateUserById)', userId: user.id })
      return NextResponse.json({ error: 'Could not update your email. Please try again.' }, { status: 500 })
    }

    const { error: profileError } = await admin.from('users').update({ email: emailClean }).eq('id', user.id)
    if (profileError) captureError(profileError, { route: 'POST /api/account/email (users table)', userId: user.id })

    // Best-effort security notice to BOTH addresses -- no-ops cleanly if
    // RESEND_API_KEY isn't set (see src/lib/email.ts).
    sendEmail({
      to: oldEmail,
      subject: 'Your VozIt! email address was changed',
      html: `<p>Your VozIt! account email was just changed to ${emailClean}. If this wasn't you, contact <a href="mailto:support@vozit.net">support@vozit.net</a> immediately.</p>`,
    }).catch(() => {})
    sendEmail({
      to: emailClean,
      subject: 'This is now your VozIt! login email',
      html: `<p>This address is now used to sign in to your VozIt! account.</p>`,
    }).catch(() => {})

    return NextResponse.json({ ok: true, email: emailClean })
  } catch (e: any) {
    captureError(e, { route: 'POST /api/account/email' })
    return NextResponse.json({ error: 'Could not update your email. Please try again.' }, { status: 500 })
  }
}
export const dynamic = 'force-dynamic'
