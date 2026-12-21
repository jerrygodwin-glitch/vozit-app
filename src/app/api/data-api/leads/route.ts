// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { sanitizeInput, rateLimit, RATE_LIMITS } from '@/lib/security'
import { sendEmail, adminNotificationEmail } from '@/lib/email'
import { sendPushNotification } from '@/lib/push-notifications'
import { getBuyerCategoryLabel } from '@/lib/buyer-categories'

// POST /api/data-api/leads -- the "Request API Access" form on the public
// /advertising-data landing page. Public, unauthenticated, IP rate-limited.
export async function POST(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  const admin = createAdminClient()

  const { allowed } = await rateLimit(`leads:${ip}`, RATE_LIMITS.leads.max, RATE_LIMITS.leads.window, admin)
  if (!allowed) return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429 })

  const body = await req.json().catch(() => ({}))
  const companyName = sanitizeInput(body.company_name, 200)
  const contactName = sanitizeInput(body.contact_name, 200)
  const email = sanitizeInput(body.email, 254).toLowerCase().trim()
  const buyerCategory = typeof body.buyer_category === 'string' ? body.buyer_category : null
  const interest = sanitizeInput(body.interest, 500)
  const message = sanitizeInput(body.message, 2000)

  if (!companyName || !contactName || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: 'company_name, contact_name, and a valid email are required' }, { status: 400 })
  }

  const { data: lead, error } = await admin
    .from('data_buyer_leads')
    .insert({ company_name: companyName, contact_name: contactName, email, buyer_category: buyerCategory, interest, message, status: 'new' })
    .select('id')
    .single()
  if (error || !lead) return NextResponse.json({ error: 'Could not submit your request. Please try again.' }, { status: 500 })

  // Everything below is best-effort notification -- the lead is already
  // saved either way, so a push/email failure never fails this request.
  const categoryLabel = buyerCategory ? getBuyerCategoryLabel(buyerCategory) : 'Unspecified'
  const { data: admins } = await admin.from('users').select('id').eq('role', 'admin')
  await Promise.all(
    (admins ?? []).map((a: any) =>
      sendPushNotification(admin, a.id, {
        title: 'New data buyer inquiry',
        body: `${companyName} (${categoryLabel}) is interested in VozIt's Ground Truth Dividend data.`,
        data: { type: 'data_buyer_lead', lead_id: lead.id },
      })
    )
  )

  const adminEmail = adminNotificationEmail()
  if (adminEmail) {
    await sendEmail({
      to: adminEmail,
      subject: `New data buyer inquiry: ${companyName}`,
      replyTo: email,
      html: `<p><strong>${companyName}</strong> (${categoryLabel}) submitted a data access request on the VozIt advertising-data page.</p>
        <p><strong>Contact:</strong> ${contactName} &lt;${email}&gt;</p>
        <p><strong>Interested in:</strong> ${interest || 'not specified'}</p>
        <p><strong>Message:</strong> ${message || '(none)'}</p>
        <p>Lead id: ${lead.id}</p>`,
    })
  }

  await sendEmail({
    to: email,
    subject: "Thanks for your interest in VozIt's Ground Truth Dividend data",
    html: `<p>Hi ${contactName},</p>
      <p>Thanks for your interest in VozIt Verified Location Intelligence. We'll be in touch within 24 hours.</p>
      <p>-- The VozIt team</p>`,
  })

  return NextResponse.json({ ok: true, message: "Thanks -- we'll be in touch within 24 hours." })
}
export const dynamic = 'force-dynamic'
