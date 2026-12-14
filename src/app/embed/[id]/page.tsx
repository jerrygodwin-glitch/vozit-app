// @ts-nocheck
import { createServerClient, createAdminClient } from '@/lib/supabase-server'
import { cookies } from 'next/headers'
import { headers } from 'next/headers'
import { createHash } from 'crypto'
import { isExclusivelyHeld } from '@/lib/exclusive-hold'

export const dynamic = 'force-dynamic'

export default async function EmbedPage({ params }: { params: { id: string } }) {
  const supabase = createServerClient()
  // embed_views is written with the admin client — it's an anonymous-visitor
  // write (no login on an embedded report), and the table now has no public
  // RLS policy, so the anon-role client can no longer touch it. This also
  // stops anyone from reading other sites' referrer/view-count rows over
  // the public API, which the anon role previously could.
  const admin = createAdminClient()
  const headersList = headers()
  const referer = headersList.get('referer') || ''
  const refererDomain = referer ? new URL(referer).hostname : 'direct'

  // Fetch report
  const { data: report } = await supabase
    .from('reports')
    .select('id, title, playback_id, thumbnail_url, location_name, created_at, duration, watermarked_url, watermark_applied, exclusive_hold_until, user:users(username, display_name, tier)')
    .eq('id', params.id)
    .eq('status', 'published')
    .single()

  if (!report) {
    return <div style={{ padding: 40, textAlign: 'center', fontFamily: 'system-ui', color: '#999' }}>Report not found</div>
  }

  if (isExclusivelyHeld(report.exclusive_hold_until)) {
    return <div style={{ padding: 40, textAlign: 'center', fontFamily: 'system-ui', color: '#999' }}>This report is temporarily unavailable under an active exclusive license.</div>
  }

  // Track embed view (non-blocking). Previously wrote referrer_domain/
  // view_count/last_seen and called an increment_embed_views() RPC —
  // none of which exist on the real embed_views table/DB, so every embed
  // view has failed silently since this was built (table always had 0
  // rows). Fixed to match the table's actual columns: one row per view,
  // counted by querying the table rather than maintaining a counter.
  const forwardedFor = headersList.get('x-forwarded-for')?.split(',')[0]?.trim()
  const ip = forwardedFor || headersList.get('x-real-ip') || 'unknown'
  const ipHash = createHash('sha256').update(ip).digest('hex')
  admin.from('embed_views').insert({
    report_id: report.id,
    referrer: referer || refererDomain,
    ip_hash: ipHash,
  })

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://vozit.net'
  const reportUrl = `${appUrl}/report/${report.id}`
  // External embeds are exactly where a baked-in watermark matters most —
  // prefer the burned-in copy once it exists; the CSS watermark div below
  // is still kept as a fallback while it's processing, or if the worker
  // isn't configured.
  const hasWatermarkedFile = report.watermark_applied && report.watermarked_url
  const videoUrl = hasWatermarkedFile
    ? report.watermarked_url
    : report.playback_id
    ? `https://stream.mux.com/${report.playback_id}.m3u8`
    : null
  const videoMimeType = hasWatermarkedFile ? 'video/mp4' : 'application/x-mpegURL'

  return (
    <html>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <style>{`
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body { font-family: -apple-system, system-ui, sans-serif; background: #000; overflow: hidden; }
          .embed { width: 100%; height: 100vh; display: flex; flex-direction: column; }
          .video-wrap { flex: 1; position: relative; background: #000; display: flex; align-items: center; justify-content: center; }
          .video-wrap video { width: 100%; height: 100%; object-fit: contain; }
          /* Native fullscreen only expands the <video> element itself,
             leaving the watermark div (a sibling, not a child of it)
             behind — an unattributed, unbranded copy the instant someone
             taps it. Hiding the browser's own fullscreen control (WebKit/
             Chromium only — the two engines that matter here, since iOS
             requires WebKit for every browser) and driving fullscreen
             ourselves via a CSS-simulated expand keeps the watermark
             inside the same box that gets enlarged. */
          video::-webkit-media-controls-fullscreen-button { display: none !important; }
          .video-wrap.vz-fs { position: fixed; inset: 0; z-index: 9999; }
          .expand-btn { position: absolute; top: 8px; right: 8px; width: 28px; height: 28px; border-radius: 6px; background: rgba(0,0,0,0.5); border: none; cursor: pointer; z-index: 6; display: flex; align-items: center; justify-content: center; }
          .expand-btn svg { width: 15px; height: 15px; }
          .poster { width: 100%; height: 100%; object-fit: cover; position: absolute; top: 0; left: 0; cursor: pointer; }
          .play-btn { position: absolute; top: 50%; left: 50%; transform: translate(-50%,-50%); width: 64px; height: 64px; border-radius: 32px; background: rgba(254,61,7,0.9); border: none; cursor: pointer; display: flex; align-items: center; justify-content: center; z-index: 2; }
          .play-btn::after { content: ''; width: 0; height: 0; border-left: 22px solid #fff; border-top: 14px solid transparent; border-bottom: 14px solid transparent; margin-left: 4px; }
          .watermark { position: absolute; bottom: 0; left: 0; right: 0; height: 36px; background: linear-gradient(transparent, rgba(0,0,0,0.55)); display: flex; align-items: flex-end; padding: 0 12px 8px; pointer-events: none; z-index: 5; }
          .watermark span { color: rgba(255,255,255,0.85); font-size: 11px; font-weight: 500; text-shadow: 0 1px 2px rgba(0,0,0,0.9); letter-spacing: 0.3px; }
          .bar { background: #111; padding: 8px 12px; display: flex; align-items: center; gap: 8px; border-top: 1px solid #222; }
          .logo { height: 24px; width: 24px; border-radius: 4px; }
          .info { flex: 1; min-width: 0; }
          .title { font-size: 12px; font-weight: 600; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .meta { font-size: 10px; color: #888; margin-top: 1px; }
          .cta { background: #FE3D07; color: #fff; border: none; border-radius: 4px; padding: 4px 10px; font-size: 10px; font-weight: 600; cursor: pointer; text-decoration: none; white-space: nowrap; }
          .badge { font-size: 9px; padding: 1px 4px; border-radius: 3px; font-weight: 600; margin-left: 4px; }
        `}</style>
      </head>
      <body>
        <div className="embed">
          <div className="video-wrap">
            {report.thumbnail_url && (
              <img src={report.thumbnail_url} className="poster" alt={report.title} id="poster" />
            )}
            {videoUrl && (
              <video
                id="player"
                controls
                playsInline
                autoPlay
                muted
                preload="auto"
                poster={report.thumbnail_url || undefined}
              >
                <source src={videoUrl} type={videoMimeType} />
              </video>
            )}
            <button className="play-btn" id="playBtn" />
            <div className="watermark">
              <span>VozIt! · @{(report.user as any)?.username} · <em>I was there...</em></span>
            </div>
            <button className="expand-btn" id="expandBtn" aria-label="Expand">
              <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="15 3 21 3 21 9" /><polyline points="9 21 3 21 3 15" />
                <line x1="21" y1="3" x2="14" y2="10" /><line x1="3" y1="21" x2="10" y2="14" />
              </svg>
            </button>
          </div>
          <div className="bar">
            <a href={appUrl} target="_blank" rel="noopener">
              <img src={`${appUrl}/icon-192.png`} className="logo" alt="VozIt" />
            </a>
            <div className="info">
              <div className="title">{report.title}</div>
              <div className="meta">
                {report.location_name} · @{(report.user as any)?.username}
                <span
                  className="badge"
                  style={{
                    background: (report.user as any)?.tier === 'platinum' ? '#F5F0FF' :
                      (report.user as any)?.tier === 'gold' ? '#FFF8E6' :
                      (report.user as any)?.tier === 'silver' ? '#F0F4F8' : '#ECFDF5',
                    color: (report.user as any)?.tier === 'platinum' ? '#8B5CF6' :
                      (report.user as any)?.tier === 'gold' ? '#EAB308' :
                      (report.user as any)?.tier === 'silver' ? '#94A3B8' : '#22C55E',
                  }}
                >
                  ★ {((report.user as any)?.tier || 'starter').charAt(0).toUpperCase() + ((report.user as any)?.tier || 'starter').slice(1)}
                </span>
              </div>
            </div>
            <a href={reportUrl} target="_blank" rel="noopener" className="cta">
              Watch on VozIt
            </a>
          </div>
        </div>
        <script dangerouslySetInnerHTML={{ __html: `
          var v = document.getElementById('player');
          var p = document.getElementById('poster');
          var btn = document.getElementById('playBtn');
          function hideStartUI() { if (btn) btn.style.display = 'none'; if (p) p.style.display = 'none'; }
          // Autoplay (muted) usually starts immediately — this hides the
          // poster/play button the moment it does. If a browser blocks
          // even muted autoplay, they stay up as a manual fallback.
          if (v) {
            v.addEventListener('play', hideStartUI);
            if (!v.paused) hideStartUI();
          }
          if (btn) btn.onclick = function() {
            if (v) { v.muted = false; v.play(); hideStartUI(); }
          };
          document.getElementById('expandBtn').onclick = function() {
            document.querySelector('.video-wrap').classList.toggle('vz-fs');
          };
        `}} />
      </body>
    </html>
  )
}
