// @ts-nocheck
// Instagram Graph API helpers — token exchange and container-status
// polling. The actual publish flow (create a Reels container, then
// publish it) already lives in src/lib/social-distribution.ts's
// postToInstagram() and calls the Graph API directly against a known
// Instagram Business Account ID — it never depended on Meta's "Link
// Instagram to Page" UI feature, which is a separate, still-broken thing
// that only affects Business Suite's own account-picker screen, not
// direct Graph API calls made with a valid access token.

const GRAPH_API_VERSION = 'v21.0'

// Meta's Graph API error objects often carry their real diagnostic detail
// in error_user_msg/error_subcode/fbtrace_id, not the top-level `message` —
// confirmed directly: a real failed Reels publish logged nothing more
// useful than the single word "Fatal" before this, with no way to tell
// what actually went wrong without this extra detail.
export function describeGraphError(error: { message?: string; error_user_msg?: string; error_user_title?: string; code?: number; error_subcode?: number; type?: string; fbtrace_id?: string }): string {
  const parts = [error.error_user_title, error.error_user_msg, error.message].filter(Boolean)
  const main = parts.length ? parts.join(' — ') : 'Unknown Graph API error'
  const meta = [error.type, error.code != null ? `code ${error.code}` : null, error.error_subcode != null ? `subcode ${error.error_subcode}` : null, error.fbtrace_id ? `trace ${error.fbtrace_id}` : null].filter(Boolean).join(', ')
  return meta ? `${main} (${meta})` : main
}

// Exchanges either a short-lived (1hr) token for a long-lived (60-day) one,
// or a still-valid long-lived token for a fresh 60-day one — Meta uses the
// exact same endpoint/grant type for both; the only difference is which
// token you feed in and how soon before expiry you do it.
export async function exchangeForLongLivedToken(
  currentToken: string
): Promise<{ token: string; expiresInSeconds: number } | { error: string }> {
  const appId = process.env.VOZIT_META_APP_ID
  const appSecret = process.env.VOZIT_META_APP_SECRET
  if (!appId || !appSecret) return { error: 'VOZIT_META_APP_ID / VOZIT_META_APP_SECRET not configured' }

  try {
    const url = `https://graph.facebook.com/${GRAPH_API_VERSION}/oauth/access_token?grant_type=fb_exchange_token&client_id=${appId}&client_secret=${appSecret}&fb_exchange_token=${encodeURIComponent(currentToken)}`
    const res = await fetch(url)
    const data = await res.json()
    if (!res.ok || data.error) return { error: data.error?.message || `Token exchange failed (${res.status})` }
    if (!data.access_token) return { error: 'Meta response had no access_token' }
    return { token: data.access_token, expiresInSeconds: data.expires_in || 5184000 } // Meta's own default (60 days) if it omits expires_in
  } catch (e: any) {
    return { error: e.message }
  }
}

// Polls a media container's processing status. Instagram needs real time to
// transcode a Reel before it can be published — a fixed sleep either wastes
// time on short videos or isn't long enough for longer ones; this instead
// checks the container's own reported state.
//
// `deadline` (an absolute Date.now()-style ms timestamp), when given, bounds
// this by actual wall-clock time left rather than a fixed attempt count —
// a caller sharing a hard time budget across several steps (see
// autoDistributeToVozItChannels, which polls this from inside a 300s
// Vercel function alongside 5 other platforms) can pass "whatever's really
// left" instead of a guessed constant that's either too short on a slow
// run or wastes time on a fast one. Falls back to the old fixed-attempts
// behavior when no deadline is given.
export async function pollContainerStatus(
  containerId: string, accessToken: string,
  opts: { intervalMs?: number; maxAttempts?: number; deadline?: number } = {}
): Promise<{ ready: boolean; error?: string }> {
  const intervalMs = opts.intervalMs || 5000
  const maxAttempts = opts.maxAttempts || 24 // up to 2 minutes total, only used when no deadline is given
  const startedAt = Date.now()
  const deadline = opts.deadline ?? (startedAt + intervalMs * maxAttempts)

  let attempts = 0
  let lastVideoStatus: any = null
  // Always runs at least once (the check happens before the deadline is
  // ever tested), then keeps going only while there's still time left.
  while (true) {
    attempts++
    try {
      // video_status (not just status_code) added deliberately — it's the
      // only way to see whether the resumable upload actually delivered
      // every byte (uploading_phase.bytes_transferred vs. the real file
      // size) before processing even starts. Confirmed directly: multiple
      // real uploads sat in IN_PROGRESS for 4+ minutes with no ERROR ever
      // surfacing, which community reports elsewhere on this exact
      // endpoint tie to an incomplete upload the container just waits on
      // forever — status_code alone can't distinguish that from genuine,
      // still-in-progress transcoding.
      const res = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${containerId}?fields=status_code,video_status&access_token=${accessToken}`)
      const data = await res.json()
      if (data.error) return { ready: false, error: describeGraphError(data.error) }
      if (data.video_status) lastVideoStatus = data.video_status
      if (data.status_code === 'FINISHED') return { ready: true }
      if (data.status_code === 'ERROR') return { ready: false, error: `Instagram reported the container failed processing${lastVideoStatus ? ` (video_status: ${JSON.stringify(lastVideoStatus)})` : ''}` }
      // A real upload failure (e.g. the FILE_NOT_FOUND / bytes_transferred:0
      // case this was added to catch) shows up here immediately, often well
      // before — sometimes without ever — status_code itself flips to
      // ERROR. No reason to keep polling for minutes when the upload
      // phase already reported its own terminal failure.
      if (lastVideoStatus?.uploading_phase?.status === 'error') {
        return { ready: false, error: `Instagram upload failed (video_status: ${JSON.stringify(lastVideoStatus)})` }
      }
      // IN_PROGRESS / EXPIRED(not yet reached) / PUBLISHED — keep polling
    } catch (e: any) {
      return { ready: false, error: e.message }
    }
    if (Date.now() >= deadline) break
    await new Promise(resolve => setTimeout(resolve, intervalMs))
  }
  if (lastVideoStatus) {
    return { ready: false, error: `Container never reached FINISHED after ${attempts} check(s) over ~${Math.round((Date.now() - startedAt) / 1000)}s — last video_status: ${JSON.stringify(lastVideoStatus)}` }
  }
  return { ready: false, error: `Container never reached FINISHED after ${attempts} check(s) over ~${Math.round((Date.now() - startedAt) / 1000)}s` }
}
