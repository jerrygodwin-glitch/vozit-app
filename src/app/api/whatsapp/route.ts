// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { captureError } from '@/lib/monitoring'
import { sendMessage, getMedia, extractVideoMetadata, parseMp4Duration, verifySignature } from '@/lib/whatsapp-bot'
import {
  T, BotLanguage, languageFromChoice, detectLanguage, translateToEnglish,
  validateVideoDuration, createReportFromBot, createAccountFromBot, uploadVideoToMux,
  generateBotLoginLink,
} from '@/lib/bot-common'

// WhatsApp Cloud API webhook endpoint — second chat-based report-intake
// channel, same idea and UX as the Telegram bot (src/app/api/telegram/
// route.ts), adapted for WhatsApp's own message/webhook shape. Session state
// lives in `whatsapp_sessions`, keyed by the reporter's WhatsApp number
// (wa_id) instead of a Telegram chat_id — see
// supabase_migration_whatsapp_bot.sql.
//
// Known real constraint, not a bug: WhatsApp only allows a business to send
// free-form messages within a 24-hour window of the user's last message (the
// "customer service window"); outside it, only pre-approved message
// templates can be sent. This bot only ever replies while a conversation is
// actively in progress, so it always stays inside that window — but if a
// reporter goes quiet mid-flow and comes back days later, their next message
// still re-opens the window fine; nothing here attempts to proactively
// message someone outside of a window, which would need template approval.

type SessionStep =
  | 'awaiting_language' | 'awaiting_name' | 'awaiting_username' | 'awaiting_email'
  | 'awaiting_video' | 'awaiting_description' | 'awaiting_location' | 'awaiting_when'

interface SessionData {
  language?: BotLanguage
  name?: string
  username?: string
  email?: string
  pendingVideo?: {
    muxUploadId: string
    durationSeconds: number
    fileSizeBytes: number
    mimeType: string
    originalFilename?: string
    submissionChannel: 'whatsapp'
    metadataQuality: 'full' | 'partial'
    caption?: string
    rawCaption?: string
    rawLanguage?: string
  }
  description?: string
  locationLat?: number
  locationLng?: number
  whenText?: string
}

async function getSession(admin: any, waId: string): Promise<{ step: SessionStep | null; data: SessionData }> {
  const { data } = await admin.from('whatsapp_sessions').select('step, data').eq('wa_id', waId).single()
  if (!data) return { step: null, data: {} }
  return { step: data.step, data: data.data || {} }
}

async function saveSession(admin: any, waId: string, step: SessionStep | null, data: SessionData) {
  await admin.from('whatsapp_sessions').upsert({
    wa_id: waId, step, data, updated_at: new Date().toISOString(),
  }, { onConflict: 'wa_id' })
}

async function clearSession(admin: any, waId: string) {
  await admin.from('whatsapp_sessions').delete().eq('wa_id', waId)
}

async function findUserByWhatsAppId(admin: any, waId: string) {
  const { data } = await admin.from('users').select('id, username, whatsapp_language, email').eq('whatsapp_id', waId).single()
  return data || null
}

function t(lang: BotLanguage | undefined, key: string, ...args: any[]): string {
  const dict = T[lang || 'en']
  const entry = dict[key] ?? T.en[key]
  return typeof entry === 'function' ? entry(...args) : entry
}

