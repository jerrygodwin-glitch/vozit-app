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
  const videoUrl = searchParams.get('videoUrl')
  if (!videoUrl) return NextResponse.json({ error: 'videoUrl required' }, { status: 400 })

  const accessToken = process.env.VOZIT_INSTAGRAM_TOKEN
  const igUserId = process.env.VOZIT_INSTAGRAM_USER_ID
  if (!accessToken || !igUserId) return NextResponse.json({ error: 'not configured' }, { status: 500 })

  try {
    const videoRes = await fetch(videoUrl)
    if (!videoRes.ok) return NextResponse.json({ error: `download failed: ${videoRes.status}` }, { status: 500 })
    const videoBuffer = Buffer.from(await videoRes.arrayBuffer())
    const videoSize = videoBuffer.length

    const containerParams = new URLSearchParams({
      media_type: 'REELS',
      upload_type: 'resumable',
      caption: `VozIt diag test ${Date.now()}`,
      access_token: accessToken,
    })
    const containerRes = await fetch(
      `https://graph.facebook.com/v21.0/${igUserId}/media?${containerParams.toString()}`,
      { method: 'POST' }
    )
    const container = await containerRes.json()
    if (container.error) return NextResponse.json({ stage: 'container', videoSize, container }, { status: 500 })
    if (!container.uri) return NextResponse.json({ stage: 'container-no-uri', videoSize, container }, { status: 500 })

    const uploadRes = await fetch(container.uri, {
      method: 'POST',
      headers: {
        'Authorization': `OAuth ${accessToken}`,
        'offset': '0',
        'file_size': String(videoSize),
      },
      body: videoBuffer,
    })
    const uploadJson = await uploadRes.json().catch(() => ({}))

    const deadline = Date.now() + 240_000
    let status: any = null
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 3000))
      const statusRes = await fetch(
        `https://graph.facebook.com/v21.0/${container.id}?fields=status_code,status&access_token=${accessToken}`
      )
      status = await statusRes.json()
      if (status.status_code === 'FINISHED' || status.status_code === 'ERROR') break
    }

    return NextResponse.json({ videoSize, containerId: container.id, uploadStatus: uploadRes.status, uploadJson, finalStatus: status })
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}

export const dynamic = 'force-dynamic'
export const maxDuration = 290
