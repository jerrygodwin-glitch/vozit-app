'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Nav, Top } from '@/lib/ui'
import { useAuth } from '@/hooks/useAuth'
import { useUITranslation } from '@/hooks/useUITranslation'
import { createBrowserClient } from '@/lib/supabase'
import { useTheme, ThemeMode } from '@/components/ThemeProvider'

const TC: Record<string, { c: string; rate: string }> = { starter: { c: '#22C55E', rate: '40%' }, silver: { c: '#64748B', rate: '45%' }, gold: { c: '#CA8A04', rate: '50%' }, platinum: { c: '#7C3AED', rate: '55%' } }

const APP_VERSION = '1.0.0' // mirrors package.json's "version"

// Tier names (Starter/Silver/Gold/Platinum) are left untranslated — they're
// the same branded tier labels shown everywhere else in the app (badges,
// the feed, etc.), not generic copy, so translating them here only would
// make this one page inconsistent with the rest of the product.
const SETTINGS_STRINGS = {
  pageTitle: 'Settings',
  loading: 'Loading...',
  revenue: 'revenue',
  tierProgression: 'TIER PROGRESSION',
  reports: 'reports',
  groupProfile: 'PROFILE',
  groupPreferences: 'PREFERENCES',
  groupAccount: 'ACCOUNT',
  nameAndPhoto: 'Name & photo',
  notifications: 'Notifications',
  appearance: 'Appearance',
  timeZone: 'Time zone',
  changeEmail: 'Change email',
  changePassword: 'Change password',
  earnings: 'Earnings',
  payouts: 'Payouts',
  social: 'Social',
  licensing: 'Licensing',
  blockedAccounts: 'Blocked accounts',
  downloadData: 'Download your data',
  logOutEverywhere: 'Log out from every device',
  signOut: 'Sign out',
  contactSupport: 'Contact support',
  appVersion: 'App version',
  deleteAccount: 'Delete my account',
}

function Row({ icon, label, href, sub, onClick }: { icon: string; label: string; href?: string; sub?: string; onClick?: () => void }) {
  const content = (
    <>
      <span style={{ fontSize: 24, width: 28, textAlign: 'center' }}>{icon}</span>
      <span style={{ flex: 1 }}>
        <span style={{ fontSize: 15, fontWeight: 500, display: 'block' }}>{label}</span>
        {sub && <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{sub}</span>}
      </span>
      {href && <span style={{ color: 'var(--text-muted)', fontSize: 18 }}>›</span>}
    </>
  )
  const style: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 12 }
  if (href) return <a href={href} className="card" style={style}>{content}</a>
  return (
    <button onClick={onClick} className="card" style={{ ...style, width: '100%', textAlign: 'left', border: '1px solid var(--border)', cursor: 'pointer', fontFamily: 'inherit', background: 'var(--bg-card)' }}>
      {content}
    </button>
  )
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <div style={{ fontSize: 11, color: 'var(--text-secondary)', fontWeight: 600, letterSpacing: 0.5, margin: '20px 0 8px' }}>{children}</div>
}

