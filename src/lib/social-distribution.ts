// @ts-nocheck
// Social Media Distribution & Monetization Engine
// Cross-posts VozIt reports to social platforms via their APIs
// Tracks views, engagement, and revenue attribution per platform

import crypto from 'crypto'
import { pollContainerStatus, describeGraphError } from './instagram-api'

export type SocialPlatform = 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'x' | 'telegram'

export interface SocialAccount {
  platform: SocialPlatform
  accountId: string
  // X-specific: its media-upload endpoint requires OAuth 1.0a signing
  // (see buildOAuth1Header below), not the single bearer-token model the
  // other platforms use — these are only populated/used for platform: 'x'.
  consumerKey?: string
  consumerSecret?: string
  accessTokenSecret?: string
  accessToken: string
  refreshToken?: string
  tokenExpiresAt?: string
  username?: string
  connected: boolean
}

export interface DistributionResult {
  platform: SocialPlatform
  success: boolean
  postId?: string
  postUrl?: string
  error?: string
  distributedAt: string
}

export interface SocialRevenue {
  platform: SocialPlatform
  reportId: string
  views: number
  engagement: number // likes + comments + shares
  estimatedRevenue: number
  currency: string
  periodStart: string
  periodEnd: string
}

// ── YOUTUBE ──────────────────────────────────────────────────────────
// Upload via YouTube Data API v3
export async function postToYouTube(params: {
  accessToken: string
  title: string
  description: string
  videoUrl: string // Mux download URL
  tags: string[]
  location?: { lat: number; lng: number }
}): Promise<DistributionResult> {
  try {
    // 1. Download video from Mux
    const videoRes = await fetch(params.videoUrl)
    if (!videoRes.ok) throw new Error('Failed to download video from Mux')
    const videoBlob = await videoRes.blob()

    // 2. Initialize resumable upload
    const initRes = await fetch(
      'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status,recordingDetails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${params.accessToken}`,
          'Content-Type': 'application/json',
          'X-Upload-Content-Type': 'video/mp4',
          'X-Upload-Content-Length': String(videoBlob.size),
        },
        body: JSON.stringify({
          snippet: {
            title: params.title,
            // The caller already builds a complete description (reporter
            // credit, full report link, hashtags) — this used to append
            // its own duplicate link using a reportUrl param the caller
            // never actually passed, posting the literal text "undefined"
            // into the live description.
            description: params.description,
            tags: ['VozIt', 'citizen journalism', 'eyewitness', ...params.tags],
            categoryId: '25', // News & Politics
          },
          status: {
            privacyStatus: 'public',
            selfDeclaredMadeForKids: false,
            license: 'creativeCommon',
          },
          ...(params.location ? {
            recordingDetails: {
              location: {
                latitude: params.location.lat,
                longitude: params.location.lng,
              },
            },
          } : {}),
        }),
      }
    )

    if (!initRes.ok) throw new Error(`YouTube init failed: ${initRes.status}`)
    const uploadUrl = initRes.headers.get('Location')
    if (!uploadUrl) throw new Error('No upload URL returned')

    // 3. Upload video bytes
    const uploadRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'video/mp4' },
      body: videoBlob,
    })

    const data = await uploadRes.json()
    return {
      platform: 'youtube',
      success: true,
      postId: data.id,
      postUrl: `https://youtube.com/watch?v=${data.id}`,
      distributedAt: new Date().toISOString(),
    }
  } catch (e: any) {
    return { platform: 'youtube', success: false, error: e.message, distributedAt: new Date().toISOString() }
  }
}

