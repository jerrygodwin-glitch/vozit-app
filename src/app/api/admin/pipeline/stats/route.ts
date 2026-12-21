// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-auth'
import { getBuyerCategoryLabel } from '@/lib/buyer-categories'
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
      admin.from('data_products').select('id, product_type, status', { count: 'exact' }),
      admin.from('data_products').select('marketplace_listings').not('marketplace_listings', 'is', null),
      admin.from('data_sales').select('data_product_id, gross_amount, platform_fee, marketplace_fee, distributable_amount, buyer_category, marketplace, sale_timestamp'),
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
    const productTypeById: Record<string, string> = Object.fromEntries((productsRes.data || []).map((p: any) => [p.id, p.product_type]))

    const sales = salesRes.data || []
    const totalSalesCount = sales.length
    const totalGrossRevenue = sales.reduce((s: number, r: any) => s + Number(r.gross_amount || 0), 0)
    const totalPlatformFees = sales.reduce((s: number, r: any) => s + Number(r.platform_fee || 0), 0)

    const byCategory: Record<string, number> = {}
    const byMarketplace: Record<string, number> = {}
    const byProductType: Record<string, number> = {}
    // category -> "YYYY-MM" -> revenue, for the growth-trend comparison below
    const byCategoryByMonth: Record<string, Record<string, number>> = {}
    for (const r of sales) {
      const category = r.buyer_category || 'unknown'
      const amount = Number(r.gross_amount || 0)
      byCategory[category] = (byCategory[category] || 0) + amount
      byMarketplace[r.marketplace] = (byMarketplace[r.marketplace] || 0) + amount
      const productType = productTypeById[r.data_product_id] || 'unknown'
      byProductType[productType] = (byProductType[productType] || 0) + amount

      const monthKey = (r.sale_timestamp || '').slice(0, 7)
      if (monthKey) {
        if (!byCategoryByMonth[category]) byCategoryByMonth[category] = {}
        byCategoryByMonth[category][monthKey] = (byCategoryByMonth[category][monthKey] || 0) + amount
      }
    }

    const topBuyerCategories = Object.entries(byCategory)
      .map(([category, revenue]) => ({ category, label: category === 'unknown' ? 'Unknown' : getBuyerCategoryLabel(category), revenue }))
      .sort((a, b) => b.revenue - a.revenue)
    const revenueByMarketplace = Object.entries(byMarketplace)
      .map(([marketplace, revenue]) => ({ marketplace, revenue }))
      .sort((a, b) => b.revenue - a.revenue)
    const revenueByProductType = Object.entries(byProductType)
      .map(([product_type, revenue]) => ({ product_type, revenue }))
      .sort((a, b) => b.revenue - a.revenue)
    const topProductTypesByRevenue = revenueByProductType.slice(0, 5)

    // Growth trend: this calendar month's revenue vs. the previous one,
    // per buyer category. Categories with no sales in either month are
    // left out rather than shown as a misleading 0% / infinite swing.
    const now = new Date()
    const thisMonthKey = now.toISOString().slice(0, 7)
    const prevMonthDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
    const prevMonthKey = prevMonthDate.toISOString().slice(0, 7)
    const buyerCategoryGrowth = Object.entries(byCategoryByMonth)
      .map(([category, months]) => {
        const current = months[thisMonthKey] || 0
        const previous = months[prevMonthKey] || 0
        if (current === 0 && previous === 0) return null
        const growthPct = previous > 0 ? Math.round(((current - previous) / previous) * 1000) / 10 : null
        return {
          category,
          label: category === 'unknown' ? 'Unknown' : getBuyerCategoryLabel(category),
          current_month_revenue: current,
          previous_month_revenue: previous,
          growth_pct: growthPct, // null means "new this month, no prior-month baseline to compare against"
        }
      })
      .filter(Boolean)
      .sort((a: any, b: any) => b.current_month_revenue - a.current_month_revenue)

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
      revenue_by_product_type: revenueByProductType,
      top_product_types_by_revenue: topProductTypesByRevenue,
      buyer_category_growth_trends: buyerCategoryGrowth,
    })
  } catch (e: any) {
    captureError(e, { route: 'GET /api/admin/pipeline/stats' })
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}
export const dynamic = 'force-dynamic'