export default function Settings() {
  const { user, loading, signOut, signOutEverywhere } = useAuth()
  const tr = useUITranslation('settings', SETTINGS_STRINGS)
  const { mode, setMode } = useTheme()
  const t = TC[user?.tier || 'starter'] || TC.starter
  const router = useRouter()
  const [showDelete, setShowDelete] = useState(false)
  const [confirmUsername, setConfirmUsername] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [exporting, setExporting] = useState(false)

  const timeZone = typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : ''

  async function handleDelete() {
    setDeleting(true); setDeleteError('')
    try {
      const res = await fetch('/api/account/delete', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: confirmUsername.trim(), password: confirmPassword }),
      })
      const data = await res.json()
      if (!res.ok) { setDeleteError(data.error || 'Could not delete your account.'); setDeleting(false); return }
      await createBrowserClient().auth.signOut({ scope: 'local' })
      router.push('/')
    } catch (e: any) {
      setDeleteError(e.message); setDeleting(false)
    }
  }

  async function handleDownloadData() {
    setExporting(true)
    try {
      const res = await fetch('/api/account/export')
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Could not export your data.')
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `vozit-data-${user?.username || 'export'}.json`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (e: any) {
      alert(e.message)
    } finally {
      setExporting(false)
    }
  }

  const moneyItems = [
    { i: '📊', t: tr.earnings, h: '/earnings' }, { i: '💰', t: tr.payouts, h: '/payouts' },
    { i: '📱', t: tr.social, h: '/settings/social' }, { i: '📄', t: tr.licensing, h: '/licensing' },
    { i: '🚫', t: tr.blockedAccounts, h: '/settings/blocked' },
  ]

  const modes: { key: ThemeMode; label: string }[] = [
    { key: 'light', label: 'Light' }, { key: 'dark', label: 'Dark' }, { key: 'system', label: 'System' },
  ]

  return (
    <div className="page">
      <Top />
      <div className="container">
        <h1 style={{ fontSize: 20, fontWeight: 600, marginBottom: 24 }}>{tr.pageTitle}</h1>
        {loading ? (
          <div className="card" style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>{tr.loading}</div>
        ) : (
          <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {user?.avatar_url ? (
              <img src={user.avatar_url} alt="" style={{ width: 52, height: 52, borderRadius: 26, objectFit: 'cover' }} />
            ) : (
              <div style={{ width: 52, height: 52, borderRadius: 26, background: `linear-gradient(135deg,${t.c},${t.c}88)`, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: 20, fontWeight: 700 }}>{(user?.display_name || '?').slice(0, 2).toUpperCase()}</div>
            )}
            <div>
              <div style={{ fontSize: 15, fontWeight: 600 }}>@{user?.username || '...'}</div>
              <div style={{ fontSize: 13, color: t.c }}>★ {(user?.tier || 'starter').charAt(0).toUpperCase() + (user?.tier || 'starter').slice(1)} — {t.rate} {tr.revenue}</div>
            </div>
          </div>
        )}
        <div className="card">
          <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 8 }}>{tr.tierProgression}</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
            {[{ l: 'Starter', s: '40%', r: '0-25', c: '#22C55E' }, { l: 'Silver', s: '45%', r: '26-100', c: '#64748B' }, { l: 'Gold', s: '50%', r: '101-499', c: '#CA8A04' }, { l: 'Platinum', s: '55%', r: '500+', c: '#7C3AED' }].map(tier => (
              <div key={tier.l} style={{ padding: 10, borderRadius: 12, background: tier.c + '10', border: '1px solid ' + tier.c + '25' }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: tier.c }}>★ {tier.l}</div>
                <div style={{ fontSize: 18, fontWeight: 700 }}>{tier.s}</div>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{tier.r} {tr.reports}</div>
              </div>
            ))}
          </div>
        </div>

        <SectionLabel>{tr.groupProfile}</SectionLabel>
        <Row icon="🧑" label={tr.nameAndPhoto} href="/settings/profile" />

        <SectionLabel>{tr.groupPreferences}</SectionLabel>
        <Row icon="🔔" label={tr.notifications} href="/settings/notifications" />
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
            <span style={{ fontSize: 24, width: 28, textAlign: 'center' }}>🌓</span>
            <span style={{ fontSize: 15, fontWeight: 500 }}>{tr.appearance}</span>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            {modes.map(m => (
              <button
                key={m.key}
                onClick={() => setMode(m.key)}
                style={{
                  flex: 1, padding: '8px 0', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                  border: mode === m.key ? '1px solid var(--orange)' : '1px solid var(--border)',
                  background: mode === m.key ? 'var(--orange)' : 'var(--bg-card)',
                  color: mode === m.key ? '#fff' : 'var(--text-primary)',
                }}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
        <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ fontSize: 24, width: 28, textAlign: 'center' }}>🌐</span>
          <span style={{ flex: 1 }}>
            <span style={{ fontSize: 15, fontWeight: 500, display: 'block' }}>{tr.timeZone}</span>
            <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Detected from this device — not editable, so your report times always match where you actually were</span>
          </span>
          <span style={{ fontSize: 13, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>{timeZone}</span>
        </div>

        <SectionLabel>{tr.groupAccount}</SectionLabel>
        <Row icon="✉️" label={tr.changeEmail} href="/settings/email" />
        <Row icon="🔒" label={tr.changePassword} href="/settings/password" />
        {moneyItems.map(s => <Row key={s.h} icon={s.i} label={s.t} href={s.h} />)}
        <Row icon="⬇️" label={tr.downloadData} onClick={handleDownloadData} />
        {exporting && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8 }}>Preparing your download...</div>}
        <Row icon="📵" label={tr.logOutEverywhere} onClick={signOutEverywhere} />
        <Row icon="🚪" label={tr.signOut} onClick={signOut} />
        <Row icon="💬" label={tr.contactSupport} href="/contact" />
        <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ fontSize: 24, width: 28, textAlign: 'center' }}>ℹ️</span>
          <span style={{ flex: 1, fontSize: 15, fontWeight: 500 }}>{tr.appVersion}</span>
          <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{APP_VERSION}</span>
        </div>

        <button onClick={() => setShowDelete(true)} style={{ width: '100%', marginTop: 24, padding: 12, borderRadius: 8, border: '1px solid #FCA5A5', background: '#FEF2F2', color: '#DC2626', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
          {tr.deleteAccount}
        </button>

        {showDelete && (
          <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 200, padding: 20 }}>
            <div style={{ background: 'var(--bg-card)', borderRadius: 16, padding: 24, maxWidth: 400, width: '100%' }}>
              <h2 style={{ fontSize: 17, fontWeight: 700, marginBottom: 14 }}>Are you sure you want to delete your account?</h2>
              <ul style={{ paddingLeft: 18, marginBottom: 16, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.7 }}>
                <li>Your account and profile will be permanently deleted</li>
                <li>Your published reports will remain available as part of the public record</li>
                <li>Any pending earnings will be forfeited</li>
                <li>Previously granted media licenses remain valid through their duration</li>
                <li><strong>This action cannot be undone</strong></li>
              </ul>
              <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                Type your username (<strong>{user?.username}</strong>) to confirm:
              </p>
              <input
                value={confirmUsername}
                onChange={e => setConfirmUsername(e.target.value)}
                placeholder={user?.username}
                style={{ marginBottom: 10 }}
              />
              <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>Confirm your password:</p>
              <input
                type="password"
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                placeholder="Password"
                autoComplete="current-password"
                style={{ marginBottom: 10 }}
              />
              {deleteError && <div style={{ fontSize: 12, color: '#DC2626', marginBottom: 10 }}>{deleteError}</div>}
              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  onClick={() => { setShowDelete(false); setConfirmUsername(''); setConfirmPassword(''); setDeleteError('') }}
                  style={{ flex: 1, padding: 11, borderRadius: 8, border: '1px solid var(--border-strong)', background: 'var(--bg-card)', color: 'var(--text-primary)', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
                >
                  Cancel
                </button>
                <button
                  onClick={handleDelete}
                  disabled={deleting || confirmUsername.trim() !== user?.username || !confirmPassword}
                  style={{ flex: 1, padding: 11, borderRadius: 8, border: 'none', background: '#DC2626', color: '#fff', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', opacity: (deleting || confirmUsername.trim() !== user?.username || !confirmPassword) ? 0.5 : 1 }}
                >
                  {deleting ? 'Deleting...' : 'Delete my account'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
      <Nav active="/settings" />
    </div>
  )
}