// ── TIKTOK ───────────────────────────────────────────────────────────
// Post via TikTok Content Posting API
export async function postToTikTok(params: {
  accessToken: string
  title: string
  videoUrl: string
  reportUrl: string
}): Promise<DistributionResult> {
  try {
    // TikTok captions aren't clickable text (the real click-through paths
    // are the account's one bio link, or a link sticker placed on the
    // video — neither controlled from here), but including the URL still
    // gives viewers something to copy, and it's one more place the real
    // destination is visible.
    const caption = `${params.title}\n\n${params.reportUrl}`

    // Unaudited apps are restricted to private (SELF_ONLY) posts regardless
    // of what privacy_level is requested — confirmed by a real rejection
    // ("review our integration guidelines") even though Sandbox's own
    // creator_info response listed PUBLIC_TO_EVERYONE as available. So
    // until TikTok's Content Posting audit is actually approved, always
    // post privately — set VOZIT_TIKTOK_AUDITED=true once that happens to
    // switch back to posting publicly.
    const isAudited = process.env.VOZIT_TIKTOK_AUDITED === 'true'
    let privacyLevel = 'SELF_ONLY'
    if (isAudited) {
      const creatorRes = await fetch('https://open.tiktokapis.com/v2/post/publish/creator_info/query/', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${params.accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
      })
      const creatorData = await creatorRes.json()
      if (creatorData.error?.code && creatorData.error.code !== 'ok') {
        throw new Error(`TikTok creator_info rejected [${creatorData.error.code}] (log_id ${creatorData.error.log_id}): ${creatorData.error.message}`)
      }
      const availableLevels: string[] = creatorData.data?.privacy_level_options || []
      privacyLevel = availableLevels.includes('PUBLIC_TO_EVERYONE')
        ? 'PUBLIC_TO_EVERYONE'
        : (availableLevels[0] || 'SELF_ONLY')
    }

    // The finished watermarked video lives on Supabase's storage domain,
    // not one VozIt has verified ownership of with TikTok, so "pull by
    // URL" isn't usable — uploading the bytes directly sidesteps domain
    // verification entirely (same approach as postToX below).
    const videoRes = await fetch(params.videoUrl)
    if (!videoRes.ok) throw new Error(`Could not download video: ${videoRes.status}`)
    const videoBuffer = Buffer.from(await videoRes.arrayBuffer())
    const videoSize = videoBuffer.length

    const initRes = await fetch('https://open.tiktokapis.com/v2/post/publish/video/init/', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({
        post_info: {
          title: caption.slice(0, 150),
          privacy_level: privacyLevel,
          disable_duet: false,
          disable_stitch: false,
          disable_comment: false,
          brand_content_toggle: false,
          brand_organic_toggle: false,
        },
        source_info: {
          source: 'FILE_UPLOAD',
          video_size: videoSize,
          chunk_size: videoSize,
          total_chunk_count: 1,
        },
      }),
    })
    const initData = await initRes.json()
    if (initData.error?.code && initData.error.code !== 'ok') {
      throw new Error(`TikTok init rejected [${initData.error.code}] (log_id ${initData.error.log_id}): ${initData.error.message}`)
    }

    const publishId = initData.data?.publish_id
    const uploadUrl = initData.data?.upload_url
    if (!uploadUrl) throw new Error('TikTok did not return an upload URL')

    const uploadRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Range': `bytes 0-${videoSize - 1}/${videoSize}`,
      },
      body: videoBuffer,
    })
    if (!uploadRes.ok) throw new Error(`TikTok upload failed: ${uploadRes.status}`)

    return {
      platform: 'tiktok',
      success: true,
      postId: publishId,
      distributedAt: new Date().toISOString(),
    }
  } catch (e: any) {
    return { platform: 'tiktok', success: false, error: e.message, distributedAt: new Date().toISOString() }
  }
}

