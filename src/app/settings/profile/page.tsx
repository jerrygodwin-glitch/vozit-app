'use client'
import { useRef, useState } from 'react'
import { Top } from '@/lib/ui'
import { useAuth } from '@/hooks/useAuth'

const TC: Record<string, string> = { starter: '#22C55E', silver: '#64748B', gold: '#CA8A04', platinum: '#7C3AED' }

export default function ProfileSettings() {
  const { user, loading, refreshUser } = useAuth()
  const fileInput = useRef<HTMLInputElement>(null)
  const [displayName, setDisplayName] = useState(user?.display_name || '')
  const [bio, setBio] = useState(user?.bio || '')
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  if (!loading && displayName === '' && user?.display_name) setDisplayName(user.display_name)

  async function handleSave() {
    setSaving(true); setError(''); setMessage('')
    try {
      const res = await fetch('/api/account/profile', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ display_name: displayName, bio }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error || 'Could not save changes.'); return }
      await refreshUser()
      setMessage('Saved.')
    } catch (e: any) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  async function handlePhotoPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setUploading(true); setError(''); setMessage('')
    try {
      const formData = new FormData()
      formData.append('avatar', file)
      const res = await fetch('/api/account/avatar', { method: 'POST', body: formData })
      const data = await res.json()
      if (!res.ok) { setError(data.error || 'Could not upload photo.'); return }
      await refreshUser()
      setMessage('Photo updated.')
    } catch (e: any) {
      setError(e.message)
    } finally {
      setUploading(false)
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  const t = TC[user?.tier || 'starter'] || TC.starter
  const initials = (displayName || user?.username || '?').slice(0, 2).toUpperCase()

  return (
    <div className="page"><Top />
      <div className="container">
        <a href="/settings" style={{ fontSize: 13, color: 'var(--blue)', marginBottom: 16, display: 'block' }}>← Settings</a>
        <h1 style={{ fontSize: 20, fontWeight: 600, marginBottom: 4 }}>Name &amp; photo</h1>
        <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 24 }}>Your username stays the same — this is what other people see.</p>

        <div className="card" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, padding: 24 }}>
          <div style={{ position: 'relative' }}>
            {user?.avatar_url ? (
              <img src={user.avatar_url} alt="" style={{ width: 80, height: 80, borderRadius: 40, objectFit: 'cover' }} />
            ) : (
              <div style={{ width: 80, height: 80, borderRadius: 40, background: `linear-gradient(135deg,${t},${t}88)`, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: 28, fontWeight: 700 }}>
                {initials}
              </div>
            )}
          </div>
          <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" onChange={handlePhotoPick} style={{ display: 'none' }} />
          <button onClick={() => fileInput.current?.click()} disabled={uploading} className="btn-outline" style={{ cursor: 'pointer' }}>
            {uploading ? 'Uploading...' : 'Change photo'}
          </button>
        </div>

        <div className="card">
          <label style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 6, display: 'block' }}>DISPLAY NAME</label>
          <input value={displayName} onChange={e => setDisplayName(e.target.value)} maxLength={50} placeholder="Your name" style={{ marginBottom: 14 }} />
          <label style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 6, display: 'block' }}>BIO</label>
          <textarea value={bio} onChange={e => setBio(e.target.value)} maxLength={280} rows={3} placeholder="Tell people a little about yourself" />
        </div>

        {error && <div style={{ fontSize: 13, color: '#DC2626', marginBottom: 10 }}>{error}</div>}
        {message && <div style={{ fontSize: 13, color: '#16A34A', marginBottom: 10 }}>{message}</div>}

        <button onClick={handleSave} disabled={saving} className="btn btn-primary" style={{ width: '100%' }}>
          {saving ? 'Saving...' : 'Save changes'}
        </button>
      </div>
    </div>
  )
}
