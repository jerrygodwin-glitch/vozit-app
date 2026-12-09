// @ts-nocheck
// ONE-OFF DIAGNOSTIC — not part of the real distribution pipeline.
//
// Tests whether Instagram's container-creation + resumable-upload flow
// still fails with the "OIL Error[FILE_NOT_FOUND/FILE_DELETED]" signature
// when given a generic, well-known public sample video instead of one of
// VozIt's own report videos — isolating whether the deterministic failure
// is specific to our files/pipeline or purely account/app-side on Meta's
// end. Deliberately stops BEFORE media_publish so nothing posts live to
// @vozitnews. Safe to delete once the diagnosis is settled.
import { NextRequest, NextResponse } from 'next/server'
import { describeGraphError, pollContainerStatus } from '@/lib/instagram-api'

const SAMPLE_VIDEO_URL = 'https://www.w3schools.com/html/mov_bbb.mp4'

// Dedicated one-off token for this throwaway diagnostic route only — kept
// separate from VOZIT_INTERNAL_SECRET so this file never needs that real
// production secret touched/printed anywhere during debugging.
const DEBUG_TOKEN = 'vz-diag-8f2a61c9-sample-test'

export async function GET(req: NextRequest) {
  if (req.nextUrl.searchParams.get('token') !== DEBUG_TOKEN) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const accessToken = process.env.VOZIT_INSTAGRAM_TOKEN
  const igUserId = process.env.VOZIT_INSTAGRAM_USER_ID
  if (!accessToken || !igUserId) {
    return NextResponse.json({ error: 'Missing Instagram credentials' }, { status: 500 })
  }

  try {
    const videoRes = await fetch(SAMPLE_VIDEO_URL)
    if (!videoRes.ok) return NextResponse.json({ error: `Could not download sample video: ${videoRes.status}` }, { status: 500 })
    const videoBuffer = Buffer.from(await videoRes.arrayBuffer())
    const videoSize = videoBuffer.length

    const containerParams = new URLSearchParams({
      media_type: 'REELS',
      upload_type: 'resumable',
      caption: 'VozIt diagnostic test — not a real post',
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
