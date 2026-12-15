// @ts-nocheck
// Temporary diagnostic route — verifies whether Wise's SCA/2FA block on
// transfer funding is actually gone now that sandbox profile 31927670's
// address was updated to a US address (per Wise support, 2026-12-14).
// Not wired into any payout flow. Delete once the question is answered.
import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'crypto'

export async function GET(req: NextRequest) {
  if (!process.env.VOZIT_INTERNAL_SECRET || req.headers.get('x-internal-secret') !== process.env.VOZIT_INTERNAL_SECRET) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  const baseUrl = process.env.WISE_MODE === 'live' ? 'https://api.transferwise.com' : 'https://api.sandbox.transferwise.com'
  const headers = { 'Authorization': `Bearer ${process.env.WISE_API_KEY}`, 'Content-Type': 'application/json' }
  const steps: any = {}

  try {
    const quoteRes = await fetch(`${baseUrl}/v3/profiles/${process.env.WISE_PROFILE_ID}/quotes`, {
      method: 'POST', headers,
      body: JSON.stringify({ sourceCurrency: 'USD', targetCurrency: 'USD', sourceAmount: 1, payOut: 'BANK_TRANSFER' }),
    })
    const quote = await quoteRes.json()
    steps.quote = { status: quoteRes.status, body: quote }
    if (!quote.id) return NextResponse.json(steps)

    const recipRes = await fetch(`${baseUrl}/v1/accounts`, {
      method: 'POST', headers,
      body: JSON.stringify({
        profile: process.env.WISE_PROFILE_ID,
        accountHolderName: 'Jane Test Reporter',
        currency: 'USD',
        type: 'aba',
        legalType: 'PRIVATE',
        details: { legalType: 'PRIVATE', abartn: '026073150', accountNumber: '12345678', accountType: 'CHECKING' },
      }),
    })
    const recip = await recipRes.json()
    steps.recipient = { status: recipRes.status, body: recip }
    if (!recip.id) return NextResponse.json(steps)

    const transferRes = await fetch(`${baseUrl}/v1/transfers`, {
      method: 'POST', headers,
      body: JSON.stringify({
        targetAccount: recip.id, quoteUuid: quote.id,
        customerTransactionId: randomUUID(),
        details: { reference: 'VozIt SCA test' },
      }),
    })
    const transfer = await transferRes.json()
    steps.transfer = { status: transferRes.status, body: transfer }
    if (!transfer.id) return NextResponse.json(steps)

    const fundRes = await fetch(`${baseUrl}/v3/profiles/${process.env.WISE_PROFILE_ID}/transfers/${transfer.id}/payments`, {
      method: 'POST', headers,
      body: JSON.stringify({ type: 'BALANCE' }),
    })
    const fund = await fundRes.json()
    steps.funding = { status: fundRes.status, headers: Object.fromEntries(fundRes.headers.entries()), body: fund }
    return NextResponse.json(steps)
  } catch (e: any) {
    steps.error = e.message
    return NextResponse.json(steps)
  }
}
export const dynamic = 'force-dynamic'
