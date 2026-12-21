// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { sendPushNotification } from '@/lib/push-notifications'

// Internal, machine-to-machine endpoint so a Supabase Edge Function (which
// runs in Deno, on its own set of secrets) can trigger a real push
// notification without duplicating src/lib/push-notifications.ts's
// APNs/FCM logic a second time in Deno. Only the Ground Truth Dividend
// attribution engine (supabase/functions/attribute-sale) calls this today.
//
// Auth: reuses the same CRON_SECRET shared secret already used for the
// cron -> edge-function direction (package-data-products, list-data-
// products), just read here as a plain Vercel env var instead of a
// Supabase Vault secret -- same value, both places, so there's only one
// secret to manage for "trusted internal caller."
export async function POST(req: NextRequest) {
  const secret = req.headers.get('x-internal-secret')
  if (!secret || !process.env.CRON_SECRET || secret !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  const { user_id, title, body, data } = await req.json()
  if (!user_id || !title || !body) {
    return NextResponse.json({ error: 'user_id, title, and body are required' }, { status: 400 })
  }

  const admin = createAdminClient()
  // sendPushNotification never throws and no-ops silently if APNs/FCM
  // aren't configured yet -- this route is just a thin pass-through.
  await sendPushNotification(admin, user_id, { title, body, data })
  return NextResponse.json({ ok: true })
}
export const dynamic = 'force-dynamic'