// ── INSTAGRAM ────────────────────────────────────────────────────────
// Post via Instagram Graph API (Reels for video)
export async function postToInstagram(params: {
  accessToken: string
  igUserId: string
  caption: string
  videoUrl: string
  reportUrl: string
  location?: { lat: number; lng: number }
  pollDeadline?: number // absolute Date.now()-style ms timestamp for how long we can wait on container processing — see the call site in auto-distribute.ts
}): Promise<DistributionResult> {
  // Real, repeated production failures (OIL Error[FILE_NOT_FOUND]/
  // [FILE_DELETED], bytes_transferred: 0) matched a pattern two other
  // independent developers hit on this exact Meta endpoint: an
  // intermittent failure on Meta's side where a freshly-created
  // container's upload session never actually gets provisioned. Neither
  // project found a way to prevent it outright — their fix, and the one
  // applied here, is to detect it fast and retry with a brand-new
  // container rather than treat the first container as salvageable.
  // Viable specifically because the poller now short-circuits this exact
  // failure in seconds instead of waiting out the full deadline (see
  // pollContainerStatus's uploading_phase.status === 'error' check), so
  // a few retries still comfortably fit inside one distribution attempt.
  const MAX_ATTEMPTS = 3
  let lastError = 'Instagram post failed for an unknown reason'

  // Downloaded once and reused across attempts — the bytes don't change
  // between retries, only the container does.
  const videoRes = await fetch(params.videoUrl)
  if (!videoRes.ok) return { platform: 'instagram', success: false, error: `Could not download video: ${videoRes.status}`, distributedAt: new Date().toISOString() }
  const videoBuffer = Buffer.from(await videoRes.arrayBuffer())
  const videoSize = videoBuffer.length

  let attemptsMade = 0
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    attemptsMade = attempt
    const attemptStartedAt = Date.now()
    try {
      const result = await attemptInstagramPost({ ...params, videoBuffer, videoSize })
      return result
    } catch (e: any) {
      lastError = e.message
      const attemptElapsedMs = Date.now() - attemptStartedAt
      // Confirmed directly as a real bug, not just a bad guess: judging
      // "did this attempt fail fast" against a flat 30s threshold was
      // wrong, because that threshold was being measured across the
      // WHOLE attempt — including the time spent transmitting the full
      // (tens-of-MB) video body to rupload.facebook.com, which alone can
      // take well past 30s regardless of whether Meta's side ultimately
      // accepts it. A real test confirmed this: the stored error recorded
      // "[after 1 attempt(s)]" every time, meaning the retry branch never
      // actually ran. What actually matters isn't how long THIS attempt
      // took, it's whether there's realistically enough of the shared
      // deadline left for another full attempt (container create +
      // re-upload the same bytes + an immediate poll check) — so this now
      // checks real remaining time instead of a flawed per-attempt guess.
      const MIN_TIME_FOR_ANOTHER_ATTEMPT_MS = 45_000
      const timeRemainingMs = params.pollDeadline ? params.pollDeadline - Date.now() : Infinity
      const worthRetrying = timeRemainingMs > MIN_TIME_FOR_ANOTHER_ATTEMPT_MS
      if (attempt < MAX_ATTEMPTS && worthRetrying) {
        console.log(`[instagram] attempt ${attempt} failed after ${Math.round(attemptElapsedMs / 1000)}s (${Math.round(timeRemainingMs / 1000)}s left in budget) — retrying with a new container: ${e.message}`)
        continue
      }
      break
    }
  }
  // attemptsMade recorded directly in the stored error (not just a console
  // log) deliberately — confirmed directly that relying on logs alone to
  // verify "did it actually retry" was ambiguous (only one attempt's log
  // line was visible even when the total request timing didn't rule out
  // more having run). This makes it provable from the database alone.
  return { platform: 'instagram', success: false, error: `${lastError} [after ${attemptsMade} attempt(s)]`, distributedAt: new Date().toISOString() }
}

