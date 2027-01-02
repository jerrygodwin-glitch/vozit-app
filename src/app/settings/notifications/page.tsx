'use client'
import { useEffect, useState } from 'react'
import { Top } from '@/lib/ui'
import { createBrowserClient } from '@/lib/supabase'
import { useAuth } from '@/hooks/useAuth'

type Prefs = { payout_completed: boolean; assignment_joined: boolean }

function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      onClick={() => onChange(!on)}
      aria-pressed={on}
      style={{
        width: 44, height: 26, borderRadius: 13, border: 'none', cursor: 'pointer',
        background: on ? 'var(--orange)' : 'var(--border-strong)', position: 'relative', flexShrink: 0,
        transition: 'background 0.15s',
      }}
    >
      <span style={{
        position: 'absolute', top: 3, left: on ? 21 : 3, width: 20, height: 20, borderRadius: 10,
        background: '#fff', transition: 'left 0.15s', boxShadow: '0 1px 3px rgba(0,0,0,0.3)',
      }} />
    </button>
  )
}

export default function NotificationsSettings() {
  const { user } = useAuth()
  const [prefs, setPrefs] = useState<Prefs>({ payout_completed: true, assignment_joined: true })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!user) return
    const sb = createBrowserClient()
    sb.from('notification_preferences').select('payout_completed, assignment_joined').eq('user_id', user.id).single()
      .then(({ data }: { data: Prefs | null }) => { if (data) setPrefs(data); setLoading(false) }, () => setLoading(false))
  }, [user])

  async function update(key: keyof Prefs, value: boolean) {
    const next = { ...prefs, [key]: value }
    setPrefs(next); setSaving(true)
    try {
      const sb = createBrowserClient()
      await sb.from('notification_preferences').upsert({ user_id: user?.id, ...next }, { onConflict: 'user_id' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="page"><Top />
      <div className="container">
        <a href="/settings" style={{ fontSize: 13, color: 'var(--blue)', marginBottom: 16, display: 'block' }}>← Settings</a>
        <h1 style={{ fontSize: 20, fontWeight: 600, marginBottom: 4 }}>Notifications</h1>
        <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 24 }}>
          These control both email and the VozIt! mobile app's push alerts for your account — turn a category off here and you won't be notified about it anywhere.
        </p>

        {loading ? (
          <div className="card" style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>Loading...</div>
        ) : (
          <>
            <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 15, fontWeight: 500 }}>Payout completed</div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>When a withdrawal finishes processing</div>
              </div>
              <Toggle on={prefs.payout_completed} onChange={v => update('payout_completed', v)} />
            </div>
            <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 15, fontWeight: 500 }}>Assignment joined</div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>When you're added to a paid assignment</div>
              </div>
              <Toggle on={prefs.assignment_joined} onChange={v => update('assignment_joined', v)} />
            </div>
            <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 12, opacity: 0.6 }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 15, fontWeight: 500 }}>Account warnings</div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Moderation strikes and security alerts — always on</div>
              </div>
              <Toggle on={true} onChange={() => {}} />
            </div>
            {saving && <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Saving...</div>}
          </>
        )}
      </div>
    </div>
  )
}
