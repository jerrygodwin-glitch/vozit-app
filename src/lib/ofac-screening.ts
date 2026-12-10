// @ts-nocheck
// OFAC SDN (Specially Designated Nationals) Screening
// Required for all US-based companies before processing any payout
// Uses the OFAC Sanctions Search API + local sanctions list checks
import { captureError } from './monitoring'

// Countries under comprehensive US sanctions (no payouts allowed)
export const SANCTIONED_COUNTRIES = [
  'IR', // Iran
  'CU', // Cuba
  'SY', // Syria
  'KP', // North Korea
  'RU', // Russia (partial — Crimea, Donetsk, Luhansk fully blocked)
] as const

// Regions within countries that are sanctioned
export const SANCTIONED_REGIONS: Record<string, string[]> = {
  UA: ['Crimea', 'Donetsk', 'Luhansk', 'Kherson', 'Zaporizhzhia'], // Occupied Ukraine
  RU: ['*'], // All of Russia for financial services
}

// Countries requiring enhanced screening (not blocked, but SDN check mandatory)
export const ENHANCED_SCREENING_COUNTRIES = [
  'VE', // Venezuela — individual sanctions, not comprehensive
  'IQ', // Iraq — partial sanctions
  'YE', // Yemen — Houthi-controlled areas sanctioned
  'LB', // Lebanon — Hezbollah-linked individuals sanctioned
  'PS', // Palestine — certain entities sanctioned
  'MM', // Myanmar — military junta sanctioned
  'BY', // Belarus
  'SO', // Somalia
  'SD', // Sudan
  'SS', // South Sudan
  'LY', // Libya
  'CD', // DRC
  'CF', // Central African Republic
]

export type ScreeningResult = {
  cleared: boolean
  blocked: boolean
  reason?: string
  matchType?: 'country_blocked' | 'region_blocked' | 'sdn_match' | 'fuzzy_match'
  matchDetails?: string
  requiresManualReview?: boolean
  screenedAt: string
  screeningId: string
}

