// @ts-nocheck
// Auto-distribute published reports to VozIt's official social channels
// Triggered after a report passes moderation in the Mux webhook pipeline
// Uses VozIt's own platform tokens (stored as env vars)

import { postToYouTube, postToTikTok, postToInstagram, postToFacebook, postToX, postToTelegram } from './social-distribution'
import type { DistributionResult } from './social-distribution'
import { rateLimit } from './security'

// YouTube access tokens expire in ~1 hour — unlike the other platforms'
// effectively-permanent tokens, there's no single static value that keeps
// working. Instead this holds a refresh token (which doesn't expire under
// normal use) and exchanges it for a fresh access token right before each
// upload, via Google's own token endpoint.
async function getYouTubeAccessToken(): Promise<{ token: string; error?: string }> {
  const refreshToken = process.env.VOZIT_YOUTUBE_REFRESH_TOKEN
  const clientId = process.env.VOZIT_YOUTUBE_CLIENT_ID
  const clientSecret = process.env.VOZIT_YOUTUBE_CLIENT_SECRET
  if (!refreshToken || !clientId || !clientSecret) return { token: '', error: 'Missing YouTube credentials' }

  try {
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        refresh_token: refreshToken,
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'refresh_token',
      }),
    })
    const text = await res.text()
    if (!res.ok) return { token: '', error: `Google token refresh failed (${res.status}): ${text.slice(0, 300)}` }
    const data = JSON.parse(text)
    return data.access_token ? { token: data.access_token } : { token: '', error: `Google response had no access_token: ${text.slice(0, 300)}` }
  } catch (e: any) {
    return { token: '', error: `Token refresh request threw: ${e.message}` }
  }
}

// TikTok access tokens expire in 24 hours — same reasoning as YouTube's
// getYouTubeAccessToken() above, just a longer-lived token and a
// different refresh endpoint.
async function getTikTokAccessToken(): Promise<{ token: string; error?: string }> {
  const refreshToken = process.env.VOZIT_TIKTOK_REFRESH_TOKEN
  const clientKey = process.env.VOZIT_TIKTOK_CLIENT_KEY
  const clientSecret = process.env.VOZIT_TIKTOK_CLIENT_SECRET
  if (!refreshToken || !clientKey || !clientSecret) return { token: '', error: 'Missing TikTok credentials' }

  try {
    const res = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_key: clientKey,
        client_secret: clientSecret,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }),
    })
    const text = await res.text()
    if (!res.ok) return { token: '', error: `TikTok token refresh failed (${res.status}): ${text.slice(0, 300)}` }
    const data = JSON.parse(text)
    return data.access_token ? { token: data.access_token } : { token: '', error: `TikTok response had no access_token: ${text.slice(0, 300)}` }
  } catch (e: any) {
    return { token: '', error: `Token refresh request threw: ${e.message}` }
  }
}

