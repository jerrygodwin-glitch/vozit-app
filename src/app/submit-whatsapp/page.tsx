'use client'
import { useState } from 'react'
import { Top } from '@/lib/ui'

const LANGS = [
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Español' },
  { code: 'ar', label: 'العربية' },
  { code: 'fr', label: 'Français' },
  { code: 'uk', label: 'Українська' },
  { code: 'pt', label: 'Português' },
  { code: 'sw', label: 'Kiswahili' },
  { code: 'ru', label: 'Русский' },
  { code: 'id', label: 'Bahasa Indonesia' },
  { code: 'fa', label: 'فارسی' },
]

const STEPS: Record<string, string[]> = {
  en: [
    'Open WhatsApp and start a chat with VozIt at +1 814-929-4760.',
    'Pick your language when the bot asks.',
    'First time? The bot sets up your account — name, username, email.',
    'Send your video whenever you\'re ready, right in the chat.',
    'Your video must be 61–90 seconds, following the 5Ws: who, what, where, when, why. End with "I was there" — your name, your city.',
    'Answer the bot\'s follow-up questions (description, location, when you recorded it) and you\'re done.',
  ],
}

export default function SubmitWhatsAppPage() {
  const [lang, setLang] = useState('en')
  const steps = STEPS[lang] || STEPS.en

  return (
    <div className="page"><Top />
      <div className="container">
        <a href="/upload" style={{ fontSize: 13, color: '#0a8fe8', marginBottom: 16, display: 'block' }}>← Back</a>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
          <span style={{ width: 36, height: 36, borderRadius: 8, background: '#f7f7f8', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <svg width="20" height="20" viewBox="0 0 24 24">
              <path fill="#25D366" d="M12.004 2C6.486 2 2 6.486 2 12.004c0 1.868.503 3.698 1.458 5.303L2 22l4.822-1.426A9.95 9.95 0 0 0 12.004 22C17.522 22 22 17.52 22 12.004 22 6.486 17.522 2 12.004 2zm0 18.17c-1.59 0-3.14-.428-4.49-1.238l-.322-.19-2.868.848.86-2.805-.2-.332A8.14 8.14 0 0 1 3.83 12.004c0-4.516 3.657-8.173 8.174-8.173 4.516 0 8.173 3.657 8.173 8.173 0 4.516-3.657 8.166-8.173 8.166z" />
              <path fill="#25D366" d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.372-.01-.571-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z" />
            </svg>
          </span>
          <div>
            <h1 style={{ fontSize: 20, fontWeight: 600, margin: 0 }}>Submit via WhatsApp</h1>
            <div style={{ fontSize: 13, color: '#666' }}>+1 814-929-4760</div>
          </div>
        </div>

        <p style={{ fontSize: 13, color: '#666', marginBottom: 20, lineHeight: 1.6 }}>
          Don't want to use the website? Submit your whole report — video, description, location —
          through a WhatsApp chat instead.
        </p>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 20 }}>
          {LANGS.map(l => (
            <button
              key={l.code}
              onClick={() => setLang(l.code)}
              className="btn"
              style={{
                padding: '6px 12px', borderRadius: 20, fontSize: 13,
                border: lang === l.code ? '1px solid #FE3D07' : '1px solid #ddd',
                background: lang === l.code ? '#FE3D07' : '#fff',
                color: lang === l.code ? '#fff' : '#1a1a1a',
                cursor: 'pointer', fontFamily: 'inherit',
              }}
            >
              {l.label}
            </button>
          ))}
        </div>

        <div className="card" style={{ marginBottom: 20 }}>
          <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 10 }}>How it works</div>
          <ol style={{ margin: 0, paddingLeft: 20, fontSize: 13, color: '#1a1a1a', lineHeight: 1.8 }}>
            {steps.map((s, i) => <li key={i}>{s}</li>)}
          </ol>
        </div>

        <a href="https://wa.me/18149294760" target="_blank" rel="noopener noreferrer" style={{ display: 'block' }}>
          <button className="btn btn-primary" style={{ width: '100%', padding: '14px', fontSize: 15 }}>
            Open WhatsApp
          </button>
        </a>
      </div>
    </div>
  )
}
