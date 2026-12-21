// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-auth'
import { captureError } from '@/lib/monitoring'

// GET /api/admin/pipeline/stats — business-level numbers for the Ground
// Truth Dividend pipeline, pulled straight from the real tables (no
// separate analytics store exists for this yet).
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req)
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status })
  const { admin } = auth

  try {
    const [productsRes, listedRes, salesRes, dividendsRes] = await Promise.all([
      admin.from('data_products').select('id, status', { count: 'exact' }),
      admin.from('data_products').select('marketplace_listings').not('marketplace_listings', 'is', null),
      admin.from('data_sales').select('gross_amount, platform_fee, marketplace_fee, distributable_amount, buyer_category, marketplace, created_at'),
      admin.from('ground_truth_dividends').select('amount, status, user_id'),
    ])
    if (productsRes.error) throw productsRes.error
    if (salesRes.error) throw salesRes.error
    if (dividendsRes.error) throw dividendsRes.error

    const totalDataProducts = productsRes.count || 0
    const activeListings = (listedRes.data || []).reduce((sum: number, p: any) => {
      const n = p.marketplace_listings ? Object.keys(p.marketplace_listings).length : 0
      return sum + n
    }, 0)

    const sales = salesRes.data || []
    const totalSalesCount = sales.length
    const totalGrossRevenue = sales.reduce((s: number, r: any) => s + Number(r.gross_amount || 0), 0)
    const totalPlatformFees = sales.reduce((s: number, r: any) => s + Number(r.platform_fee || 0), 0)

    const byCategory: Record<string, number> = {}
    const byMarketplace: Record<string, number> = {}
    for (const r of sales) {
      byCategory[r.buyer_category || 'unknown'] = (byCategory[r.buyer_category || 'unknown'] || 0) + Number(r.gross_amount || 0)
      byMarketplace[r.marketplace] = (byMarketplace[r.marketplace] || 0) + Number(r.gross_amount || 0)
    }
    const topBuyerCategories = Object.entries(byCategory)
      .map(([category, revenue]) => ({ category, revenue }))
      .sort((a, b) => b.revenue - a.revenue)
    const revenueByMarketplace = Object.entries(byMarketplace)
      .map(([marketplace, revenue]) => ({ marketplace, revenue }))
      .sort((a, b) => b.revenue - a.revenue)

    const dividends = dividendsRes.data || []
    const totalPaidOut = dividends.filter((d: any) => d.status === 'paid').reduce((s: number, d: any) => s + Number(d.amount || 0), 0)
    const totalPending = dividends.filter((d: any) => d.status === 'pending_payout').reduce((s: number, d: any) => s + Number(d.amount || 0), 0)
    const reportersWithDividends = new Set(dividends.map((d: any) => d.user_id)).size
    const averageDividendPerReporter = reportersWithDividends > 0 ? totalPaidOut / reportersWithDividends : 0

    return NextResponse.json({
      total_data_products: totalDataProducts,
      active_listings: activeListings,
      total_sales_count: totalSalesCount,
      total_gross_revenue: totalGrossRevenue,
      total_platform_fees: totalPlatformFees,
      total_dividends_paid_out: totalPaidOut,
      total_dividends_pending: totalPending,
      reporters_with_dividends: reportersWithDividends,
      average_dividend_per_reporter: averageDividendPerReporter,
      top_buyer_categories: topBuyerCategories,
      revenue_by_marketplace: revenueByMarketplace,
    })
  } catch (e: any) {
    captureError(e, { route: 'GET /api/admin/pipeline/stats' })
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}
export const dynamic = 'force-dynamic'
