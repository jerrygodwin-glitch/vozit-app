// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { PAYOUT_PROVIDERS, validatePayoutRequest, executePayout, type PayoutProvider } from '@/lib/payouts'
import { fullPayoutScreening, logScreeningResult, type ScreeningResult } from '@/lib/ofac-screening'
import { sendPushNotification } from '@/lib/push-notifications'
import { captureError } from '@/lib/monitoring'

// Internal, machine-to-machine endpoint so the Ground Truth Dividend
// automated payout jobs (supabase/functions/process-dividend-payouts and
// retry-failed-payouts, both Deno) can execute a real payout without
// re-implementing all 8 provider integrations (Stripe/PayPal/Wise/
// Payoneer/Flutterwave/Chipper/Remitly/Circle USDC) a second time in Deno.
// This reuses the exact same executePayout()/fullPayoutScreening() code
// already live and used by the user-initiated withdraw flow in
// src/app/api/payouts/route.ts -- same pattern as
// src/app/api/internal/send-push/route.ts from the previous prompt.
//
// Scope: pays out ONLY the specific ground_truth_dividends batch passed
// in (by dividend id), not a reporter's whole available balance -- their
// other earnings (ad revenue, licensing, etc.) stay exactly where they
// are, withdrawable only through the existing manual withdraw flow. This
// keeps "automated GTD payouts" from silently also auto-cashing out money
// the reporter never asked to have auto-paid.
//
// Auth: reuses the same CRON_SECRET shared secret as send-push.
export async function POST(req: NextRequest) {
  const secret = req.headers.get('x-internal-secret')
  if (!secret || !process.env.CRON_SECRET || secret !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  const { user_id, dividend_ids, amount } = await req.json()
  if (!user_id || !Array.isArray(dividend_ids) || dividend_ids.length === 0 || !(amount > 0)) {
    return NextResponse.json({ error: 'user_id, dividend_ids[], and a positive amount are required' }, { status: 400 })
  }

  const admin = createAdminClient()

  try {
    const { data: profile } = await admin
      .from('users')
      .select('display_name, country, payout_provider, payout_account_id, stripe_account_id, payout_details')
      .eq('id', user_id)
      .single()
    if (!profile) return NextResponse.json({ ok: false, reason: 'profile_not_found' })

    const provider = profile.payout_provider as PayoutProvider | null
    if (!provider || !PAYOUT_PROVIDERS[provider]) {
      return NextResponse.json({ ok: false, reason: 'no_provider' })
    }

    // A provider has its own real minimum transfer size (e.g. Stripe/Wise
    // $10) -- Jerry's $1 GTD batching threshold is "don't bother for
    // pennies," not "override each provider's actual minimum." Below the
    // provider's minimum, hold and let it accumulate further rather than
    // attempting (and likely having the provider reject, or worse, eating
    // a disproportionate fee on) a too-small transfer.
    const validation = validatePayoutRequest(amount, provider, amount)
    if (!validation.valid) {
      return NextResponse.json({ ok: false, reason: 'below_provider_minimum', error: validation.error })
    }

    // ═══ OFAC SDN SCREENING (reused, mandatory, same as manual withdraw) ═══
    const screening: ScreeningResult = await fullPayoutScreening(admin, {
      fullName: profile.display_name || '',
      countryCode: profile.country || 'US',
      amount,
    })

    const { data: payout } = await admin.from('payouts').insert({
      user_id, amount, provider, status: 'pending',
    }).select().single()
    if (!payout) return NextResponse.json({ ok: false, reason: 'payout_record_failed' })

    await logScreeningResult(admin, user_id, payout.id, screening, profile.country)

    if (screening.blocked) {
      await admin.from('payouts').update({ status: 'failed', failure_reason: screening.reason || null }).eq('id', payout.id)
      // A sanctioned-country/region match gets its own hold distinct from a
      // generic SDN hit, matching the prompt's own two categories -- both
      // still need a human, but a sanctions match is a flatly different
      // (and more serious) kind of hold than "this name fuzzy-matched."
      const holdType = screening.matchType === 'country_blocked' || screening.matchType === 'region_blocked' ? 'sanctions_hold' : 'compliance_hold'
      return NextResponse.json({ ok: false, reason: 'blocked', holdType, screeningId: screening.screeningId })
    }
    if (screening.requiresManualReview) {
      await admin.from('payouts').update({ status: 'pending' }).eq('id', payout.id)
      return NextResponse.json({ ok: false, reason: 'manual_review', holdType: 'compliance_hold', screeningId: screening.screeningId })
    }

    await admin.from('payouts').update({ status: 'processing' }).eq('id', payout.id)

    const details = profile.payout_details || {}
    const acctDetails = {
      stripe_account_id: profile.stripe_account_id,
      paypal_email: profile.payout_account_id,
      wallet_address: profile.payout_account_id,
      payoneer_id: profile.payout_account_id,
      chipper_tag: profile.payout_account_id,
      currency: 'USD',
      country: profile.country,
      name: profile.display_name,
      chain: 'ETH',
      ...details,
    }

    const result = await executePayout(provider, amount, acctDetails, payout.id)

    if (result.success) {
      await admin.from('payouts').update({
        status: 'completed', transaction_id: result.transactionId, completed_at: new Date().toISOString(),
      }).eq('id', payout.id)

      // Mark exactly these dividend-linked earnings rows paid -- 1:1 with
      // the dividend ids passed in (each attribute_data_sale() dividend
      // creates exactly one earnings row tagged with its dividend_id), not
      // the oldest-earnings-first partial-application logic the manual
      // withdraw flow needs (that one handles an arbitrary user-entered
      // amount against a mixed pool of earnings sources; here the amount
      // IS the exact sum of these specific rows).
      const { data: earningsRows } = await admin
        .from('earnings')
        .select('id, amount')
        .eq('user_id', user_id)
        .eq('source', 'ground_truth_dividend')
        .in('metadata->>dividend_id', dividend_ids)
      for (const row of earningsRows || []) {
        await admin.from('earnings').update({
          paid_out: true, paid_out_amount: row.amount, payout_id: payout.id, payout_at: new Date().toISOString(),
        }).eq('id', row.id)
      }

      await sendPushNotification(admin, user_id, {
        title: 'Payout complete!',
        body: `$${amount.toFixed(2)} sent to your ${PAYOUT_PROVIDERS[provider].name} account.`,
        data: { type: 'payout_completed', payoutId: payout.id },
      }, 'payout_completed')

      return NextResponse.json({ ok: true, transactionId: result.transactionId, payoutId: payout.id })
    }

    if (result.insufficientFunds) {
      await admin.from('payouts').update({ status: 'delayed', failure_reason: result.error || 'Insufficient provider balance' }).eq('id', payout.id)
      captureError(new Error(`GTD payout delayed -- insufficient ${provider} balance for $${amount} (payout ${payout.id})`), { route: 'execute-dividend-payout', provider, amount })
      return NextResponse.json({ ok: false, reason: 'insufficient_platform_funds', error: result.error })
    }

    await admin.from('payouts').update({ status: 'failed', failure_reason: result.error || null }).eq('id', payout.id)
    // Best-effort heuristic for "this will never succeed on retry" --
    // mirrors looksLikeInsufficientFunds()'s existing style in
    // src/lib/payouts.ts (a best-effort text match, not a guaranteed
    // classification, since no provider gives one reliable error code for
    // this across the board).
    const permanent = /invalid account|account (closed|not found|does not exist)|invalid recipient|no such account/i.test(result.error || '')
    return NextResponse.json({ ok: false, reason: 'provider_failed', permanent, error: result.error })
  } catch (e: any) {
    captureError(e, { route: 'execute-dividend-payout', user_id })
    return NextResponse.json({ ok: false, reason: 'error', error: e.message }, { status: 500 })
  }
}
export const dynamic = 'force-dynamic'
