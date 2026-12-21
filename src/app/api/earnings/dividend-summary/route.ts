// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { getAuthedUser } from '@/lib/supabase-server'
import { getBuyerCategoryLabel } from '@/lib/buyer-categories'

// GET /api/earnings/dividend-summary — reporter-facing Ground Truth
// Dividend detail view. Wraps the get_dividend_summary() RPC (self-scoped
// via auth.uid() inside the function -- a reporter can never pass another
// user's id), and maps each buyer_category id to its human-readable label
// here, since the RPC itself just returns whatever free-text id is stored
// on ground_truth_dividends.buyer_category -- Postgres has no reason to
// know about src/lib/buyer-categories.ts's label set.
//
// Reporters only ever see which KIND of buyer purchased their data (e.g.
// "Advertising / Ad Attribution"), never the buyer's specific company name
// -- that's not tracked anywhere in this pipeline in the first place.
export async function GET(req: NextRequest) {
  const { user, supabase } = await getAuthedUser(req)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { data, error } = await supabase.rpc('get_dividend_summary')
    if (error) throw error
    if (data?.error) return NextResponse.json({ error: data.error }, { status: 401 })

    const rawBreakdown: Record<string, number> = data?.buyer_category_breakdown || {}
    const buyerCategoryBreakdown = Object.entries(rawBreakdown)
      .map(([id, pct]) => ({ id, label: getBuyerCategoryLabel(id), percent: Number(pct) }))
      .sort((a, b) => b.percent - a.percent)

    return NextResponse.json({
      total_all_time: Number(data?.total_all_time || 0),
      total_this_month: Number(data?.total_this_month || 0),
      product_count: Number(data?.product_count || 0),
      data_points_contributed: Number(data?.data_points_contributed || 0),
      buyer_category_breakdown: buyerCategoryBreakdown,
    })
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}
export const dynamic = 'force-dynamic'
