'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Top } from '@/lib/ui'
import { useAuth } from '@/hooks/useAuth'
import { createBrowserClient } from '@/lib/supabase'

export default function ChangeEmail() {
  const router = useRouter()
  const { user } = useAuth()
  const [password, setPassword] = useState('')
  const [newEmail, setNewEmail] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(''); setSaving(true)
    try {
      const res = await fetch('/api/account/email', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, newEmail }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error || 'Could not change your email.'); return }
      setDone(true)
      // The email on the auth account just changed, so the current session's
      // own identity is stale — sign out and send them back through login
      // with the new address rather than leaving a half-updated session.
      setTimeout(async () => {
        await createBrowserClient().auth.signOut({ scope: 'local' })
        router.push('/auth/login')
      }, 2000)
    } catch (e: any) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="page"><Top />
      <div className="container">
        <a href="/settings" style={{ fontSize: 13, color: 'var(--blue)', marginBottom: 16, display: 'block' }}>← Settings</a>
        <h1 style={{ fontSize: 20, fontWeight: 600, marginBottom: 4 }}>Change email</h1>
        <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 24 }}>
          Current email: <strong>{user?.email || '...'}</strong>. For your security, confirm your password first.
        </p>

        {done ? (
          <div className="card" style={{ padding: 20, textAlign: 'center', color: '#16A34A', fontSize: 14 }}>
            Email changed. Signing you out so you can log back in with your new address...
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <div className="card">
              <label htmlFor="pw-confirm" style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 6, display: 'block' }}>PASSWORD</label>
              <input id="pw-confirm" type="password" value={password} onChange={e => setPassword(e.target.value)} required autoComplete="current-password" style={{ marginBottom: 14 }} />
              <label htmlFor="new-email" style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 6, display: 'block' }}>NEW EMAIL</label>
              <input id="new-email" type="email" value={newEmail} onChange={e => setNewEmail(e.target.value)} required autoComplete="email" />
            </div>
            {error && <div style={{ fontSize: 13, color: '#DC2626', marginBottom: 10 }}>{error}</div>}
            <button type="submit" disabled={saving} className="btn btn-primary" style={{ width: '100%' }}>
              {saving ? 'Changing...' : 'Change email'}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