// VozIt's official platform accounts — tokens from env vars
function getVozItAccounts() {
  return {
    youtube: {
      // Readiness is based on having the refresh-token credentials, not a
      // (nonexistent, for YouTube) static access token — the real token is
      // resolved just-in-time by getYouTubeAccessToken() right before
      // posting, since any value fetched here would likely be stale by the
      // time the upload actually runs.
      enabled: !!(process.env.VOZIT_YOUTUBE_REFRESH_TOKEN && process.env.VOZIT_YOUTUBE_CLIENT_ID && process.env.VOZIT_YOUTUBE_CLIENT_SECRET),
      accessToken: '',
    },
    tiktok: {
      // Same just-in-time pattern as YouTube — TikTok access tokens expire
      // in 24 hours, so a value fetched here would go stale.
      enabled: !!(process.env.VOZIT_TIKTOK_REFRESH_TOKEN && process.env.VOZIT_TIKTOK_CLIENT_KEY && process.env.VOZIT_TIKTOK_CLIENT_SECRET),
      accessToken: '',
    },
    instagram: {
      enabled: !!process.env.VOZIT_INSTAGRAM_TOKEN,
      accessToken: process.env.VOZIT_INSTAGRAM_TOKEN || '',
      igUserId: process.env.VOZIT_INSTAGRAM_USER_ID || '',
    },
    facebook: {
      enabled: !!process.env.VOZIT_FACEBOOK_TOKEN,
      accessToken: process.env.VOZIT_FACEBOOK_TOKEN || '',
      pageId: process.env.VOZIT_FACEBOOK_PAGE_ID || '',
    },
    x: {
      // X's media upload requires OAuth 1.0a signing (all 4 values
      // together), not a single bearer token — see postToX in
      // social-distribution.ts.
      enabled: !!(process.env.VOZIT_X_CONSUMER_KEY && process.env.VOZIT_X_CONSUMER_SECRET && process.env.VOZIT_X_ACCESS_TOKEN && process.env.VOZIT_X_ACCESS_TOKEN_SECRET),
      consumerKey: process.env.VOZIT_X_CONSUMER_KEY || '',
      consumerSecret: process.env.VOZIT_X_CONSUMER_SECRET || '',
      accessToken: process.env.VOZIT_X_ACCESS_TOKEN || '',
      accessTokenSecret: process.env.VOZIT_X_ACCESS_TOKEN_SECRET || '',
    },
    telegram: {
      enabled: !!process.env.VOZIT_TELEGRAM_BOT_TOKEN,
      botToken: process.env.VOZIT_TELEGRAM_BOT_TOKEN || '',
      channelUsername: process.env.VOZIT_TELEGRAM_CHANNEL || '@VozItNews',
    },
  }
}

