// @ts-nocheck
// ONE-OFF DIAGNOSTIC — not part of the real distribution pipeline.
//
// Tests Instagram's container-creation + resumable-upload flow against an
// arbitrary video URL (passed as ?videoUrl=), to narrow down the real safe
// file-size ceiling for Instagram's Content Publishing API — confirmed
// directly that a 35MB real report video fails with Meta's "OIL" storage
// error every time, while an 8s/3MB clip of the identical encoding
// succeeds. Deliberately stops BEFORE media_publish so nothing posts live
// to @vozitnews. Safe to delete once the diagnosis is settled.
import { NextRequest, NextResponse } from 'next/server'
import { describeGraphError, pollContainerStatus } from '@/lib/instagram-api'

const DEFAULT_SAMPLE_VIDEO_URL = 'https://www.w3schools.com/html/mov_bbb.mp4'
const DEBUG_TOKEN = 'vz-diag-8f2a61c9-sample-test'

export async function GET(req: NextRequest) {
  if (req.nextUrl.searchParams.get('token') !== DEBUG_TOKEN) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const videoUrl = req.nextUrl.searchParams.get('videoUrl') || DEFAULT_SAMPLE_VIDEO_URL

  const accessToken = process.env.VOZIT_INSTAGRAM_TOKEN
  const igUserId = process.env.VOZIT_INSTAGRAM_USER_ID
  if (!accessToken || !igUserId) {
    return NextResponse.json({ error: 'Missing Instagram credentials' }, { status: 500 })
  }

  try {
    const videoRes = await fetch(videoUrl)
    if (!videoRes.ok) return NextResponse.json({ error: `Could not download video: ${videoRes.status}` }, { status: 500 })
    const videoBuffer = Buffer.from(await videoRes.arrayBuffer())
    const videoSize = videoBuffer.length

    const containerParams = new URLSearchParams({
      media_type: 'REELS',
      upload_type: 'resumable',
      caption: `VozIt diagnostic test — not a real post (${Date.now()})`,
      access_token: accessToken,
    })
    const containerRes = await fetch(
      `https://graph.facebook.com/v21.0/${igUserId}/media?${containerParams.toString()}`,
      { method: 'POST' }
    )
    const container = await containerRes.json()
    if (container.error) return NextResponse.json({ step: 'container_create', error: describeGraphError(container.error) }, { status: 500 })
    if (!container.uri) return NextResponse.json({ step: 'container_create', error: 'No upload uri returned', raw: container }, { status: 500 })

    const uploadRes = await fetch(container.uri, {
      method: 'POST',
      headers: {
        'Authorization': `OAuth ${accessToken}`,
        'offset': '0',
        'file_size': String(videoSize),
      },
      body: videoBuffer,
    })
    const uploadBody = await uploadRes.json().catch(() => ({}))

    const status = await pollContainerStatus(container.id, accessToken, { deadline: Date.now() + 120_000 })

    return NextResponse.json({
      videoUrl,
      containerId: container.id,
      videoSizeBytes: videoSize,
      uploadHttpStatus: uploadRes.status,
      uploadResponseBody: uploadBody,
      pollResult: status,
      note: 'Stopped before media_publish on purpose — nothing was posted live.',
    })
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}

export const dynamic = 'force-dynamic'
export const maxDuration = 150