// Handles a freshly-received video (sent as WhatsApp's compressed `video`
// type, or as a `document` whose mime type is a video — WhatsApp's own
// equivalent of Telegram's "send as File" for preserving quality): validates
// duration (always parsed directly from the downloaded bytes' MP4/MOV
// container — WhatsApp's message object never reports duration, unlike
// Telegram's message.video, which sometimes does), downloads it, pushes it
// to Mux. Returns the data to stash on the session, or sends the
// appropriate rejection message itself and returns null.
async function receiveVideo(waId: string, lang: BotLanguage | undefined, message: any) {
  const isDocument = message.type === 'document'
  const media = message.video || message.document
  if (!media) return null
  if (isDocument && !String(media.mime_type || '').startsWith('video/')) return null // a non-video document isn't a report submission

  const meta = extractVideoMetadata(message)
  if (!meta) return null

  const file = await getMedia(media.id)
  if (!file) {
    await sendMessage(waId, t(lang, 'genericError'))
    return null
  }
  if ('tooLarge' in file) {
    await sendMessage(waId, t(lang, 'fileTooLarge'))
    return null
  }

  const durationSeconds = parseMp4Duration(file.buffer)
  if (durationSeconds == null) {
    // Still unknown — don't silently accept an un-validatable video; Mux's
    // own webhook will record the true duration regardless, but the 61-90s
    // rule is meant to be enforced up front, same as the website/Telegram.
    await sendMessage(waId, t(lang, 'genericError'))
    return null
  }

  const durationCheck = validateVideoDuration(durationSeconds)
  if (durationCheck === 'too_short') {
    await sendMessage(waId, t(lang, 'tooShort', Math.round(durationSeconds)))
    return null
  }
  if (durationCheck === 'too_long') {
    await sendMessage(waId, t(lang, 'tooLong', Math.round(durationSeconds)))
    return null
  }

  if (!isDocument) {
    await sendMessage(waId, t(lang, 'sentAsVideoWarning'))
  }

  const uploadResult = await uploadVideoToMux(file.buffer, file.mimeType)
  if ('error' in uploadResult) {
    await sendMessage(waId, t(lang, 'genericError'))
    return null
  }

  return {
    muxUploadId: uploadResult.uploadId,
    durationSeconds,
    fileSizeBytes: file.fileSize,
    mimeType: file.mimeType,
    originalFilename: meta.originalFilename,
    submissionChannel: 'whatsapp' as const,
    metadataQuality: (isDocument ? 'full' : 'partial') as const,
    caption: media.caption || '',
  }
}

// Finishes a report once every piece (video, description, location/when) is
// in hand — identical shape to the Telegram route's finalizeReport, calling
// the same shared createReportFromBot pipeline (same auto-moderation, no
// 'pending_review' concept — see bot-common.ts).
async function finalizeReport(admin: any, waId: string, userId: string, lang: BotLanguage | undefined, data: SessionData) {
  const pv = data.pendingVideo!
  const descriptionEn = data.description
    ? await translateToEnglish(data.description, pv.rawLanguage || lang || 'en')
    : ''

  const result = await createReportFromBot({
    userId,
    title: descriptionEn.slice(0, 80) || 'VozIt report via WhatsApp',
    what: descriptionEn,
    locationLat: data.locationLat ?? null,
    locationLng: data.locationLng ?? null,
    whenHappened: undefined,
    muxUploadId: pv.muxUploadId,
    submissionChannel: 'whatsapp',
    metadataQuality: pv.metadataQuality,
    reportedTimestamp: data.whenText,
    deviceInfo: pv.mimeType,
    originalFilename: pv.originalFilename,
    reportMetadata: { fileSizeBytes: pv.fileSizeBytes, durationSeconds: pv.durationSeconds, whatsappCaption: pv.caption },
  } as any)

  await clearSession(admin, waId)

  if ('error' in result) {
    await sendMessage(waId, t(lang, 'genericError'))
    return
  }
  if (result.status === 'published') await sendMessage(waId, t(lang, 'processing'))
  else if (result.status === 'flagged') await sendMessage(waId, t(lang, 'reportFlagged'))
  else await sendMessage(waId, t(lang, 'reportRemoved'))
}

