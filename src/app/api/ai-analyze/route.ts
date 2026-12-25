// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { getAuthedUser } from '@/lib/supabase-server'
import { generate5Ws, storeAnalysis, type AnalysisInput } from '@/lib/ai-5w-analysis'

// POST — trigger AI analysis for a report
export async function POST(req: NextRequest) {
  try {
    // getAuthedUser (not createServerClient() + cookie-only getUser()) so
    // this works from the mobile app too -- mobile has no cookies and sends
    // Authorization: Bearer <token> instead, same as /api/earnings and
    // /api/payouts already do. The website's own cookie-based session still
    // resolves through the same helper, so this is a no-op for it.
    const { user, supabase } = await getAuthedUser(req)
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const body = await req.json()
    const { report_id, title, notes, who, what, where_text, when_happened, why, gps, playback_id, duration, captured_at, transcript, timezone } = body

    if (!report_id && !title) return NextResponse.json({ error: 'report_id or title required' }, { status: 400 })

    // If report_id provided, fetch existing data
    let reportData: any = null
    if (report_id) {
      const { data } = await supabase
        .from('reports')
        .select('title, who, what, where_text, when_happened, why, location_name, location_lat, location_lng, playback_id, duration, created_at')
        .eq('id', report_id)
        .eq('user_id', user.id)
        .single()
      reportData = data
    }

    // Build analysis input from all available sources
    const input: AnalysisInput = {
      title: title || reportData?.title || '',
      reporterNotes: notes || '',
      reporterWho: who || reportData?.who || '',
      reporterWhat: what || reportData?.what || '',
      reporterWhere: where_text || reportData?.where_text || reportData?.location_name || '',
      reporterWhen: when_happened || reportData?.when_happened || '',
      reporterWhy: why || reportData?.why || '',
      playbackId: playback_id || reportData?.playback_id || '',
      duration: duration || reportData?.duration || 0,
      capturedAt: captured_at || reportData?.created_at || new Date().toISOString(),
      timezone: timezone || undefined,
      gps: gps || (reportData?.location_lat ? { lat: reportData.location_lat, lng: reportData.location_lng } : undefined),
      // Transcribed client-side from the local video before Mux ever sees
      // it (see /api/ai-transcribe) — this is what actually makes the
      // Quick-mode "analyzes your video audio" claim true.
      transcript: transcript || '',
    }

    // Run AI analysis
    const result = await generate5Ws(input)

    // Store analysis if report exists
    if (report_id) {
      await storeAnalysis(supabase, report_id, result)
    }

    return NextResponse.json({ ok: true, analysis: result })
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}

// GET — fetch existing AI analysis for a report
export async function GET(req: NextRequest) {
  try {
    const { user, supabase } = await getAuthedUser(req)
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const url = new URL(req.url)
    const reportId = url.searchParams.get('report_id')
    if (!reportId) return NextResponse.json({ error: 'report_id required' }, { status: 400 })

    const { data } = await supabase
      .from('ai_analyses')
      .select('*')
      .eq('report_id', reportId)
      .order('created_at', { ascending: false })
      .limit(1)
      .single()

    return NextResponse.json({ ok: true, analysis: data })
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}
export const dynamic = 'force-dynamic'
