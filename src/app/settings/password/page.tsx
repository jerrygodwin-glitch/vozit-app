'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Top } from '@/lib/ui'

export default function ChangePassword() {
  const router = useRouter()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    if (newPassword !== confirmPassword) { setError("New passwords don't match."); return }
    setSaving(true)
    try {
      const res = await fetch('/api/account/password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.details?.join(' ') || data.error || 'Could not change your password.'); return }
      setDone(true)
      setTimeout(() => router.push('/settings'), 1500)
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
        <h1 style={{ fontSize: 20, fontWeight: 600, marginBottom: 4 }}>Change password</h1>
        <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 24 }}>Enter your current password, then choose a new one.</p>

        {done ? (
          <div className="card" style={{ padding: 20, textAlign: 'center', color: '#16A34A', fontSize: 14 }}>Password changed.</div>
        ) : (
          <form onSubmit={handleSubmit}>
            <div className="card">
              <label htmlFor="cur-pw" style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 6, display: 'block' }}>CURRENT PASSWORD</label>
              <input id="cur-pw" type="password" value={currentPassword} onChange={e => setCurrentPassword(e.target.value)} required autoComplete="current-password" style={{ marginBottom: 14 }} />
              <label htmlFor="new-pw" style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 6, display: 'block' }}>NEW PASSWORD</label>
              <input id="new-pw" type="password" value={newPassword} onChange={e => setNewPassword(e.target.value)} required autoComplete="new-password" style={{ marginBottom: 14 }} />
              <label htmlFor="confirm-pw" style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 6, display: 'block' }}>CONFIRM NEW PASSWORD</label>
              <input id="confirm-pw" type="password" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} required autoComplete="new-password" />
            </div>
            {error && <div style={{ fontSize: 13, color: '#DC2626', marginBottom: 10 }}>{error}</div>}
            <button type="submit" disabled={saving} className="btn btn-primary" style={{ width: '100%' }}>
              {saving ? 'Changing...' : 'Change password'}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
