// @ts-nocheck
// WhatsApp Cloud API helpers. Shared cross-channel logic (templates,
// language detection, report creation) lives in bot-common.ts instead —
// same split as telegram-bot.ts.
import { captureError } from './monitoring'

const GRAPH_VERSION = 'v21.0'
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`

// WhatsApp Cloud API's own documented media-download ceiling is much higher
// than Telegram's bot-API limit (videos up to 16MB are explicitly supported
// for the `video` message type; Cloud API itself doesn't impose a lower
// bot-specific cap the way Telegram's getFile does). Kept as a named
// constant, not a magic number, so the fileTooLarge message below stays
// accurate if Meta's documented limit ever changes.
export const WHATSAPP_FILE_SIZE_LIMIT = 16 * 1024 * 1024

function phoneNumberId(): string {
  const id = process.env.WHATSAPP_PHONE_NUMBER_ID
  if (!id) throw new Error('WHATSAPP_PHONE_NUMBER_ID not configured')
  return id
}

function accessToken(): string {
  const t = process.env.WHATSAPP_ACCESS_TOKEN
  if (!t) throw new Error('WHATSAPP_ACCESS_TOKEN not configured')
  return t
}

export async function sendMessage(to: string, text: string): Promise<void> {
  try {
    const res = await fetch(`${GRAPH_BASE}/${phoneNumberId()}/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Authorization: `Bearer ${accessToken()}`,
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'text',
        text: { body: text },
      }),
    })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      captureError(new Error(`WhatsApp sendMessage failed: ${res.status} ${body}`), { fn: 'whatsapp sendMessage', to })
    }
  } catch (e) {
    captureError(e, { fn: 'whatsapp sendMessage', to })
  }
}

export interface WhatsAppFile {
  buffer: Buffer
  mimeType: string
  fileSize: number
}

// Downloads a video by media id. The Cloud API's media download is a
// two-step fetch: GET /{media-id} returns a short-lived signed `url` (plus
// the real mime_type/file_size), then that url itself needs the same bearer
// token to actually pull the bytes — unlike Telegram, which embeds its bot
// token directly in a path segment of the download URL.
export async function getMedia(mediaId: string, declaredSize?: number): Promise<WhatsAppFile | { tooLarge: true } | null> {
  if (declaredSize && declaredSize > WHATSAPP_FILE_SIZE_LIMIT) return { tooLarge: true }

  try {
    const metaRes = await fetch(`${GRAPH_BASE}/${mediaId}`, {
      headers: { Authorization: `Bearer ${accessToken()}` },
    })
    if (!metaRes.ok) return null
    const meta = await metaRes.json()
    if (!meta.url) return null
    if (meta.file_size && meta.file_size > WHATSAPP_FILE_SIZE_LIMIT) return { tooLarge: true }

    const fileRes = await fetch(meta.url, {
      headers: { Authorization: `Bearer ${accessToken()}` },
    })
    if (!fileRes.ok) return null
    const arrayBuffer = await fileRes.arrayBuffer()
    const buffer = Buffer.from(arrayBuffer)
    if (buffer.length > WHATSAPP_FILE_SIZE_LIMIT) return { tooLarge: true }
    return { buffer, mimeType: meta.mime_type || 'video/mp4', fileSize: buffer.length }
  } catch (e) {
    captureError(e, { fn: 'whatsapp getMedia', mediaId })
    return null
  }
}

export interface ExtractedVideoMetadata {
  // WhatsApp's `video` message object never reports duration (unlike
  // Telegram's message.video, which sometimes does) — every WhatsApp video
  // submission needs parseMp4Duration() on the downloaded bytes, no
  // exception. Kept as its own field (rather than always assuming null) so
  // the calling route reads the same shape telegram-bot.ts's equivalent
  // function does.
  durationSeconds: number | null
  fileSizeBytes?: number
  mimeType?: string
  originalFilename?: string
}

export function extractVideoMetadata(message: any): ExtractedVideoMetadata | null {
  const video = message.video
  if (!video) return null
  return {
    durationSeconds: null,
    mimeType: video.mime_type,
    originalFilename: video.filename,
  }
}

// Reads a video's real duration directly out of its own MP4/MOV container
// (the 'moov' -> 'mvhd' box, per ISO/IEC 14496-12) — same implementation as
// telegram-bot.ts's parseMp4Duration, duplicated rather than imported since
// it's a small, self-contained pure function and the two bot libraries are
// deliberately kept independent of each other (see file header).
export function parseMp4Duration(buf: Buffer): number | null {
  try {
    function readBoxHeader(start: number): { type: string; size: number; headerSize: number } | null {
      if (start + 8 > buf.length) return null
      let size = buf.readUInt32BE(start)
      const type = buf.toString('ascii', start + 4, start + 8)
      let headerSize = 8
      if (size === 1) {
        if (start + 16 > buf.length) return null
        size = Number(buf.readBigUInt64BE(start + 8))
        headerSize = 16
      } else if (size === 0) {
        size = buf.length - start
      }
      if (size <= 0) return null
      return { type, size, headerSize }
    }
    function findBox(type: string, rangeStart: number, rangeEnd: number) {
      let pos = rangeStart
      while (pos < rangeEnd) {
        const box = readBoxHeader(pos)
        if (!box) break
        if (box.type === type) return { start: pos, ...box }
        pos += box.size
      }
      return null
    }
    const moov = findBox('moov', 0, buf.length)
    if (!moov) return null
    const mvhd = findBox('mvhd', moov.start + moov.headerSize, moov.start + moov.size)
    if (!mvhd) return null
    const payloadStart = mvhd.start + mvhd.headerSize
    const version = buf.readUInt8(payloadStart)
    let timescale: number, duration: number
    if (version === 1) {
      timescale = buf.readUInt32BE(payloadStart + 20)
      duration = Number(buf.readBigUInt64BE(payloadStart + 24))
    } else {
      timescale = buf.readUInt32BE(payloadStart + 12)
      duration = buf.readUInt32BE(payloadStart + 16)
    }
    if (!timescale) return null
    return duration / timescale
  } catch {
    return null
  }
}

// Verifies Meta's X-Hub-Signature-256 header against WHATSAPP_APP_SECRET.
// Permissive (returns true, logs a warning) when the secret isn't
// configured yet, rather than throwing — this codebase's existing pattern
// for optional-until-configured secrets (see TELEGRAM_WEBHOOK_SECRET's own
// "else if production" fail-closed check in the Telegram route, which this
// mirrors once WHATSAPP_APP_SECRET actually exists). Jerry still needs to
// add WHATSAPP_APP_SECRET (Meta Developer App -> App Settings -> Basic ->
// App Secret) before this verifies anything for real.
export function verifySignature(rawBody: string, signatureHeader: string | null): boolean {
  const secret = process.env.WHATSAPP_APP_SECRET
  if (!secret) {
    console.warn('WHATSAPP_APP_SECRET not configured — webhook signature NOT verified. Set it before relying on this in production.')
    return true
  }
  if (!signatureHeader) return false
  try {
    const crypto = require('crypto')
    const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')
    const a = Buffer.from(expected)
    const b = Buffer.from(signatureHeader)
    if (a.length !== b.length) return false
    return crypto.timingSafeEqual(a, b)
  } catch (e) {
    captureError(e, { fn: 'whatsapp verifySignature' })
    return false
  }
}
