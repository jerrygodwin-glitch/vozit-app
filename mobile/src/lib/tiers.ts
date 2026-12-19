// Mirrors src/lib/revenue.ts's TIERS table and the website's own tier badge
// colors (src/app/profile/page.tsx's `TC` constant) -- shared so Earnings
// and Profile can't silently drift from each other or from the real
// backend thresholds (both report count AND a minimum credibility score
// gate each promotion, not report count alone).
export const TIERS = [
  { tier: 'starter', label: 'Starter', minReports: 0, minCredibility: 0, revenueShare: 0.4, color: '#22C55E', bg: '#ECFDF5' },
  { tier: 'silver', label: 'Silver', minReports: 26, minCredibility: 80, revenueShare: 0.45, color: '#94A3B8', bg: '#F0F4F8' },
  { tier: 'gold', label: 'Gold', minReports: 101, minCredibility: 90, revenueShare: 0.5, color: '#EAB308', bg: '#FFF8E6' },
  { tier: 'platinum', label: 'Platinum', minReports: 500, minCredibility: 95, revenueShare: 0.55, color: '#8B5CF6', bg: '#F5F0FF' },
] as const;

export type Tier = (typeof TIERS)[number];