// Meta's webhook verification handshake, required once when the Callback
// URL is first registered (and whenever it's re-verified) in the Meta
// Developer App's API Setup -> Configure webhooks screen.
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  const mode = searchParams.get('hub.mode')
  const token = searchParams.get('hub.verify_token')
  const challenge = searchParams.get('hub.challenge')

  if (mode === 'subscribe' && token && token === process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN) {
    return new NextResponse(challenge || '', { status: 200 })
  }
  return new NextResponse('Forbidden', { status: 403 })
}

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text()
    if (!verifySignature(rawBody, req.headers.get('x-hub-signature-256'))) {
      return NextResponse.json({ error: 'invalid signature' }, { status: 401 })
    }

    const payload = JSON.parse(rawBody)
    const value = payload?.entry?.[0]?.changes?.[0]?.value
    const message = value?.messages?.[0]
    if (!message) return NextResponse.json({ ok: true }) // delivery/read status callbacks, etc. — nothing to do

    const waId = String(message.from)
    const admin = createAdminClient()

    const { step, data } = await getSession(admin, waId)
    const existingUser = await findUserByWhatsAppId(admin, waId)
    let lang: BotLanguage | undefined = data.language || existingUser?.whatsapp_language

    // ── A location share, whenever it arrives while we're waiting for one ──
    if (message.type === 'location' && step === 'awaiting_location') {
      const newData = { ...data, locationLat: message.location.latitude, locationLng: message.location.longitude }
      await saveSession(admin, waId, 'awaiting_when', newData)
      await sendMessage(waId, t(lang, 'askWhen'))
      return NextResponse.json({ ok: true })
    }

    // ── A video or video-document, whenever it arrives ────────────────────
    if (message.type === 'video' || message.type === 'document') {
      const received = await receiveVideo(waId, lang, message)
      if (!received) return NextResponse.json({ ok: true }) // rejection message already sent, or not a video document

      if (!lang && received.caption) {
        const detected = await detectLanguage(received.caption)
        received.rawLanguage = detected
      }

      if (existingUser) {
        await sendMessage(waId, t(lang, 'returningGreeting', existingUser.username))
        if (received.caption) {
          await saveSession(admin, waId, 'awaiting_location', { ...data, pendingVideo: received, description: received.caption })
          await sendMessage(waId, t(lang, 'askLocation'))
        } else {
          await saveSession(admin, waId, 'awaiting_description', { ...data, pendingVideo: received })
          await sendMessage(waId, t(lang, 'askDescription'))
        }
        return NextResponse.json({ ok: true })
      }

      await saveSession(admin, waId, 'awaiting_language', { ...data, pendingVideo: received })
      await sendMessage(waId, t(lang, 'chooseLanguage'))
      return NextResponse.json({ ok: true })
    }

    const text: string = message.type === 'text' ? (message.text?.body || '') : ''

    // ── /payouts and /profile — a plain-text convenience, same commands as
    // the Telegram bot (WhatsApp has no native slash-command concept, but
    // reusing the same words keeps the two channels consistent) ──────────
    const commandMatch = text.trim().match(/^\/(payouts|profile)\b/i)
    if (commandMatch && existingUser) {
      const isPayouts = commandMatch[1].toLowerCase() === 'payouts'
      if (!existingUser.email) {
        await sendMessage(waId, t(lang, 'linkGenFailed'))
        return NextResponse.json({ ok: true })
      }
      const linkResult = await generateBotLoginLink({
        email: existingUser.email,
        redirectPath: isPayouts ? '/payouts' : '/settings',
      })
      if ('error' in linkResult) {
        await sendMessage(waId, t(lang, 'linkGenFailed'))
      } else {
        await sendMessage(waId, isPayouts ? t(lang, 'payoutsLinkMsg', linkResult.url) : t(lang, 'settingsLinkMsg', linkResult.url))
      }
      return NextResponse.json({ ok: true })
    }

    switch (step) {
      case 'awaiting_language': {
        const chosen = languageFromChoice(text)
        if (!chosen) {
          await sendMessage(waId, t(lang, 'chooseLanguage'))
          return NextResponse.json({ ok: true })
        }
        lang = chosen
        if (existingUser) {
          await saveSession(admin, waId, data.pendingVideo ? 'awaiting_description' : 'awaiting_video', { ...data, language: chosen })
          await sendMessage(waId, data.pendingVideo ? t(lang, 'askDescription') : t(lang, 'noVideoYet'))
        } else {
          await saveSession(admin, waId, 'awaiting_name', { ...data, language: chosen })
          await sendMessage(waId, t(lang, 'welcome'))
        }
        return NextResponse.json({ ok: true })
      }

      case 'awaiting_name': {
        await saveSession(admin, waId, 'awaiting_username', { ...data, name: text.trim().slice(0, 100) })
        await sendMessage(waId, t(lang, 'askUsername'))
        return NextResponse.json({ ok: true })
      }

      case 'awaiting_username': {
        await saveSession(admin, waId, 'awaiting_email', { ...data, username: text.trim().slice(0, 30) })
        await sendMessage(waId, t(lang, 'askEmail'))
        return NextResponse.json({ ok: true })
      }

      case 'awaiting_email': {
        const email = text.trim().slice(0, 254)
        const accountResult = await createAccountFromBot({
          email, username: data.username || '', displayName: data.name || data.username || 'VozIt reporter', whatsappId: waId,
          language: lang,
        })
        if ('error' in accountResult) {
          await sendMessage(waId, t(lang, 'accountCreateFailed'))
          return NextResponse.json({ ok: true })
        }
        const linkResult = await generateBotLoginLink({ email, redirectPath: '/payouts' })
        const payoutsLink = 'url' in linkResult ? linkResult.url : 'https://www.vozit.net/payouts'
        await sendMessage(waId, t(lang, 'accountCreated', data.username, payoutsLink))

        if (data.pendingVideo) {
          if (data.pendingVideo.caption) {
            await saveSession(admin, waId, 'awaiting_location', { ...data, email, description: data.pendingVideo.caption })
            await sendMessage(waId, t(lang, 'askLocation'))
          } else {
            await saveSession(admin, waId, 'awaiting_description', { ...data, email })
            await sendMessage(waId, t(lang, 'askDescription'))
          }
        } else {
          await saveSession(admin, waId, 'awaiting_video', { ...data, email })
          await sendMessage(waId, t(lang, 'noVideoYet'))
        }
        return NextResponse.json({ ok: true })
      }

      case 'awaiting_description': {
        await saveSession(admin, waId, 'awaiting_location', { ...data, description: text.trim().slice(0, 2000) })
        await sendMessage(waId, t(lang, 'askLocation'))
        return NextResponse.json({ ok: true })
      }

      case 'awaiting_location': {
        // A text reply here (instead of an actual location share) is taken
        // as "not sharing it" — same reasoning as the Telegram route:
        // credibilityModifier() already accounts for this (-3), not a hard
        // block, since forcing it is a real problem for a reporter with
        // good reason not to share their location.
        await sendMessage(waId, t(lang, 'credibilityTip'))
        await saveSession(admin, waId, 'awaiting_when', data)
        await sendMessage(waId, t(lang, 'askWhen'))
        return NextResponse.json({ ok: true })
      }

      case 'awaiting_when': {
        const userId = existingUser?.id
        if (!userId) {
          await sendMessage(waId, t(lang, 'genericError'))
          await clearSession(admin, waId)
          return NextResponse.json({ ok: true })
        }
        await finalizeReport(admin, waId, userId, lang, { ...data, whenText: text.trim().slice(0, 200) })
        return NextResponse.json({ ok: true })
      }

      default: {
        if (existingUser) {
          await sendMessage(waId, t(lang, 'noVideoYet'))
        } else {
          await saveSession(admin, waId, 'awaiting_language', {})
          await sendMessage(waId, t(lang, 'chooseLanguage'))
        }
        return NextResponse.json({ ok: true })
      }
    }
  } catch (e: any) {
    // Always 200 back to Meta even on an internal failure — a non-2xx
    // response makes Meta retry/backoff-escalate the same webhook delivery,
    // which would just replay whatever caused the error in the first place
    // (same reasoning as the Telegram route's own catch-all).
    captureError(e, { route: 'POST /api/whatsapp' })
    return NextResponse.json({ ok: true })
  }
}
export const dynamic = 'force-dynamic'
export const maxDuration = 60
