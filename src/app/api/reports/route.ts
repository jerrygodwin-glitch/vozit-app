// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { createServerClient, createAdminClient, getAuthedUser } from '@/lib/supabase-server'
import { cookies } from 'next/headers'
import { calculateTrendingScore, updateTrendingScores } from '@/lib/trending'
import { checkAndPromoteTier } from '@/lib/revenue'
import { rateLimit, RATE_LIMITS, sanitizeInput } from '@/lib/security'
import { moderateContent, logModerationResult } from '@/lib/hive-moderation'
import { applyStrike } from '@/lib/strikes'
import { captureError } from '@/lib/monitoring'
import { lookupWeather } from '@/lib/weather'
import { excludeExclusiveHoldFilter } from '@/lib/exclusive-hold'

export async function GET(req: NextRequest) {
  try {
    // getAuthedUser resolves to { user: null } for an anonymous visitor
    // (no cookie session, no Bearer header) rather than throwing, so this
    // is safe to call unconditionally — anonymous viewers just skip the
    // blocked-users filter below.
    const { user: viewer, supabase } = await getAuthedUser(req)
    const url = new URL(req.url)
    const region = url.searchParams.get('region')
    const category = url.searchParams.get('category')
    const sort = url.searchParams.get('sort') || 'recent' // recent | trending | top | credible
    const limit = parseInt(url.searchParams.get('limit') || '20')
    const offset = parseInt(url.searchParams.get('offset') || '0')

    // Strip characters that would break PostgREST's .or() filter syntax
    // (commas/parens are filter-string delimiters, not literal search text)
    const qRaw = url.searchParams.get('q')
    const q = qRaw ? qRaw.replace(/[,()]/g, '').trim().slice(0, 100) : ''

    let query = supabase
      .from('reports')
      .select('*, user:users(id, username, display_name, tier, credibility_score)')
      .eq('status', 'published')
      .or(excludeExclusiveHoldFilter())

    if (region) {
      query = query.ilike('location_name', `%${region}%`)
    }

    if (category && category !== 'all') {
      query = query.eq('category', category)
    }

    if (q) {
      query = query.or(`title.ilike.%${q}%,who.ilike.%${q}%,what.ilike.%${q}%,why.ilike.%${q}%,location_name.ilike.%${q}%`)
    }

    // Hide reports from anyone the viewer has blocked — required by
    // Apple's UGC review guidelines (block must actually stop the
    // blocked user's content from surfacing, not just sit in a list).
    if (viewer) {
      const { data: blocks } = await supabase.from('blocked_users').select('blocked_id').eq('blocker_id', viewer.id)
      const blockedIds = (blocks || []).map((b: any) => b.blocked_id)
      if (blockedIds.length > 0) {
        query = query.not('user_id', 'in', `(${blockedIds.join(',')})`)
      }
    }

    // Sort by trending score, recency, votes, or credibility
    switch (sort) {
      case 'trending':
        query = query.order('trending_score', { ascending: false })
        break
      case 'top':
        query = query.order('upvotes', { ascending: false })
        break
      case 'credible':
        query = query.order('credibility_pct', { ascending: false })
        break
      default:
        query = query.order('created_at', { ascending: false })
    }

    const { data, error, count } = await query.range(offset, offset + limit - 1)
    if (error) throw error

    return NextResponse.json({ reports: data || [], total: count || 0 })
  } catch (e: any) {
    captureError(e, { route: 'GET /api/reports' })
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const { user, supabase } = await getAuthedUser(req)
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    // Creating/publishing a report, deciding its moderation status, and
    // banning/promoting the author are all server-decided outcomes, not
    // things the reporter's own session should be trusted to write directly
    // — a logged-in user's own client can touch the reports/users tables so
    // narrowly now (see the RLS/column-grant migration) that any of these
    // writes made with the request's own `supabase` client would simply be
    // rejected. `admin` is for exactly these privileged writes; `supabase`
    // stays in use above for plain reads scoped to the requester themselves.
    const admin = createAdminClient()

    const limit = await rateLimit(`upload:${user.id}`, RATE_LIMITS.upload.max, RATE_LIMITS.upload.window, supabase)
    if (!limit.allowed) {
      return NextResponse.json({ error: 'You are posting reports too quickly. Please wait before submitting another.' }, { status: 429 })
    }

    const body = await req.json()
    const { title, who, what, where_text, when_happened, why, location_name, location_lat, location_lng, mux_upload_id, content_hash, update_to_report_id, category, assignment_id, bearing_degrees, altitude_meters, tilt_degrees, roll_degrees, transcript, timezone, original_language, witnessed_firsthand, submission_channel, metadata_quality } = body

    // Both default to the column's own existing default when the caller
    // doesn't send them (every web request) — only the mobile app sends
    // these explicitly today, as 'app' / 'full'.
    const SUBMISSION_CHANNELS = ['website', 'app', 'telegram', 'whatsapp']
    const submissionChannelClean = SUBMISSION_CHANNELS.includes(submission_channel) ? submission_channel : 'website'
    const METADATA_QUALITIES = ['full', 'partial', 'minimal']
    const metadataQualityClean = METADATA_QUALITIES.includes(metadata_quality) ? metadata_quality : 'full'

    // Validate against Intl itself rather than a regex — an invalid IANA
    // name here wouldn't fail loudly, it'd just make the watermark worker's
    // Intl.DateTimeFormat call throw later, in a background job with no
    // user watching. Store null instead of a bad value; the worker already
    // falls back to UTC when this column is null.
    let reporterTimezoneClean: string | null = null
    if (typeof timezone === 'string' && timezone.length < 100) {
      try { new Intl.DateTimeFormat('en-US', { timeZone: timezone }); reporterTimezoneClean = timezone } catch {}
    }

    if (!title) return NextResponse.json({ error: 'Title required' }, { status: 400 })

    const CATEGORIES = ['justice', 'politics', 'economy', 'environment', 'crisis', 'entertainment', 'sports', 'other']
    const categoryClean = CATEGORIES.includes(category) ? category : 'other'

    // Tagging a report to an assignment happens as part of the same, normal
    // publish flow — it never gates whether the report gets published. It
    // only ever affects whether that report is later eligible to draw a fee
    // from that assignment's pool, decided separately by the assignment's
    // creator (see /api/assignments/review).
    let assignmentIdClean: string | null = null
    if (assignment_id) {
      const { data: assignment } = await supabase.from('assignments').select('id, status').eq('id', assignment_id).single()
      if (assignment?.status === 'active') assignmentIdClean = assignment.id
    }

    // Posting an update to an earlier report — link them via series_id/series_part
    // so the feed and report page can show them as one unfolding story instead of
    // disconnected posts.
    let seriesId: string | null = null
    let seriesPart = 1
    if (update_to_report_id) {
      const { data: parent } = await supabase
        .from('reports')
        .select('id, user_id, series_id, series_part')
        .eq('id', update_to_report_id)
        .single()

      if (!parent || parent.user_id !== user.id) {
        return NextResponse.json({ error: 'You can only post updates to your own reports.' }, { status: 403 })
      }

      if (parent.series_id) {
        seriesId = parent.series_id
        const { data: latest } = await supabase
          .from('reports')
          .select('series_part')
          .eq('series_id', parent.series_id)
          .order('series_part', { ascending: false })
          .limit(1)
          .single()
        seriesPart = (latest?.series_part || parent.series_part || 1) + 1
      } else {
        // First update to this report — retroactively start a series with the original as part 1
        seriesId = crypto.randomUUID()
        seriesPart = 2
        await admin.from('reports').update({ series_id: seriesId, series_part: 1 }).eq('id', parent.id)
      }
    }

    // Check for duplicate content hash
    if (content_hash) {
      const { data: dup } = await supabase
        .from('reports')
        .select('id')
        .eq('content_hash', content_hash)
        .limit(1)
      if (dup?.length) {
        return NextResponse.json({ error: 'Duplicate content detected', existingId: dup[0].id }, { status: 409 })
      }
    }

    // who/what/where_text/why are all NOT NULL on reports, same as
    // location_name was — '' (not null) when the reporter hasn't filled
    // them in yet (e.g. mid Quick-mode flow, before AI suggestions land),
    // since the display already treats an empty string as "nothing to
    // show" and renders correctly either way.
    const titleClean = sanitizeInput(title, 200)
    const whoClean = who ? sanitizeInput(who, 2000) : ''
    const whatClean = what ? sanitizeInput(what, 2000) : ''
    const whereTextClean = where_text ? sanitizeInput(where_text, 500) : ''
    const whyClean = why ? sanitizeInput(why, 2000) : ''
    // reports.location_name is NOT NULL, but the upload form never actually
    // sends a separate location_name field at all — only where_text. Falling
    // through to the best available alternative (the reporter's own "where"
    // answer, then raw GPS coordinates, then a plain placeholder) instead of
    // inserting null, which failed this exact constraint on every report.
    const locationNameClean = location_name
      ? sanitizeInput(location_name, 200)
      : whereTextClean || (location_lat != null && location_lng != null ? `${location_lat}, ${location_lng}` : 'Unknown location')

    // Pre-publish text moderation — the video itself is scanned separately once
    // Mux finishes processing it (see /api/mux-webhook). This catches abusive
    // titles/descriptions before they ever reach the public feed.
    const textModeration = await moderateContent({
      title: titleClean, who: whoClean, what: whatClean, why: whyClean,
      whenHappened: when_happened || null, locationName: locationNameClean,
      locationLat: location_lat ?? null, locationLng: location_lng ?? null,
    })
    let status: 'published' | 'flagged' | 'removed' = 'published'
    if (textModeration.autoAction === 'auto_remove' || textModeration.autoAction === 'auto_ban') {
      status = 'removed'
    } else if (textModeration.autoAction === 'flag_review') {
      status = 'flagged'
    }

    // Best-effort weather lookup — never blocks publishing if it's slow or fails
    const weatherData = (location_lat && location_lng) ? await lookupWeather(location_lat, location_lng) : null

    // Insert report
    const { data: report, error } = await admin.from('reports').insert({
      user_id: user.id,
      title: titleClean,
      who: whoClean,
      what: whatClean,
      where_text: whereTextClean,
      // Also NOT NULL — falls back to the submission time itself rather
      // than null when the reporter hasn't specified a when_happened value.
      when_happened: when_happened || new Date().toISOString(),
      why: whyClean,
      location_name: locationNameClean,
      location_lat: location_lat || null,
      location_lng: location_lng || null,
      category: categoryClean,
      assignment_id: assignmentIdClean,
      bearing_degrees: bearing_degrees ?? null,
      altitude_meters: altitude_meters ?? null,
      tilt_degrees: tilt_degrees ?? null,
      roll_degrees: roll_degrees ?? null,
      reporter_timezone: reporterTimezoneClean,
      weather_data: weatherData,
      transcript: transcript ? sanitizeInput(transcript, 5000) : null,
      mux_upload_id: mux_upload_id || null,
      content_hash: content_hash || null,
      series_id: seriesId,
      series_part: seriesPart,
      status,
      original_language: typeof original_language === 'string' ? original_language.slice(0, 20) : null,
      witnessed_firsthand: !!witnessed_firsthand,
      submission_channel: submissionChannelClean,
      metadata_quality: metadataQualityClean,
      show_crisis_resources: textModeration.showCrisisResources,
      upvotes: 0,
      downvotes: 0,
      credibility_pct: 80,
      trending_score: status === 'published' ? 100 : 0, // Initial boost for new published reports
    }).select().single()

    if (error) throw error

    // Make sure a contributor row exists so the assignment payout trigger's
    // "credit contributor" step has something to update once/if this report
    // is later accepted — tagging a report to an assignment implicitly joins it.
    if (assignmentIdClean) {
      await supabase.from('assignment_contributors').upsert(
        { assignment_id: assignmentIdClean, user_id: user.id },
        { onConflict: 'assignment_id,user_id', ignoreDuplicates: true }
      )
    }

    await logModerationResult(admin, report.id, textModeration)

    if (textModeration.autoAction === 'auto_ban') {
      await admin.from('users').update({
        is_banned: true,
        ban_reason: `Auto-banned: ${textModeration.flags.map(f => f.category).join(', ')}`,
      }).eq('id', user.id)
    }

    // High-confidence auto-removal (fabrication/exploitation categories only —
    // newsworthy content like violence/weapons/gore can never reach this
    // branch, see NEWSWORTHY_CATEGORIES in hive-moderation.ts) applies the
    // same strike escalation a human moderator's 'remove' action would.
    // Skipped for self-harm removals (noStrikeRemoval) — the uploader may
    // be the person at risk, and a strike is the wrong response to that.
    if (textModeration.autoAction === 'auto_remove' && !textModeration.noStrikeRemoval) {
      await applyStrike(createAdminClient(), {
        userId: user.id,
        reportId: report.id,
        reason: `Auto-removed: ${textModeration.flags.map(f => f.category).join(', ')}`,
      })
    }

    // report_count is incremented automatically by the trg_increment_report_count
    // DB trigger on INSERT — do not also increment it here, or tier promotion
    // (which reads report_count) will fire at half the intended report count.

    // Check for tier promotion
    const promotion = status === 'published' ? await checkAndPromoteTier(admin, user.id) : { promoted: false }

    return NextResponse.json({
      ok: true,
      report,
      moderation: status !== 'published' ? { status, flags: textModeration.flags.map(f => f.category) } : null,
      promotion: promotion.promoted ? {
        from: promotion.oldTier,
        to: promotion.newTier,
      } : null,
    })
  } catch (e: any) {
    captureError(e, { route: 'POST /api/reports' })
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}
export const dynamic = 'force-dynamic'