async function attemptInstagramPost(params: {
  accessToken: string
  igUserId: string
  caption: string
  videoUrl: string
  reportUrl: string
  location?: { lat: number; lng: number }
  pollDeadline?: number
  videoBuffer: Buffer
  videoSize: number
}): Promise<DistributionResult> {
  try {
    // 1. Create a resumable-upload container (Reels). Previously used
    // video_url, asking Meta's own servers to fetch the file from
    // Supabase's storage domain — confirmed as the likely cause of a real,
    // repeated failure: every test post reached container status FINISHED
    // but then failed at the final publish step with error_subcode
    // 2207085 ("Fatal"/"Generic Internal Error"), exactly the documented
    // signature of Meta's video_url fetch failing against an unverified
    // source domain in other integrations hitting this same code. TikTok
    // and X both already sidestep this by uploading raw bytes directly
    // instead of asking the platform to pull the URL themselves — this
    // brings Instagram in line with that same pattern.
    const { videoBuffer, videoSize } = params

    // Instagram captions aren't clickable text either (same story as
    // TikTok — the real paths are the bio link or a link sticker on the
    // video), but the caption previously had no URL at all, not even as
    // a reference. Fixed.
    //
    // Sent as URL query-string parameters, NOT a JSON body — confirmed
    // against Meta's own official reference docs, which show this exact
    // call (media_type=REELS&upload_type=resumable&...) as query params,
    // not a request body. A JSON body still gets a 200 back with a
    // seemingly valid {id, uri} pair, but the resumable flag apparently
    // never reaches whatever backend step actually provisions the rupload
    // storage location — every real upload to that uri then failed with
    // Meta's own "OIL Error[FILE_NOT_FOUND]: File not found" and
    // bytes_transferred: 0, exactly what you'd expect from a container
    // whose upload session was never properly set up in the first place.
    const containerParams = new URLSearchParams({
      media_type: 'REELS',
      upload_type: 'resumable',
      caption: `${params.caption}\n\n📹 Full report: ${params.reportUrl}\nReported via @vozit_app #citizenjournalism #IWasThere`,
      access_token: params.accessToken,
      share_to_feed: 'true',
    })
    const containerRes = await fetch(
      `https://graph.facebook.com/v21.0/${params.igUserId}/media?${containerParams.toString()}`,
      { method: 'POST' }
    )
    const container = await containerRes.json()
    if (container.error) throw new Error(describeGraphError(container.error))
    if (!container.uri) throw new Error(`Instagram resumable container returned no upload uri: ${JSON.stringify(container)}`)

    // 2. Upload the actual bytes to the session Meta just handed back —
    // this is the step that replaces video_url entirely.
    const uploadRes = await fetch(container.uri, {
      method: 'POST',
      headers: {
        'Authorization': `OAuth ${params.accessToken}`,
        'offset': '0',
        'file_size': String(videoSize),
      },
      body: videoBuffer,
    })
    // Deliberately NOT throwing on a non-OK response here. Confirmed via
    // other real integrations hitting this exact upload endpoint: a 400
    // "ProcessingFailedError"/"Request processing failed" from rupload is
    // frequently spurious — the bytes land fine and the container still
    // reaches FINISHED despite it. Treating this response as authoritative
    // was itself the bug; the container's own status (polled next) is the
    // real signal, same way a flaky-looking response from any upload host
    // should be verified against the thing it claims happened rather than
    // trusted at face value.
    await uploadRes.json().catch(() => ({}))

    // 3. Wait for processing to actually finish before publishing — a
    // fixed sleep either wastes time on a short clip or isn't long enough
    // for a longer one; this polls the container's own reported status.
    // A fixed 120s attempt budget wasn't enough on a real run (confirmed:
    // status was still IN_PROGRESS, not stuck/errored, when that window
    // gave up) — but just raising it to a bigger fixed number risks
    // blowing past the caller's own maxDuration ceiling, since Instagram
    // runs inside the same route as watermarking and 5 other platforms
    // (see autoDistributeToVozItChannels, which now runs this last for
    // exactly this reason). pollDeadline, when the caller provides one,
    // bounds this by whatever time is actually still left in that shared
    // budget instead of a guessed constant — generous on a fast run,
    // safely short on a slow one.
    console.log(`[instagram] container ${container.id} created, polling for FINISHED`)
    const status = await pollContainerStatus(container.id, params.accessToken, { deadline: params.pollDeadline })
    if (!status.ready) throw new Error(`${status.error || 'Instagram container never finished processing'} (container ${container.id})`)

    const publishRes = await fetch(
      `https://graph.facebook.com/v21.0/${params.igUserId}/media_publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          creation_id: container.id,
          access_token: params.accessToken,
        }),
      }
    )
    const published = await publishRes.json()
    // The response was never actually checked for success before — a failed
    // media_publish call (Meta still returns 200 with an {error:...} body,
    // not an HTTP error status) was silently reported as a successful post
    // with postUrl "https://instagram.com/reel/undefined", since published.id
    // didn't exist. Confirmed directly: a real test showed "success" in our
    // own log with that exact broken URL, and nothing actually appeared on
    // Instagram.
    if (published.error) throw new Error(describeGraphError(published.error))
    if (!published.id) throw new Error(`Instagram media_publish returned no post id: ${JSON.stringify(published)}`)

    return {
      platform: 'instagram',
      success: true,
      postId: published.id,
      postUrl: `https://instagram.com/reel/${published.id}`,
      distributedAt: new Date().toISOString(),
    }
  } catch (e: any) {
    // Deliberately re-thrown, not swallowed into a {success:false} result
    // here — the caller (postToInstagram's retry loop) needs the real
    // thrown error to decide whether this attempt failed fast enough to
    // be worth retrying with a fresh container.
    throw e
  }
}

