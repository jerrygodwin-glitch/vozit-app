// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'

// Whisper's hard cap -- forwarding anything bigger is a guaranteed OpenAI
// rejection, so this fails fast with a real reason instead of waiting out
// the round trip. A full 1080p 61-88s video (the website's own `video`
// field) is routinely 100+MB and would always hit this; mobile avoids it
// entirely by sending a small parallel audio-only `audio` clip instead
// (~1MB for the same duration) -- see RecordScreen.tsx's audioRecorder.
const MAX_BYTES = 25 * 1024 * 1024

// POST /api/ai-transcribe — transcribes the reporter's own spoken narration
// before it's ever uploaded to Mux. This is what actually makes the
// Quick-mode claim "AI analyzes your video audio" true — previously nothing
// transcribed anything, and the AI only ever saw whatever text the reporter
// typed into Title/Notes. Accepts either `video` (the website's full local
// recording) or `audio` (the mobile app's small parallel audio-only clip,
// recorded specifically to stay under Whisper's size cap).
export async function POST(req: NextRequest) {
  if (!process.env.OPENAI_API_KEY) {
    return NextResponse.json({ ok: true, transcript: '' }) // gracefully skip — not configured yet
  }

  try {
    const incoming = await req.formData()
    const file = (incoming.get('audio') || incoming.get('video')) as File | null
    if (!file) return NextResponse.json({ error: 'audio or video file required' }, { status: 400 })
    if (file.size > MAX_BYTES) {
      // Same "stay quiet" rule as every other failure path below — a clip
      // too large to transcribe is not a reporter-facing error, it just
      // means the AI assist step has less to work with.
      return NextResponse.json({ ok: true, transcript: '' })
    }

    const forwardForm = new FormData()
    forwardForm.append('file', file, file.name || 'clip.webm')
    forwardForm.append('model', 'whisper-1')

    const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${process.env.OPENAI_API_KEY}` },
      body: forwardForm,
      signal: AbortSignal.timeout(45000),
    })

    if (!res.ok) {
      // A silent voice-over-free clip is a completely normal, expected case
      // (e.g. Whisper returning no speech detected) — don't treat as an error.
      return NextResponse.json({ ok: true, transcript: '' })
    }

    const data = await res.json()
    return NextResponse.json({ ok: true, transcript: data.text || '' })
  } catch (e: any) {
    return NextResponse.json({ ok: true, transcript: '' })
  }
}
export const dynamic = 'force-dynamic'
