// TEMPORARY diagnostic route — stops before media_publish, posts nothing
// live. Deleted once the current Instagram size-ceiling investigation is
// done. Guarded by its own token, not VOZIT_INTERNAL_SECRET.
// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'

const DEBUG_TOKEN = 'vz-diag-8f2a61c9-sample-test'

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  if (searchParams.get('token') !== DEBUG_TOKEN) {
    return NextResponse.json({ error: 'nope' }, { status: 403 })
  }
  const accessToken = process.env.VOZIT_INSTAGRAM_TOKEN
  const igUserId = process.env.VOZIT_INSTAGRAM_USER_ID
  if (!accessToken || !igUserId) return NextResponse.json({ error: 'not configured' }, { status: 500 })

  if (searchParams.get('check') === 'token') {
    const debugRes = await fetch(
      `https://graph.facebook.com/debug_token?input_token=${accessToken}&access_token=${accessToken}`
    )
    const debugJson = await debugRes.json()
    const igRes = await fetch(
      `https://graph.facebook.com/v21.0/${igUserId}?fields=id,username,media_count&access_token=${accessToken}`
    )
    const igJson = await igRes.json()
    return NextResponse.json({ debugJson, igJson })
  }

  const videoUrl = searchParams.get('videoUrl')
  if (!videoUrl) return NextResponse.json({ error: 'videoUrl required' }, { status: 400 })

  try {
    console.log('[diag] downloading', videoUrl)
    const videoRes = await fetch(videoUrl)
    if (!videoRes.ok) return NextResponse.json({ error: `download failed: ${videoRes.status}` }, { status: 500 })
    const videoBuffer = Buffer.from(await videoRes.arrayBuffer())
    const videoSize = videoBuffer.length
    console.log('[diag] downloaded', videoSize, 'bytes')

    const containerParams = new URLSearchParams({
      media_type: 'REELS',
      upload_type: 'resumable',
      caption: `VozIt diag test ${Date.now()}`,
      access_token: accessToken,
    })
    console.log('[diag] creating container')
    const containerRes = await fetch(
      `https://graph.facebook.com/v21.0/${igUserId}/media?${containerParams.toString()}`,
      { method: 'POST' }
    )
    const container = await containerRes.json()
    console.log('[diag] container response', JSON.stringify(container))
    if (container.error) return NextResponse.json({ stage: 'container', videoSize, container }, { status: 500 })
    if (!container.uri) return NextResponse.json({ stage: 'container-no-uri', videoSize, container }, { status: 500 })

    console.log('[diag] uploading bytes to', container.uri)
    const uploadStartedAt = Date.now()
    const uploadRes = await fetch(container.uri, {
      method: 'POST',
      headers: {
        'Authorization': `OAuth ${accessToken}`,
        'offset': '0',
        'file_size': String(videoSize),
      },
      body: videoBuffer,
    })
    const uploadElapsedMs = Date.now() - uploadStartedAt
    const uploadJson = await uploadRes.json().catch(() => ({}))
    console.log('[diag] upload done', uploadRes.status, 'in', uploadElapsedMs, 'ms', JSON.stringify(uploadJson))

    const deadline = Date.now() + 180_000
    let status: any = null
    let polls = 0
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 3000))
      const statusRes = await fetch(
        `https://graph.facebook.com/v21.0/${container.id}?fields=status_code,status&access_token=${accessToken}`
      )
      status = await statusRes.json()
      polls++
      console.log('[diag] poll', polls, JSON.stringify(status))
      if (status.status_code === 'FINISHED' || status.status_code === 'ERROR') break
    }

    console.log('[diag] done, returning result')
    return NextResponse.json({ videoSize, containerId: container.id, uploadStatus: uploadRes.status, uploadElapsedMs, uploadJson, finalStatus: status, polls })
  } catch (e: any) {
    console.log('[diag] threw', e.message)
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}

export const dynamic = 'force-dynamic'
export const maxDuration = 290