// Generate a unique screening ID for audit trail
function generateScreeningId(): string {
  return `OFAC_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

// Step 1: Country-level check (instant)
export function screenCountry(countryCode: string, region?: string): ScreeningResult {
  const id = generateScreeningId()
  const now = new Date().toISOString()
  const cc = countryCode.toUpperCase()

  // Check comprehensive sanctions
  if ((SANCTIONED_COUNTRIES as readonly string[]).includes(cc)) {
    return {
      cleared: false,
      blocked: true,
      reason: `${cc} is under comprehensive US sanctions. Payouts prohibited under OFAC regulations.`,
      matchType: 'country_blocked',
      screenedAt: now,
      screeningId: id,
    }
  }

  // Check sanctioned regions within countries
  const sanctionedRegions = SANCTIONED_REGIONS[cc]
  if (sanctionedRegions && region) {
    const regionBlocked = sanctionedRegions.includes('*') ||
      sanctionedRegions.some(sr => region.toLowerCase().includes(sr.toLowerCase()))
    if (regionBlocked) {
      return {
        cleared: false,
        blocked: true,
        reason: `${region} in ${cc} is under US sanctions. Payouts prohibited.`,
        matchType: 'region_blocked',
        screenedAt: now,
        screeningId: id,
      }
    }
  }

  // Enhanced screening required
  if (ENHANCED_SCREENING_COUNTRIES.includes(cc)) {
    return {
      cleared: false,
      blocked: false,
      reason: `${cc} requires enhanced SDN screening before payout.`,
      requiresManualReview: false, // Will proceed to SDN name check
      screenedAt: now,
      screeningId: id,
    }
  }

  // Country is clear
  return { cleared: true, blocked: false, screenedAt: now, screeningId: id }
}

// Step 2a: SDN Name search against our own local mirror of the SDN list
// (see ofac-sdn-list.ts) using Postgres trigram fuzzy matching. Free --
// it's the same public Treasury data a paid vendor would be reselling.
//
// Thresholds below come from actually running a batch of real names
// through this list on 2026-12-10, not a guess:
//   - 8 random ordinary names (Jerry Godwin, John Smith, Maria Garcia, ...)
//     all scored 0.30-0.50 against some unrelated SDN entry -- pure
//     coincidental overlap, not a real signal.
//   - The one genuine sanctioned name tested (Ayman Al Zawahiri) scored
//     0.85 exact / 0.61 with a realistic misspelling -- clearly separated
//     from the noise floor above.
//   - A name that legitimately shares both first and last name with a
//     real entry (e.g. "Jose Hernandez") can still land in the review
//     band -- that's an inherent limit of name-only fuzzy matching (true
//     of paid vendors too), not a bug; it's exactly what manual review
//     exists for.
// Revisit this calibration if real screenings start landing in the wrong
// bucket -- it's a reasonable starting point from real testing, not an
// independently validated/certified matching model.
const SDN_BLOCK_THRESHOLD = 0.8
const SDN_REVIEW_THRESHOLD = 0.55

async function screenSDNLocal(
  supabase: any,
  fullName: string,
): Promise<ScreeningResult> {
  const id = generateScreeningId()
  const now = new Date().toISOString()

  const { data: matches, error } = await supabase.rpc('search_sdn_list', {
    search_name: fullName,
    match_limit: 5,
  })

  if (error) {
    // Fail-safe: if the local list can't be queried, don't silently clear
    // the payout -- flag for manual review, same posture as the paid-API
    // path's own unavailable-API fallback.
    return {
      cleared: false,
      blocked: false,
      reason: `Local OFAC list query failed: ${error.message}. Flagged for manual review.`,
      requiresManualReview: true,
      screenedAt: now,
      screeningId: id,
    }
  }

  const best = (matches || [])[0]
  if (!best || best.score < SDN_REVIEW_THRESHOLD) {
    return {
      cleared: true,
      blocked: false,
      // Kept for audit/tuning visibility even on a clean result -- not
      // acted on, just logged.
      matchDetails: best ? `Below review threshold: ${best.name} (similarity: ${best.score.toFixed(2)})` : undefined,
      screenedAt: now,
      screeningId: id,
    }
  }

  if (best.score >= SDN_BLOCK_THRESHOLD) {
    return {
      cleared: false,
      blocked: true,
      reason: 'Strong match found on local OFAC SDN list mirror.',
      matchType: 'sdn_match',
      matchDetails: `Matched: ${best.name} (similarity: ${best.score.toFixed(2)})`,
      screenedAt: now,
      screeningId: id,
    }
  }

  return {
    cleared: false,
    blocked: false,
    reason: 'Possible match on local OFAC SDN list mirror. Manual review required.',
    matchType: 'fuzzy_match',
    matchDetails: `${(matches || []).length} possible match(es); best: ${best.name} (similarity: ${best.score.toFixed(2)})`,
    requiresManualReview: true,
    screenedAt: now,
    screeningId: id,
  }
}

// Step 2b: SDN Name search via the paid ofac-api.com API. Parked for now
// -- VozIt uses the free local mirror (screenSDNLocal) while payout volume
// is small. NOTE if/when switching back: ofac-api.com has moved on to a
// "v4" API (POST + required apiKey); the GET request below against "v3"
// is what this codebase originally shipped with and has NOT been
// re-verified against their current API -- confirm against current docs
// before relying on it again.
export async function screenSDNPaidApi(
  fullName: string,
  countryCode?: string,
  dateOfBirth?: string,
): Promise<ScreeningResult> {
  const id = generateScreeningId()
  const now = new Date().toISOString()

  try {
    const params = new URLSearchParams({
      name: fullName,
      type: 'individual',
      score: '85', // Minimum match score (0-100)
    })
    if (countryCode) params.set('country', countryCode)

    const res = await fetch(
      `https://search.ofac-api.com/v3?${params.toString()}`,
      {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          ...(process.env.OFAC_API_KEY ? { 'apiKey': process.env.OFAC_API_KEY } : {}),
        },
        signal: AbortSignal.timeout(10000), // 10s timeout
      }
    )

    if (!res.ok) {
      // If API is unavailable, flag for manual review (fail-safe)
      return {
        cleared: false,
        blocked: false,
        reason: 'OFAC API unavailable. Flagged for manual compliance review.',
        requiresManualReview: true,
        screenedAt: now,
        screeningId: id,
      }
    }

    const data = await res.json()
    const matches = data.matches || data.results || []

    if (matches.length === 0) {
      return { cleared: true, blocked: false, screenedAt: now, screeningId: id }
    }

    // Check match quality
    const strongMatches = matches.filter((m: any) => (m.score || m.matchScore || 0) >= 95)
    const fuzzyMatches = matches.filter((m: any) => {
      const score = m.score || m.matchScore || 0
      return score >= 85 && score < 95
    })

    if (strongMatches.length > 0) {
      const match = strongMatches[0]
      return {
        cleared: false,
        blocked: true,
        reason: 'Strong match found on OFAC SDN list.',
        matchType: 'sdn_match',
        matchDetails: `Matched: ${match.name || match.fullName} (Score: ${match.score || match.matchScore}%)`,
        screenedAt: now,
        screeningId: id,
      }
    }

    if (fuzzyMatches.length > 0) {
      return {
        cleared: false,
        blocked: false,
        reason: 'Possible match on OFAC SDN list. Manual review required.',
        matchType: 'fuzzy_match',
        matchDetails: `${fuzzyMatches.length} possible match(es) found.`,
        requiresManualReview: true,
        screenedAt: now,
        screeningId: id,
      }
    }

    return { cleared: true, blocked: false, screenedAt: now, screeningId: id }
  } catch (e: any) {
    // Network error — fail safe, require manual review
    return {
      cleared: false,
      blocked: false,
      reason: `OFAC screening error: ${e.message}. Flagged for manual review.`,
      requiresManualReview: true,
      screenedAt: now,
      screeningId: id,
    }
  }
}

