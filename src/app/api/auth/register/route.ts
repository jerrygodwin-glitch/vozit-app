// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { createServerClient, createAdminClient } from '@/lib/supabase-server'
import { cookies } from 'next/headers'
import { validatePassword, sanitizeInput, sanitizeUsername, rateLimit, RATE_LIMITS } from '@/lib/security'
import { captureError } from '@/lib/monitoring'

export async function POST(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  const supabase = createServerClient()
  const limit = await rateLimit(`register:${ip}`, RATE_LIMITS.register.max, RATE_LIMITS.register.window, supabase)
  if (!limit.allowed) return NextResponse.json({ error: 'Too many registration attempts. Try again later.' }, { status: 429 })

  try {
    const { email, password, username, display_name, turnstile_token, terms_accepted } = await req.json()

    // Server-side enforcement, not just the signup page's checkbox — that
    // UI gate alone wouldn't stop a direct call to this endpoint, and a
    // clickwrap agreement needs a real recorded moment of acceptance to
    // mean anything if it's ever actually relied on.
    if (terms_accepted !== true) {
      return NextResponse.json({ error: 'You must agree to the Terms, Privacy Policy, and Cookie Policy to create an account.' }, { status: 400 })
    }

    const emailClean = sanitizeInput(email, 254).toLowerCase().trim()
    if (!emailClean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailClean))
      return NextResponse.json({ error: 'Valid email address required' }, { status: 400 })

    const pwCheck = validatePassword(password)
    if (!pwCheck.valid) return NextResponse.json({ error: 'Password too weak', details: pwCheck.errors }, { status: 400 })

    const usernameCheck = sanitizeUsername(username || '')
    if (!usernameCheck.valid) return NextResponse.json({ error: usernameCheck.error }, { status: 400 })

    // Cloudflare Turnstile CAPTCHA. TURNSTILE_SECRET_KEY is not provisioned yet
    // (no Cloudflare Turnstile site has been created for this app), so this
    // check is currently a no-op everywhere, including production — it used to
    // hard-fail every signup in production when the secret was missing, which
    // silently took registration offline for weeks before anyone noticed.
    // Once a real Turnstile site exists, set TURNSTILE_SECRET_KEY (server) and
    // NEXT_PUBLIC_TURNSTILE_SITE_KEY (client, already read by the signup page)
    // and this block starts enforcing it automatically.
    if (process.env.TURNSTILE_SECRET_KEY) {
      if (!turnstile_token) return NextResponse.json({ error: 'CAPTCHA verification required' }, { status: 400 })
      const captchaRes = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secret: process.env.TURNSTILE_SECRET_KEY, response: turnstile_token, remoteip: ip }),
      })
      const captchaData = await captchaRes.json()
      if (!captchaData.success) return NextResponse.json({ error: 'CAPTCHA failed. Please try again.' }, { status: 400 })
    }

    const { data: existing } = await supabase.from('users').select('id').eq('username', usernameCheck.cleaned).single()
    if (existing) return NextResponse.json({ error: 'Username already taken' }, { status: 409 })

    const { data: authData, error: authError } = await supabase.auth.signUp({
      email: emailClean, password,
      options: {
        data: { username: usernameCheck.cleaned, display_name: sanitizeInput(display_name || username, 50) },
        emailRedirectTo: `${process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'}/auth/callback`,
      },
    })
    if (authError) return NextResponse.json({ error: authError.message }, { status: 400 })

    if (authData.user) {
      // Email confirmation is required on this project, so signUp() does
      // NOT return an active session — auth.uid() is null on `supabase`
      // (the cookie-based client) until the user clicks the verification
      // link. Inserting the profile on that client therefore hit RLS and
      // failed on every single signup, not just the rare username-race
      // case this was originally written for. Use the admin client here
      // instead — every input reaching this point (email, password,
      // username) was already validated above, and authData.user.id came
      // straight from Supabase's own signUp() response, not from anything
      // client-supplied, so there's nothing for a user to spoof.
      let admin
      try {
        admin = createAdminClient()
      } catch (e: any) {
        captureError(e, { route: 'POST /api/auth/register (admin client init)', userId: authData.user.id })
        return NextResponse.json({ error: 'Account setup failed. Please try again.' }, { status: 500 })
      }

      // A DB trigger (handle_new_user, on auth.users) already creates this
      // row the instant signUp() succeeds, using the same username/
      // display_name passed above — confirmed directly: this used to be an
      // .insert() here, which collided with the trigger's row on the
      // primary key on every single registration, no exceptions, and the
      // 23505 from that collision was being misreported as "username
      // taken" regardless of what actually conflicted. Email/password
      // signup was fully broken because of this; OAuth worked because that
      // path never attempted a second insert. Updating the row the trigger
      // already made, rather than inserting a new one, fixes this.
      const { data: updated, error: profileError } = await admin.from('users')
        .update({
          email: emailClean, username: usernameCheck.cleaned,
          display_name: sanitizeInput(display_name || username, 50),
          tier: 'starter', credibility_score: 0, total_earned: 0, is_admin: false, is_banned: false,
          terms_accepted_at: new Date().toISOString(),
        })
        .eq('id', authData.user.id)
        .select()
        .single()
      if (profileError || !updated) {
        captureError(profileError || new Error('profile update affected no rows'), { route: 'POST /api/auth/register (profile update)', userId: authData.user.id })
        // A genuine username race (two people submitting the same username
        // at once) still surfaces here as a real 23505 on the username
        // column now, not a false positive from the primary key. Clean up
        // the auth user we just created so this isn't left as a dead,
        // profile-less account blocking that email address forever.
        await admin.auth.admin.deleteUser(authData.user.id).catch(() => {})
        if (profileError?.code === '23505') {
          return NextResponse.json({ error: 'That username was just taken. Please choose another.' }, { status: 409 })
        }
        return NextResponse.json({ error: 'Account setup failed. Please try again.' }, { status: 500 })
      }
    }

    return NextResponse.json({ ok: true, message: 'Account created. Check your email to verify.', requiresVerification: true })
  } catch (e: any) {
    // Never echo e.message to the client — it's an internal error string
    // (this is exactly how "supabaseKey is required" leaked straight to
    // the signup form instead of a usable message), captured for us, not
    // meant for an end user to read.
    captureError(e, { route: 'POST /api/auth/register' })
    return NextResponse.json({ error: 'Account setup failed. Please try again.' }, { status: 500 })
  }
}
export const dynamic = 'force-dynamic'