// ── FACEBOOK ─────────────────────────────────────────────────────────
// Post via Facebook Graph API (Page or Profile video)
export async function postToFacebook(params: {
  accessToken: string
  pageId: string
  title: string
  description: string
  videoUrl: string
}): Promise<DistributionResult> {
  try {
    // The caller already builds a complete description (reporter credit,
    // full report link, hashtags) — this used to append its own duplicate
    // "Full report" line and signature on top of that, and referenced a
    // reportUrl param the caller never actually passed, posting the
    // literal text "undefined" into the live caption.
    const res = await fetch(
      `https://graph-video.facebook.com/v19.0/${params.pageId}/videos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          file_url: params.videoUrl,
          title: params.title,
          description: params.description,
          access_token: params.accessToken,
        }),
      }
    )
    const data = await res.json()
    if (data.error) throw new Error(data.error.message)

    return {
      platform: 'facebook',
      success: true,
      postId: data.id,
      postUrl: `https://facebook.com/${data.id}`,
      distributedAt: new Date().toISOString(),
    }
  } catch (e: any) {
    return { platform: 'facebook', success: false, error: e.message, distributedAt: new Date().toISOString() }
  }
}

// ── X (TWITTER) — OAuth 1.0a request signing ──────────────────────────
// X's media-upload endpoint (still on the old v1.1 API) requires OAuth
// 1.0a request signing — a plain bearer token, which works fine for
// creating the tweet itself (v2 API), is rejected there. This builds the
// `Authorization: OAuth ...` header curl/Postman would generate, using
// only Node's built-in crypto (no OAuth library dependency).
function oauthPercentEncode(str: string): string {
  // OAuth 1.0a requires RFC 3986 percent-encoding, which reserves a few
  // characters (!*'()) that encodeURIComponent leaves untouched — those
  // need encoding by hand on top of it.
  return encodeURIComponent(str).replace(/[!*'()]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
}

function buildOAuth1Header(
  method: string,
  url: string,
  extraParams: Record<string, string>,
  creds: { consumerKey: string; consumerSecret: string; accessToken: string; accessTokenSecret: string },
): string {
  const oauthParams: Record<string, string> = {
    oauth_consumer_key: creds.consumerKey,
    oauth_nonce: crypto.randomBytes(16).toString('hex'),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_token: creds.accessToken,
    oauth_version: '1.0',
  }
  // Only form-urlencoded / query-string params are part of an OAuth 1.0a
  // signature — a JSON or multipart body never is. Callers below only
  // pass extraParams that actually belong in the signature for that
  // specific request (query-string params for multipart APPEND calls,
  // form-body params for the INIT/FINALIZE/STATUS calls, nothing extra
  // for the JSON tweet-creation call).
  const allParams = { ...oauthParams, ...extraParams }
  const baseString = [
    method.toUpperCase(),
    oauthPercentEncode(url),
    oauthPercentEncode(
      Object.keys(allParams).sort().map((k) => `${oauthPercentEncode(k)}=${oauthPercentEncode(allParams[k])}`).join('&')
    ),
  ].join('&')
  const signingKey = `${oauthPercentEncode(creds.consumerSecret)}&${oauthPercentEncode(creds.accessTokenSecret)}`
  const signature = crypto.createHmac('sha1', signingKey).update(baseString).digest('base64')

  const headerParams = { ...oauthParams, oauth_signature: signature }
  return 'OAuth ' + Object.keys(headerParams).sort()
    .map((k) => `${oauthPercentEncode(k)}="${oauthPercentEncode(headerParams[k])}"`).join(', ')
}

// ── X (TWITTER) ──────────────────────────────────────────────────────
// Post via X API: chunked media upload (v1.1) + tweet creation (v2)
// Parses a response as JSON, but reads the body as text first so a
// non-JSON or empty error body (auth failure, rate limit, gateway error)
// surfaces as a readable message instead of a generic "Unexpected end of
// JSON input" that hides what X actually said.
async function parseXResponse(res: Response, label: string): Promise<any> {
  const raw = await res.text()
  let parsed: any = null
  try {
    parsed = raw ? JSON.parse(raw) : null
  } catch {
    throw new Error(`X ${label} returned non-JSON response (status ${res.status}): ${raw.slice(0, 300)}`)
  }
  if (!res.ok) {
    throw new Error(`X ${label} failed (status ${res.status}): ${parsed?.errors?.[0]?.message || parsed?.detail || raw.slice(0, 300) || 'empty response'}`)
  }
  return parsed
}

export async function postToX(params: {
  consumerKey: string
  consumerSecret: string
  accessToken: string
  accessTokenSecret: string
  text: string
  videoUrl: string
  reportUrl: string
}): Promise<DistributionResult> {
  try {
    const creds = {
      consumerKey: params.consumerKey,
      consumerSecret: params.consumerSecret,
      accessToken: params.accessToken,
      accessTokenSecret: params.accessTokenSecret,
    }

    // X now bills per post ($0.20/post for anything containing a URL, vs
    // $0.015 without one, as of the 2026 pay-per-use pricing change) — this
    // tags the link so the actual traffic/value X sends back to the site
    // is measurable in analytics, rather than deciding whether X is worth
    // the per-post cost from a guess.
    const separator = params.reportUrl.includes('?') ? '&' : '?'
    const trackedReportUrl = `${params.reportUrl}${separator}utm_source=x&utm_medium=social&utm_campaign=auto_distribution`

    // 1. Download the video so it can actually be uploaded to X in
    // chunks. The previous version of this function only ever called
    // INIT and used whatever media id that returned straight in the
    // tweet — it never sent the video's bytes (APPEND) or confirmed the
    // upload was complete (FINALIZE), so no video was ever genuinely
    // attached to a tweet by this code.
    const videoRes = await fetch(params.videoUrl)
    if (!videoRes.ok) throw new Error(`Failed to download video for X upload: ${videoRes.status}`)
    const videoBuffer = Buffer.from(await videoRes.arrayBuffer())
    const totalBytes = videoBuffer.length
    const uploadUrl = 'https://upload.twitter.com/1.1/media/upload.json'

    // 2. INIT — form-urlencoded body, so these params ARE part of the signature.
    const initParams = { command: 'INIT', media_type: 'video/mp4', media_category: 'tweet_video', total_bytes: String(totalBytes) }
    const initRes = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        'Authorization': buildOAuth1Header('POST', uploadUrl, initParams, creds),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(initParams),
    })
    const init = await parseXResponse(initRes, 'media INIT')
    if (!init.media_id_string) throw new Error(`X media INIT returned no media_id_string: ${JSON.stringify(init)}`)
    const mediaId = init.media_id_string

    // 3. APPEND — the binary chunk goes in a multipart body, which (like
    // any non-form body) is never part of an OAuth 1.0a signature; command/
    // media_id/segment_index go on the query string instead, both so X can
    // read them and so they're still covered by the signature. 4MB is X's
    // documented max per chunk.
    const CHUNK_SIZE = 4 * 1024 * 1024
    let segmentIndex = 0
    for (let offset = 0; offset < totalBytes; offset += CHUNK_SIZE) {
      const chunk = videoBuffer.subarray(offset, Math.min(offset + CHUNK_SIZE, totalBytes))
      const appendParams = { command: 'APPEND', media_id: mediaId, segment_index: String(segmentIndex) }
      const appendUrl = `${uploadUrl}?${new URLSearchParams(appendParams).toString()}`
      const form = new FormData()
      form.append('media', new Blob([chunk]))
      const appendRes = await fetch(appendUrl, {
        method: 'POST',
        headers: { 'Authorization': buildOAuth1Header('POST', uploadUrl, appendParams, creds) },
        body: form,
      })
      if (!appendRes.ok) throw new Error(`X media APPEND (segment ${segmentIndex}) failed: ${appendRes.status}`)
      segmentIndex++
    }

    // 4. FINALIZE
    const finalizeParams = { command: 'FINALIZE', media_id: mediaId }
    const finalizeRes = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        'Authorization': buildOAuth1Header('POST', uploadUrl, finalizeParams, creds),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(finalizeParams),
    })
    const finalize = await parseXResponse(finalizeRes, 'media FINALIZE')

    // 5. Poll STATUS until X finishes processing the video server-side —
    // expected for anything beyond a trivially short clip, not an error case.
    let processingInfo = finalize.processing_info
    while (processingInfo && (processingInfo.state === 'pending' || processingInfo.state === 'in_progress')) {
      await new Promise((resolve) => setTimeout(resolve, (processingInfo.check_after_secs || 3) * 1000))
      const statusParams = { command: 'STATUS', media_id: mediaId }
      const statusUrl = `${uploadUrl}?${new URLSearchParams(statusParams).toString()}`
      const statusRes = await fetch(statusUrl, {
        method: 'GET',
        headers: { 'Authorization': buildOAuth1Header('GET', uploadUrl, statusParams, creds) },
      })
      const status = await parseXResponse(statusRes, 'media STATUS')
      processingInfo = status.processing_info
      if (processingInfo?.state === 'failed') {
        throw new Error(`X video processing failed: ${processingInfo.error?.message || 'unknown error'}`)
      }
      if (!processingInfo || processingInfo.state === 'succeeded') break
    }

    // 6. Create the tweet (v2 API). A JSON body is never part of an OAuth
    // 1.0a signature, so no extra params go into the signature here.
    const tweetUrl = 'https://api.twitter.com/2/tweets'
    const tweetRes = await fetch(tweetUrl, {
      method: 'POST',
      headers: {
        'Authorization': buildOAuth1Header('POST', tweetUrl, {}, creds),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text: `${params.text}\n\n📹 via @VozItApp ${trackedReportUrl}`,
        media: { media_ids: [mediaId] },
      }),
    })
    const tweet = await parseXResponse(tweetRes, 'tweet creation')
    if (!tweet.data?.id) throw new Error(`X tweet creation returned no tweet id: ${JSON.stringify(tweet)}`)

    return {
      platform: 'x',
      success: true,
      postId: tweet.data.id,
      postUrl: `https://x.com/i/status/${tweet.data.id}`,
      distributedAt: new Date().toISOString(),
    }
  } catch (e: any) {
    return { platform: 'x', success: false, error: e.message, distributedAt: new Date().toISOString() }
  }
}