// Which screening backend runs the SDN name check. Defaults to the free
// local mirror -- set OFAC_SCREENING_MODE=paid_api to switch to the paid
// vendor once volume justifies it (see screenSDNPaidApi's own notes
// first; its code hasn't been re-verified against their current API).
const SCREENING_MODE = process.env.OFAC_SCREENING_MODE || 'local'

// Step 3: Full screening pipeline (country + SDN)
export async function fullPayoutScreening(supabase: any, params: {
  fullName: string
  countryCode: string
  region?: string
  dateOfBirth?: string
  amount: number
}): Promise<ScreeningResult> {
  // 1. Country-level check
  const countryResult = screenCountry(params.countryCode, params.region)
  if (countryResult.blocked) return countryResult

  // 2. SDN name check (for all payouts, not just enhanced countries)
  const sdnResult = SCREENING_MODE === 'paid_api'
    ? await screenSDNPaidApi(params.fullName, params.countryCode, params.dateOfBirth)
    : await screenSDNLocal(supabase, params.fullName)

  // 3. For enhanced screening countries, require both checks to clear
  if (ENHANCED_SCREENING_COUNTRIES.includes(params.countryCode.toUpperCase())) {
    if (!sdnResult.cleared) return sdnResult
    // Additional: flag large payouts from enhanced countries for review
    if (params.amount > 500) {
      return {
        ...sdnResult,
        requiresManualReview: true,
        reason: `Large payout ($${params.amount}) from enhanced screening country ${params.countryCode}. Manual review recommended.`,
      }
    }
  }

  return sdnResult
}

// Store screening result for audit trail. Columns here must match the
// actual ofac_screenings table (id, user_id, payout_id, result,
// country_code, risk_level, details, created_at) -- a prior version of
// this function wrote a different, made-up shape (screening_id, cleared,
// blocked, match_type, ...) that doesn't exist on the table, so every
// insert since the table was created silently failed and no screening
// was ever actually logged.
export async function logScreeningResult(
  supabase: any,
  userId: string,
  payoutId: string,
  result: ScreeningResult,
  countryCode?: string,
) {
  const outcome = result.blocked ? 'blocked' : result.requiresManualReview ? 'manual_review' : 'cleared'
  const { error } = await supabase.from('ofac_screenings').insert({
    user_id: userId,
    payout_id: payoutId,
    result: outcome,
    country_code: countryCode || null,
    risk_level: result.matchType || null,
    details: {
      screeningId: result.screeningId,
      reason: result.reason || null,
      matchDetails: result.matchDetails || null,
      screenedAt: result.screenedAt,
    },
  })
  if (error) captureError(error, { fn: 'logScreeningResult', userId, payoutId }) // Non-blocking — payout decision already made
}
