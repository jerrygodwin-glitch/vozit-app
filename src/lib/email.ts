// @ts-nocheck
// Transactional email sending -- the first in this codebase. As of
// Prompt 4's pipeline-health-check, this repo had NO email provider at
// all: only Supabase Auth's own built-in emails (password reset, signup
// confirmation), which can't send arbitrary custom content. Prompt 6
// needs real outbound email for the first time (notifying Jerry of a new
// data-buyer lead, and auto-replying to the buyer), so this adds one.
//
// Uses Resend's plain HTTP API via fetch -- no SDK dependency, matching
// this codebase's existing preference (see push-notifications.ts's APNs
// JWT signing, social-distribution.ts's OAuth 1.0a) for calling a
// provider's REST API directly instead of pulling in a wrapper package
// for what is, underneath, one POST request.
//
// Gated the same way every other not-yet-configured integration in this
// codebase is gated (push notifications, the watermark worker): no-ops
// (logs once, returns false) if RESEND_API_KEY isn't set, so this code
// ships complete and starts sending real email the moment Jerry adds one
// environment variable -- no further coding required.

const RESEND_API_URL = 'https://api.resend.com/emails'

export type SendEmailInput = {
  to: string
  subject: string
  html: string
  replyTo?: string
}

export async function sendEmail(input: SendEmailInput): Promise<{ ok: boolean; error?: string }> {
  const apiKey = process.env.RESEND_API_KEY
  const from = process.env.RESEND_FROM_EMAIL || 'VozIt! <noreply@vozit.net>'
  if (!apiKey) {
    console.error('[email] RESEND_API_KEY not configured -- skipping send to', input.to)
    return { ok: false, error: 'email provider not configured' }
  }

  try {
    const res = await fetch(RESEND_API_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from,
        to: [input.to],
        subject: input.subject,
        html: input.html,
        ...(input.replyTo ? { reply_to: input.replyTo } : {}),
      }),
    })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      return { ok: false, error: `Resend API returned ${res.status}: ${body}` }
    }
    return { ok: true }
  } catch (e: any) {
    return { ok: false, error: e?.message || 'unknown error sending email' }
  }
}

// Where admin-facing notifications (new data-buyer lead, etc.) go. Reuses
// the existing single-admin-contact pattern this codebase doesn't
// otherwise have a shared constant for -- set this once in the
// environment rather than hardcoding Jerry's personal address in code.
export function adminNotificationEmail(): string | null {
  return process.env.ADMIN_NOTIFICATION_EMAIL || null
}