// Auto-post a published report to all of VozIt's channels
export async function autoDistributeToVozItChannels(params: {
  reportId: string
  title: string
  description: string
  playbackId: string
  watermarkedUrl?: string
  telegramUrl?: string // a smaller re-encode produced only when watermarkedUrl came out over Telegram's 50MB bot-upload cap
  locationName?: string
  location?: { lat: number; lng: number }
  reporterUsername: string
  reporterTier: string
  supabase?: any // admin client — only used for Instagram's daily-post rate limit below
  deadline?: number // absolute Date.now()-style ms timestamp — passed to Instagram's poll, see the note by its call below
}): Promise<{
  results: DistributionResult[]
  platformsPosted: string[]
  platformsFailed: string[]
}> {
  const accounts = getVozItAccounts()
  const results: DistributionResult[] = []

  // Prefer the branded, watermarked copy once the worker has produced one —
  // otherwise this posts the raw, unbranded master to VozIt's own public
  // channels with zero VozIt/reporter credit visible.
  const videoUrl = params.watermarkedUrl || `https://stream.mux.com/${params.playbackId}/high.mp4`
  const reportUrl = `${process.env.NEXT_PUBLIC_APP_URL || 'https://vozit.net'}/report/${params.reportId}`
  const tags = ['VozIt', 'citizenjournalism', 'IWasThere', 'eyewitness', params.locationName || ''].filter(Boolean)

  const description = [
    params.description,
    '',
    `📹 Reported by @${params.reporterUsername} via VozIt`,
    `🔗 Full report: ${reportUrl}`,
    '',
    '#VozIt #IWasThere #CitizenJournalism #Eyewitness',
    params.locationName ? `#${params.locationName.replace(/[^a-zA-Z0-9]/g, '')}` : '',
  ].filter(Boolean).join('\n')

  // YouTube — full video upload
  if (accounts.youtube.enabled) {
    const youtube = await getYouTubeAccessToken()
    if (youtube.token) {
      const r = await postToYouTube({
        accessToken: youtube.token,
        title: `[EYEWITNESS] ${params.title}`,
        description,
        videoUrl,
        tags,
        location: params.location,
      })
      results.push(r)
    } else {
      results.push({
        platform: 'youtube',
        success: false,
        error: youtube.error || 'Could not refresh YouTube access token',
        distributedAt: new Date().toISOString(),
      })
    }
  }

  // TikTok — post as TikTok video
  if (accounts.tiktok.enabled) {
    const tiktok = await getTikTokAccessToken()
    if (tiktok.token) {
      const r = await postToTikTok({
        accessToken: tiktok.token,
        title: `${params.title} #VozIt #IWasThere`,
        videoUrl,
        reportUrl,
      })
      results.push(r)
    } else {
      results.push({
        platform: 'tiktok',
        success: false,
        error: tiktok.error || 'Could not refresh TikTok access token',
        distributedAt: new Date().toISOString(),
      })
    }
  }

  // Facebook — post to VozIt page
  if (accounts.facebook.enabled) {
    const r = await postToFacebook({
      accessToken: accounts.facebook.accessToken,
      pageId: accounts.facebook.pageId,
      title: params.title,
      description,
      videoUrl,
    })
    results.push(r)
  }

  // X — tweet with video
  if (accounts.x.enabled) {
    const tweetText = params.title.length > 200
      ? params.title.slice(0, 197) + '...'
      : params.title
    const r = await postToX({
      consumerKey: accounts.x.consumerKey,
      consumerSecret: accounts.x.consumerSecret,
      accessToken: accounts.x.accessToken,
      accessTokenSecret: accounts.x.accessTokenSecret,
      text: `🔴 EYEWITNESS: ${tweetText}`,
      videoUrl,
      reportUrl,
    })
    results.push(r)
  }

  // Telegram — post as a video message in the channel. Uses the
  // Telegram-specific compressed copy when one exists (the main
  // watermarked file came out over the Bot API's 50MB upload cap) —
  // confirmed directly as a real, recurring failure otherwise
  // ("Request Entity Too Large") on ordinary, not-unusually-long reports.
  if (accounts.telegram.enabled) {
    const r = await postToTelegram({
      botToken: accounts.telegram.botToken,
      channelUsername: accounts.telegram.channelUsername,
      caption: description,
      videoUrl: params.telegramUrl || videoUrl,
    })
    results.push(r)
  }

  // Instagram — post as Reel. Deliberately runs LAST, after every other
  // platform. Confirmed directly against a real run: the whole chain
  // (watermarking + all 6 platforms) took 279s out of this route's 300s
  // hard ceiling (mux-webhook's maxDuration), and Instagram's own upload+
  // processing step alone cost ~161s of that — with Instagram positioned
  // third (as it used to be), a slow or stuck Instagram run risks the
  // function getting killed before Facebook/X/Telegram ever get to run,
  // turning one platform's problem into three. Running it last means
  // every other platform has already succeeded before Instagram's own
  // (slower, less reliable) step even starts, so a timeout here can only
  // ever cost Instagram itself. Instagram caps API-published posts at 25
  // per 24 hours per account; this reuses the same persistent rate
  // limiter every auth route already relies on rather than a bespoke
  // counter.
  if (accounts.instagram.enabled) {
    const limit = await rateLimit('instagram_vozit_channel_post', 25, 86400, params.supabase)
    if (!limit.allowed) {
      results.push({ platform: 'instagram', success: false, error: 'Instagram daily post limit (25/24h) reached', distributedAt: new Date().toISOString() })
    } else {
      const r = await postToInstagram({
        accessToken: accounts.instagram.accessToken,
        igUserId: accounts.instagram.igUserId,
        caption: `${params.title}\n\n📹 @${params.reporterUsername} via VozIt${params.locationName ? `\n📍 ${params.locationName}` : ''}\n\n#VozIt #IWasThere #CitizenJournalism`,
        videoUrl,
        reportUrl,
        location: params.location,
        pollDeadline: params.deadline,
      })
      results.push(r)
    }
  }

  return {
    results,
    platformsPosted: results.filter(r => r.success).map(r => r.platform),
    platformsFailed: results.filter(r => !r.success).map(r => r.platform),
  }
}

// Store VozIt channel distribution results
export async function logVozItDistribution(
  supabase: any,
  reportId: string,
  results: DistributionResult[],
) {
  for (const result of results) {
    const { error } = await supabase.from('social_distributions').insert({
      report_id: reportId,
      platform: result.platform,
      platform_post_id: result.postId,
      post_url: result.postUrl,
      // The real table has no separate success/error columns — fold the
      // failure reason into status so it isn't lost.
      status: result.success ? 'success' : `failed: ${result.error || 'unknown error'}`,
      created_at: result.distributedAt,
    })
    if (error) console.error('[auto-distribute] failed to log distribution result', result.platform, error.message)
  }
}
