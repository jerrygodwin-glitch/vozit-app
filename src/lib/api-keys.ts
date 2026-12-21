// @ts-nocheck
import crypto from 'crypto'

// Enterprise self-serve API keys for the Direct API Access channel
// (Prompt 6). The raw key is shown to the admin exactly once, at
// creation -- only its SHA-256 hash and a short display prefix are ever
// stored, same "store a hash, show the secret once" convention as every
// other credential in this codebase.

const TIER_RATE_LIMITS: Record<string, number> = {
  trial: 100,
  starter: 1000,
  professional: 10000,
  enterprise: 1000000, // effectively unlimited, per the prompt's "unlimited" tier
}

export function defaultRateLimitForTier(tier: string): number {
  return TIER_RATE_LIMITS[tier] ?? TIER_RATE_LIMITS.trial
}

export function generateApiKey(): { rawKey: string; keyHash: string; keyPrefix: string } {
  const secret = crypto.randomBytes(24).toString('base64url')
  const rawKey = `vz_live_${secret}`
  const keyHash = crypto.createHash('sha256').update(rawKey).digest('hex')
  const keyPrefix = rawKey.slice(0, 12)
  return { rawKey, keyHash, keyPrefix }
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex')
}
