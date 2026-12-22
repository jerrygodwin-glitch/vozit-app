'use client'
import { useState } from 'react'
import { Top, Nav } from '@/lib/ui'

const BUYER_OPTIONS = [
  { id: 'advertising', label: 'Advertising / Ad Attribution' },
  { id: 'retail_cpg', label: 'Retail / CPG' },
  { id: 'commercial_real_estate', label: 'Commercial Real Estate' },
  { id: 'hedge_funds', label: 'Hedge Funds / Quant Finance' },
  { id: 'tourism', label: 'Tourism / Hospitality' },
  { id: 'other', label: 'Other' },
]

const PRODUCTS = [
  {
    name: 'Foot Traffic Index',
    price: 'Pricing available upon request',
    desc: 'Relative daily foot-traffic activity, time-of-day and day-of-week patterns, by metro. Subscription feed via API or S3 drop.',
    buyers: 'Hedge funds, real estate, retail chains',
  },
  {
    name: 'Visit Pattern Report',
    price: 'Pricing available upon request',
    desc: 'Dwell-time indicators, peak-hour analysis, and co-visitation patterns for a commercial zone or point of interest.',
    buyers: 'Retail, real estate, tourism boards',
  },
  {
    name: 'Verified Audience Segment',
    price: 'Pricing available upon request',
    desc: 'Aggregated behavioral segments (e.g. weekday commuters, weekend leisure visitors) built from movement-pattern rules — never individual device traces.',
    buyers: 'Advertising platforms, brands, agencies',
  },
  {
    name: 'Event Impact Analysis',
    price: 'Pricing available upon request',
    desc: 'Before/during/after mobility impact around a real-world event (protest, festival, disaster, sports event) covered by independently verified reporters.',
    buyers: 'Tourism boards, event organizers, insurance, government',
  },
  {
    name: 'AI & Robotics Training Data',
    price: 'Pricing available upon request',
    desc: 'Real-world device motion and sensor episodes — accelerometer, gyroscope, GPS path, orientation — for training robot navigation policies, autonomous-vehicle sensor-fusion models, and physical AI world-models.',
    buyers: 'Robotics companies, autonomous vehicle makers, AI/ML research labs',
  },
]

const VERIFICATION_BULLETS = [
  'Every data point explicitly consented by the person who captured it',
  'AI authenticity scan — every submission checked for deepfakes, AI-generated content, and metadata tampering',
  'C2PA provenance — cryptographic proof of origin',
  "Not scraped from an app's background location access. Captured during intentional eyewitness reporting.",
]

const SAMPLE_PREVIEW = `{
  "schema_version": "1.0",
  "product_type": "foot_traffic_index",
  "region": "Washington, DC Metro",
  "daily_index": [
    { "date": "2026-12-15", "relative_activity_index": 82, "unique_contributors": 61 },
    { "date": "2026-12-16", "relative_activity_index": 100, "unique_contributors": 74 }
  ],
  "time_of_day_distribution": ["... 24 hourly buckets ..."],
  "metadata": { "anonymization": "GPS coarsened to ~1.1km, 1-hour time buckets, no motion-sensor data" }
}`

const S: Record<string, React.CSSProperties> = {
  page: { minHeight: '100vh', background: '#f0e8d8', paddingBottom: 90 },
  hero: {
    background: 'linear-gradient(135deg, #0a3ff1, #0a8fe8)',
    color: '#fff',
    padding: '48px 20px 40px',
    textAlign: 'center',
  },
  heroH1: { fontSize: 28, fontWeight: 800, maxWidth: 720, margin: '0 auto 14px', lineHeight: 1.25 },
  heroP: { fontSize: 15, opacity: 0.92, maxWidth: 620, margin: '0 auto' },
  wrap: { maxWidth: 880, margin: '0 auto', padding: '32px 20px' },
  h2: { fontSize: 20, fontWeight: 700, marginBottom: 16, color: '#1a1a1a' },
  bulletsGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14, marginBottom: 8 },
  bullet: { display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 14, color: '#333', lineHeight: 1.5 },
  check: { color: '#FE3D07', fontWeight: 800, flexShrink: 0 },
  productsGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16 },
  productName: { fontSize: 16, fontWeight: 700, marginBottom: 4, color: '#0a3ff1' },
  productPrice: { fontSize: 13, fontWeight: 600, color: '#FE3D07', marginBottom: 8 },
  productDesc: { fontSize: 13, color: '#333', lineHeight: 1.6, marginBottom: 8 },
  productBuyers: { fontSize: 12, color: '#777', fontStyle: 'italic' },
  pre: { background: '#1a1a1a', color: '#e0e0e0', fontSize: 11.5, lineHeight: 1.6, padding: 16, borderRadius: 8, overflowX: 'auto', margin: 0 },
  complianceList: { fontSize: 13, color: '#333', lineHeight: 1.8, paddingLeft: 18, margin: 0 },
  label: { display: 'block', fontSize: 12, fontWeight: 600, color: '#555', marginBottom: 4, marginTop: 12 },
  input: { width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid #ddd', fontSize: 14, fontFamily: 'inherit' },
  button: { marginTop: 18, width: '100%', padding: '12px 0', borderRadius: 8, border: 'none', background: '#FE3D07', color: '#fff', fontSize: 15, fontWeight: 700, cursor: 'pointer' },
  success: { background: '#e8f7ee', color: '#1a7a3f', padding: 14, borderRadius: 8, fontSize: 14, textAlign: 'center' },
  error: { background: '#fdeaea', color: '#b42318', padding: 14, borderRadius: 8, fontSize: 14, textAlign: 'center' },
}