// ── TELEGRAM ─────────────────────────────────────────────────────────
// Post via a bot the channel has made an admin. Telegram's sendVideo
// accepts a plain URL and would fetch it server-side, but that relies on
// Telegram being able to reach Supabase's storage domain and has its own
// looser size/reliability behavior for URL-sourced media — downloading
// and uploading the bytes directly (same approach as TikTok/X above) is
// more predictable and keeps all four "real upload" platforms consistent.
export async function postToTelegram(params: {
  botToken: string
  channelUsername: string // e.g. '@VozItNews'
  caption: string
  videoUrl: string
}): Promise<DistributionResult> {
  try {
    const videoRes = await fetch(params.videoUrl)
    if (!videoRes.ok) throw new Error(`Could not download video: ${videoRes.status}`)
    const videoBuffer = Buffer.from(await videoRes.arrayBuffer())

    const form = new FormData()
    form.append('chat_id', params.channelUsername)
    // Telegram's caption limit for media messages is 1024 characters.
    form.append('caption', params.caption.slice(0, 1024))
    form.append('supports_streaming', 'true')
    form.append('video', new Blob([videoBuffer], { type: 'video/mp4' }), 'video.mp4')

    const res = await fetch(`https://api.telegram.org/bot${params.botToken}/sendVideo`, {
      method: 'POST',
      body: form,
    })
    const data = await res.json()
    if (!data.ok) throw new Error(`Telegram sendVideo failed: ${data.description || JSON.stringify(data)}`)

    const messageId = data.result?.message_id
    const channelName = params.channelUsername.replace(/^@/, '')
    return {
      platform: 'telegram',
      success: true,
      postId: messageId ? String(messageId) : undefined,
      postUrl: messageId ? `https://t.me/${channelName}/${messageId}` : undefined,
      distributedAt: new Date().toISOString(),
    }
  } catch (e: any) {
    return { platform: 'telegram', success: false, error: e.message, distributedAt: new Date().toISOString() }
  }
}

