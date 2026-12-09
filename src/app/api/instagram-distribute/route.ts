// @ts-nocheck
// Posts a published report to VozIt's official Instagram account, as its
// own fully independent request — NOT part of the mux-webhook background
// chain.
//
// Why this exists as a separate route at all: Instagram's container
// processing is the slowest, least predictable step of the 6-platform
// distribution, and was sharing mux-webhook's single 300s function budget
// with watermarking + YouTube/TikTok/Facebook/X/Telegram. Confirmed
// directly across several real runs: that shared chain alone can take
// 180-280s before Instagram ever gets a turn, routinely leaving it too
// little time to finish — not because Instagram or the code was broken,
// but because six sequential steps plus a multi-minute encode simply
// don't fit one serverless invocation's clock together with a step that
// itself sometimes needs 2+ minutes.
//
// This route is called (fire-and-forget from mux-webhook's point of view)
// right after watermarking finishes. It acknowledges almost immediately
// and does the actual posting inside its OWN waitUntil — exactly the same
// pattern mux-webhook.ts itself already uses relative to Mux's webhook
// call. That gives Instagram a full, fresh ~280s of its own, with zero
// contention from anything else.
import { NextRequest, NextResponse } from 'next/server'
import { waitUntil } from '@vercel/functions'
import { createAdminClient } from '@/lib/supabase-server'
import { postToInstagram } from '@/lib/social-distribution'
import { rateLimit } from '@/lib/security'
import { logVozItDistribution } from '@/lib/auto-distribute'
import { captureError, captureMessage } from '@/lib/monitoring'

export async function POST(req: NextRequest) {
  if (!process.env.VOZIT_INTERNAL_SECRET || req.headers.get('x-internal-secret') !== process.env.VOZIT_INTERNAL_SECRET) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await req.json().catch(() => ({}))
  const { reportId, title, reporterUsername, locationName, location, videoUrl, reportUrl, durationSeconds } = body
  if (!reportId || !videoUrl) {
    return NextResponse.json({ error: 'reportId and videoUrl required' }, { status: 400 })
  }

  const accessToken = process.env.VOZIT_INSTAGRAM_TOKEN
  const igUserId = process.env.VOZIT_INSTAGRAM_USER_ID
  const supabase = createAdminClient()

  if (!accessToken || !igUserId) {
    // Not configured — log it the same way every other failure gets
    // logged, rather than the caller never knowing this ran at all.
    await logVozItDistribution(supabase, reportId, [{
      platform: 'instagram', success: false, error: 'Missing Instagram credentials', distributedAt: new Date().toISOString(),
    }])
    return NextResponse.json({ ok: true, skipped: 'not configured' })
  }

  // Confirmed directly against real production data: every single failure
  // showing Meta's internal "OIL" storage error (FILE_NOT_FOUND/FILE_DELETED)
  // was on a video over 90s, while the one at exactly 90.0s succeeded — and a
  // generic, unrelated sample video of ordinary length uploaded with zero
  // issues on the same account/app. That rules out an account-level
  // restriction and points at Instagram's Reels Content Publishing API
  // enforcing an undocumented-in-the-error ~90s ceiling, which it fails on
  // internally rather than rejecting cleanly. The app's own live recorder
  // already hard-caps at exactly 90s (CameraRecorder.tsx), so this only ever
  // bites the file-upload path's 95s grace window or unusually long test
  // clips — never a normal live-recorded report. Skipping here (instead of
  // still attempting and burning 3 guaranteed-failed retries every time)
  // keeps that edge case from wasting time/log noise.
  const INSTAGRAM_MAX_DURATION_SECONDS = 90
  if (typeof durationSeconds === 'number' && durationSeconds > INSTAGRAM_MAX_DURATION_SECONDS) {
    await logVozItDistribution(supabase, reportId, [{
      platform: 'instagram', success: false,
      error: `Skipped: video is ${durationSeconds}s, over Instagram Reels API's ${INSTAGRAM_MAX_DURATION_SECONDS}s limit`,
      distributedAt: new Date().toISOString(),
    }])
    return NextResponse.json({ ok: true, skipped: 'video too long for Instagram Reels API' })
  }

  // The real work happens here, in this route's own background job — this
  // is what lets the HTTP response below return in milliseconds while the
  // actual container upload/processing/publish (which can take minutes)
  // keeps running on its own clock, fully independent of mux-webhook's.
  waitUntil((async () => {
    const limit = await rateLimit('instagram_vozit_channel_post', 25, 86400, supabase)
    if (!limit.allowed) {
      return logVozItDistribution(supabase, reportId, [{
        platform: 'instagram', success: false, error: 'Instagram daily post limit (25/24h) reached', distributedAt: new Date().toISOString(),
      }])
    }

    const caption = `${title}\n\n📹 @${reporterUsername} via VozIt${locationName ? `\n📍 ${locationName}` : ''}\n\n#VozIt #IWasThere #CitizenJournalism`
    // 20s margin reserved under this route's own 300s maxDuration, same
    // pattern as mux-webhook.ts — gives postToInstagram's container poll
    // a real, almost-full budget instead of a guessed constant.
    const pollDeadline = Date.now() + (300 - 20) * 1000

    const result = await postToInstagram({ accessToken, igUserId, caption, videoUrl, reportUrl, location, pollDeadline })
    if (!result.success) captureMessage('Instagram distribution failed', { reportId, error: result.error })
    return logVozItDistribution(supabase, reportId, [result])
  })().catch(e => captureError(e, { route: 'POST /api/instagram-distribute', reportId })))

  return NextResponse.json({ ok: true, queued: true })
}

export const dynamic = 'force-dynamic'
export const maxDuration = 300