export default function AdvertisingDataClient() {
  const [form, setForm] = useState({ company_name: '', contact_name: '', email: '', buyer_category: 'advertising', interest: '', message: '' })
  const [status, setStatus] = useState<'idle' | 'submitting' | 'done' | 'error'>('idle')
  const [errorMsg, setErrorMsg] = useState('')

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setStatus('submitting')
    setErrorMsg('')
    try {
      const res = await fetch('/api/data-api/leads', { method: 'POST', body: JSON.stringify(form) })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Something went wrong.')
      setStatus('done')
    } catch (e: any) {
      setErrorMsg(e.message || 'Something went wrong. Please try again.')
      setStatus('error')
    }
  }

  return (
    <div style={S.page}>
      <Top />
      <div style={S.hero}>
        <h1 style={S.heroH1}>Verified Location Intelligence — The Only Consent-Proven Ground Truth Data</h1>
        <p style={S.heroP}>
          Licensed from VozIt's network of AI-moderated, provenance-tracked citizen journalists. Built for the post-consent era,
          while most of the $31B location-intelligence market still runs on background-SDK data buyers can't fully verify.
        </p>
      </div>

      <div style={S.wrap}>
        <div className="card card-lg" style={{ marginBottom: 32 }}>
          <div style={S.bulletsGrid}>
            {VERIFICATION_BULLETS.map((b) => (
              <div key={b} style={S.bullet}>
                <span style={S.check}>✓</span>
                <span>{b}</span>
              </div>
            ))}
          </div>
        </div>

        <h2 style={S.h2}>Data Products</h2>
        <p style={{ fontSize: 13, color: '#777', marginTop: -8, marginBottom: 16, lineHeight: 1.6 }}>
          All pricing is negotiated directly with buyers and available upon request — these are wholesale data products built from a minimum of 50+ reporters' contributions, not single-video transactions. Ground Truth Dividend earnings are split proportionally across every reporter who contributed to a given product. See your Earnings page for your actual dividend rate.
        </p>
        <div style={{ ...S.productsGrid, marginBottom: 32 }}>
          {PRODUCTS.map((p) => (
            <div key={p.name} className="card card-lg">
              <div style={S.productName}>{p.name}</div>
              <div style={S.productPrice}>{p.price}</div>
              <div style={S.productDesc}>{p.desc}</div>
              <div style={S.productBuyers}>Typical buyers: {p.buyers}</div>
            </div>
          ))}
        </div>

        <h2 style={S.h2}>Sample Output Schema</h2>
        <div className="card card-lg" style={{ marginBottom: 32 }}>
          <pre style={S.pre}>{SAMPLE_PREVIEW}</pre>
          <p style={{ fontSize: 12, color: '#777', marginTop: 10, marginBottom: 0 }}>
            Illustrative schema, not live data. Full sample rows are available after requesting API access.
          </p>
        </div>

        <h2 style={S.h2}>Built for the Post-Consent Era</h2>
        <div className="card card-lg" style={{ marginBottom: 32 }}>
          <ul style={S.complianceList}>
            <li>GPS coarsened to ~1.1km before any advertising-tier sale — clears Oregon's Consumer Privacy Act 1,750-foot precision ban, and Virginia/Connecticut's 2026 geolocation-sale restrictions.</li>
            <li>Every data point is cleared against a sensitive-location exclusion filter — healthcare facilities, places of worship, schools, shelters, military installations, and treatment centers, per FTC sensitive-location guidance.</li>
            <li>Minimum 50 unique reporters per data product (100 for audience segments) — never an individual device trace.</li>
            <li>A separate, independent consent toggle governs advertising-tier sharing — reporters who don't opt in never appear in this data at all.</li>
          </ul>
        </div>

        <h2 style={S.h2}>Request API Access</h2>
        <div className="card card-lg">
          {status === 'done' ? (
            <p style={S.success}>Thanks — we'll be in touch within 24 hours.</p>
          ) : (
            <form onSubmit={handleSubmit}>
              <label style={S.label} htmlFor="company_name">Company name</label>
              <input id="company_name" style={S.input} required value={form.company_name} onChange={(e) => setForm({ ...form, company_name: e.target.value })} />

              <label style={S.label} htmlFor="contact_name">Your name</label>
              <input id="contact_name" style={S.input} required value={form.contact_name} onChange={(e) => setForm({ ...form, contact_name: e.target.value })} />

              <label style={S.label} htmlFor="email">Email</label>
              <input id="email" type="email" style={S.input} required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />

              <label style={S.label} htmlFor="buyer_category">Category</label>
              <select id="buyer_category" style={S.input} value={form.buyer_category} onChange={(e) => setForm({ ...form, buyer_category: e.target.value })}>
                {BUYER_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>{o.label}</option>
                ))}
              </select>

              <label style={S.label} htmlFor="interest">Which products are you interested in?</label>
              <input id="interest" style={S.input} value={form.interest} onChange={(e) => setForm({ ...form, interest: e.target.value })} placeholder="e.g. Foot Traffic Index for Chicago" />

              <label style={S.label} htmlFor="message">Message</label>
              <textarea id="message" style={{ ...S.input, minHeight: 80, resize: 'vertical' }} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} />

              {status === 'error' && <p style={{ ...S.error, marginTop: 14 }}>{errorMsg}</p>}

              <button type="submit" style={S.button} disabled={status === 'submitting'}>
                {status === 'submitting' ? 'Submitting...' : 'Request API Access'}
              </button>
            </form>
          )}
        </div>
      </div>
      <Nav />
    </div>
  )
}