// ── DISTRIBUTE TO ALL CONNECTED PLATFORMS ────────────────────────────
export async function distributeToAll(params: {
  reportId: string
  title: string
  description: string
  videoUrl: string // Mux high-quality download URL
  reportUrl: string
  tags: string[]
  location?: { lat: number; lng: number }
  accounts: SocialAccount[]
}): Promise<DistributionResult[]> {
  const results: DistributionResult[] = []

  for (const account of params.accounts) {
    if (!account.connected || !account.accessToken) continue

    let result: DistributionResult

    switch (account.platform) {
      case 'youtube':
        result = await postToYouTube({
          accessToken: account.accessToken,
          title: params.title,
          description: params.description,
          videoUrl: params.videoUrl,
          tags: params.tags,
          location: params.location,
        })
        break
      case 'tiktok':
        result = await postToTikTok({
          accessToken: account.accessToken,
          title: params.title,
          videoUrl: params.videoUrl,
          reportUrl: params.reportUrl,
        })
        break
      case 'instagram':
        result = await postToInstagram({
          accessToken: account.accessToken,
          igUserId: account.accountId,
          caption: params.title,
          videoUrl: params.videoUrl,
          reportUrl: params.reportUrl,
          location: params.location,
        })
        break
      case 'facebook':
        result = await postToFacebook({
          accessToken: account.accessToken,
          pageId: account.accountId,
          title: params.title,
          description: params.description,
          videoUrl: params.videoUrl,
        })
        break
      case 'x':
        result = await postToX({
          consumerKey: account.consumerKey || '',
          consumerSecret: account.consumerSecret || '',
          accessToken: account.accessToken,
          accessTokenSecret: account.accessTokenSecret || '',
          text: params.title,
          videoUrl: params.videoUrl,
          reportUrl: params.reportUrl,
        })
        break
      default:
        continue
    }

    results.push(result)
  }

  return results
}
