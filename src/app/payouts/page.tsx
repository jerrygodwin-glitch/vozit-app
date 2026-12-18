'use client'
import { useState, useEffect } from 'react'
import { Top } from '@/lib/ui'
import { createBrowserClient } from '@/lib/supabase'
import { useUITranslation } from '@/hooks/useUITranslation'

// Static UI copy translated (via Claude, cached per language) for reporters
// whose account language — set once, in the Telegram or WhatsApp bot — isn't English.
// Country names and provider brand names are left as-is: they're proper
// nouns, and COUNTRIES' `code` values (not the labels) drive the actual
// logic below, so translating the labels is cosmetic only and out of scope
// for this pass.
const PAYOUTS_STRINGS = {
  backToSettings: '← Settings',
  pageTitle: 'Payouts',
  pageSubtitle: 'Withdraw earnings. 7-day hold.',
  balAvailable: 'Available',
  balPending: 'Pending',
  balTotal: 'Total',
  requestWithdrawal: 'Request a withdrawal',
  amountPlaceholder: 'Amount (USD)',
  withdrawVia: 'Withdraw via',
  sending: 'Sending...',
  whereLocated: 'Where are you located?',
  whereLocatedHelp: 'So we can show the payout methods that actually work where you are.',
  selectCountry: 'Select your country...',
  cancel: 'Cancel',
  recommendedForYou: 'Recommended for you',
  payoutProviders: 'Payout providers',
  change: 'Change',
  showRecommendedOnly: 'Show recommended only',
  showAllMethods: 'Show all methods',
  acctPlaceholder: 'Account email / ID / wallet address',
  save: 'Save',
  connect: 'Connect',
  connected: '✓ Connected',
  recentPayouts: 'Recent payouts',
  ofacNote: 'OFAC sanctions screening on every withdrawal',
  notSignedIn: 'Not signed in — please refresh and try again.',
  couldNotSaveCountry: 'Could not save your country:',
  couldNotConnect: 'Could not connect provider',
  payoutRequestFailed: 'Payout request failed',
  payoutDelayed: 'Payout delayed/in process',
  sentTo: 'sent to',
  loading: 'Loading...',
}

// Compact country list grouped by which providers actually serve them —
// enough to smart-default without building a full 195-country picker.
// Matches PAYOUT_PROVIDERS' own `regions` arrays in src/lib/payouts.ts.
// Alphabetical by label (verified with a sort, not by hand) — "Other /
// not listed" stays pinned at the end regardless, as the catch-all.
const COUNTRIES = [
  { code: 'AR', label: 'Argentina' }, { code: 'AM', label: 'Armenia' }, { code: 'AU', label: 'Australia' },
  { code: 'AZ', label: 'Azerbaijan' }, { code: 'BH', label: 'Bahrain' },
  { code: 'BZ', label: 'Belize' }, { code: 'BO', label: 'Bolivia' }, { code: 'BR', label: 'Brazil' },
  { code: 'CM', label: 'Cameroon' }, { code: 'CA', label: 'Canada' }, { code: 'CL', label: 'Chile' },
  { code: 'CN', label: 'China' },
  { code: 'CO', label: 'Colombia' }, { code: 'CR', label: 'Costa Rica' }, { code: 'CI', label: "Côte d'Ivoire" },
  { code: 'EC', label: 'Ecuador' }, { code: 'EG', label: 'Egypt' }, { code: 'SV', label: 'El Salvador' },
  { code: 'EU', label: 'European Union' }, { code: 'GH', label: 'Ghana' }, { code: 'GT', label: 'Guatemala' },
  { code: 'GY', label: 'Guyana' }, { code: 'HN', label: 'Honduras' }, { code: 'HK', label: 'Hong Kong' },
  { code: 'IN', label: 'India' }, { code: 'ID', label: 'Indonesia' }, { code: 'IQ', label: 'Iraq' },
  { code: 'IL', label: 'Israel' }, { code: 'JP', label: 'Japan' }, { code: 'JO', label: 'Jordan' },
  { code: 'KE', label: 'Kenya' }, { code: 'KW', label: 'Kuwait' }, { code: 'LB', label: 'Lebanon' },
  { code: 'MV', label: 'Maldives' }, { code: 'MU', label: 'Mauritius' },
  { code: 'MX', label: 'Mexico' }, { code: 'MD', label: 'Moldova' }, { code: 'NZ', label: 'New Zealand' }, { code: 'NI', label: 'Nicaragua' },
  { code: 'NG', label: 'Nigeria' }, { code: 'OM', label: 'Oman' }, { code: 'PA', label: 'Panama' },
  { code: 'PY', label: 'Paraguay' }, { code: 'PE', label: 'Peru' }, { code: 'PH', label: 'Philippines' },
  { code: 'QA', label: 'Qatar' }, { code: 'RW', label: 'Rwanda' }, { code: 'SA', label: 'Saudi Arabia' },
  { code: 'SN', label: 'Senegal' }, { code: 'SC', label: 'Seychelles' }, { code: 'SG', label: 'Singapore' }, { code: 'ZA', label: 'South Africa' },
  { code: 'KR', label: 'South Korea' },
  { code: 'SR', label: 'Suriname' }, { code: 'TW', label: 'Taiwan' }, { code: 'TZ', label: 'Tanzania' },
  { code: 'TH', label: 'Thailand' }, { code: 'TR', label: 'Turkey' },
  { code: 'UG', label: 'Uganda' }, { code: 'UA', label: 'Ukraine' }, { code: 'AE', label: 'United Arab Emirates' },
  { code: 'GB', label: 'United Kingdom' }, { code: 'US', label: 'United States' }, { code: 'UY', label: 'Uruguay' },
  { code: 'VE', label: 'Venezuela' },
  // Deliberately not listed yet: Iran, Syria, Yemen — real, unresolved
  // sanctions complexity (Iran is comprehensively embargoed; Syria's
  // status is actively disputed/changing; Yemen carries targeted
  // sanctions from the ongoing conflict). Same "confirm before guessing"
  // treatment as Venezuela — see the open item on the running list.
  { code: 'other', label: 'Other / not listed' },
]

// Official marks for providers with a verified, accurate source.
// Stripe/PayPal/Wise: simple-icons (open-source exact brand SVGs,
// colors from that same source's published hex values).
// Payoneer: simple-icons' entry is an old single-color mark that no
// longer matches the brand — used the CURRENT rainbow-ring "O" icon
// instead, pulled directly from payoneer.com's own live favicon
// (favicon-96x96.png under its own wp-content/.../favicons/ path),
// embedded as a data URI since no current official SVG was found.
// Remitly: the real shield icon-mark, pulled directly from remitly.com's
// own live site favicon, embedded as a data URI since no official SVG
// source was found. Replaces the old WorldRemit entry — WorldRemit and
// Remitly are separate, unrelated competitor companies; WorldRemit was
// dropped after finding no real business/API payout product for it at all.
// Flutterwave: the official icon-mark SVG from flutterwave.com's own
// brand/press kit (flutterwave.com/us/press-kit, Icon_FullColor.svg),
// paths unaltered per their brand guidelines (no recolor/stretch/effects).
// Chipper Cash: the real "C" icon-mark, pulled directly from
// chippercash.com's own live site favicon (transparent-background PNG),
// embedded as a data URI since no official SVG source was found.
const PROVIDER_LOGOS: Record<string, JSX.Element> = {
  stripe: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="#635BFF"><path d="M13.976 9.15c-2.172-.806-3.356-1.426-3.356-2.409 0-.831.683-1.305 1.901-1.305 2.227 0 4.515.858 6.09 1.631l.89-5.494C18.252.975 15.697 0 12.165 0 9.667 0 7.589.654 6.104 1.872 4.56 3.147 3.757 4.992 3.757 7.218c0 4.039 2.467 5.76 6.476 7.219 2.585.92 3.445 1.574 3.445 2.583 0 .98-.84 1.545-2.354 1.545-1.875 0-4.965-.921-6.99-2.109l-.9 5.555C5.175 22.99 8.385 24 11.714 24c2.641 0 4.843-.624 6.328-1.813 1.664-1.305 2.525-3.236 2.525-5.732 0-4.128-2.524-5.851-6.594-7.305h.003z"/></svg>
  ),
  payoneer: (
    <img
      src="data:image/png;base64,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EbkjVa6KVR/yZnbP30zbae522SOoG097F3kHnE03/F+C+4jhZ7e6nnKcUG0NhYuSaj/hMyTaYEQrjeg5k+gZI3reiFZBbYNJtCEQ1Y3IkBpGJEFcT6puUiIyaUBlZt3Ja+rK3AHl0AGVmQPKfnURF6sQK8QiDYtvWH+L+2npfJcnIt9OVf5Bs/Sl4Gv825U7Z/m7XIASG047DwiREZ0A/mLDn2T4cU2CC4uXihCFGFT6iuZ5hEmEEWVGVDeJYogGjCgNRAGJxKhJEBelot2Jaq2uUquruLrCgMKACnWF+iDyq9Zf+vy4JeqRLYlyVypyTSLcq5De/MXpO8XPbhcAYP2ivyCtdeHSeIrhzwT/IRN/tOFrjYhIqoO3qNEaik660k80BKi4rYhQvF6KFMSTipKqUBdtEF4vBXBQH478wtrjMvLJX68nIg8lyt+nIre4TNdnPuP7X9r1t15361Pw6067EA2JZK422/Bngzvf8K9HfFe1g262jsJdSTNyaopTbQ3566EQIM87UnEFmUq9cCsDFSFKURJpEl51PbHIQKL8LhG5IVH5yWbRleMs8I9f3n33vPfINgRrTv9r8jvVbrbhF5n4swx3DPhJrQIU5Mpw+WYLKFtHkBo0xMgFSEsLV2ltAQJ1x1DLz883JCIPxMKNqcqdibLSGXbNV2ftdm726D4Qq8/4PIEgipsC/i2GXwT+v5j4Qw3fQ5vWEIa4o5L0PB0sQFIKIIXrkWYriItON1Hpj0WeTZT/SERuT4T7t4l7ucsCX/zGQTtVz71WgKYQV2P5E1GRiZsD/jjDnwj+mEKMieD9MNFRGxfkCeLIRElFSQryY0ee5q4nqQsb6sozicpDscg9ifJgKrJSjOQz187ZmSrtWwJU8cI7ryV/LKErMtw0xM8z/OsMvwD8YSbRLMNPNXwvRDUT741IDK8mkRQuyAIuZKqWiiaJSByr9MfK2lhlRV14uq7yeF1ZHCvPpCLrMiPtVvjAda/paP07LsBgrDjzBhQhI0Tgx5tEUw1/oOGngz/AxO9vRL2Gn2QSjQefQbQt4DZkqltTkZdS0TWxyupYWB2rrE2UrfWUdFwE7/jnQztdxRb8f92FpKVR8P0WAAAAJXRFWHRkYXRlOmNyZWF0ZQAyMDIxLTA2LTE1VDA4OjA5OjAzKzAwOjAw7Gn9TgAAACV0RVh0ZGF0ZTptb2RpZnkAMjAyMS0wNi0xNVQwODowOTowMyswMDowMJ00RfIAAABGdEVYdHNvZnR3YXJlAEltYWdlTWFnaWNrIDYuNy44LTkgMjAxNC0wNS0xMiBRMTYgaHR0cDovL3d3dy5pbWFnZW1hZ2ljay5vcmfchu0AAAAAGHRFWHRUaHVtYjo6RG9jdW1lbnQ6OlBhZ2VzADGn/7svAAAAGHRFWHRUaHVtYjo6SW1hZ2U6OmhlaWdodAAxOTIPAHKFAAAAF3RFWHRUaHVtYjo6SW1hZ2U6OldpZHRoADE5MtOsIQgAAAAZdEVYdFRodW1iOjpNaW1ldHlwZQBpbWFnZS9wbmc/slZOAAAAF3RFWHRUaHVtYjo6TVRpbWUAMTYyMzc0NDU0M+2LNfkAAAAPdEVYdFRodW1iOjpTaXplADBCQpSiPuwAAABWdEVYdFRodW1iOjpVUkkAZmlsZTovLy9tbnRsb2cvZmF2aWNvbnMvMjAyMS0wNi0xNS8xNjNlOTFhNGFhYjgyZWQyMWIyYWYxNjIyNTRjODIxZi5pY28ucG5nXhqpvAAAAABJRU5ErkJggg=="
      alt="Payoneer"
      width={22}
      height={22}
      style={{ display: 'block' }}
    />
  ),
  wise: (
    <span style={{ background: '#163300', borderRadius: 6, width: 26, height: 26, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="#9FE870"><path d="M6.488 7.469 0 15.05h11.585l1.301-3.576H7.922l3.033-3.507.01-.092L8.993 4.48h8.873l-6.878 18.925h4.706L24 .595H2.543l3.945 6.874Z"/></svg>
    </span>
  ),
  paypal: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="#002991"><path d="M15.607 4.653H8.941L6.645 19.251H1.82L4.862 0h7.995c3.754 0 6.375 2.294 6.473 5.513-.648-.478-2.105-.86-3.722-.86m6.57 5.546c0 3.41-3.01 6.853-6.958 6.853h-2.493L11.595 24H6.74l1.845-11.538h3.592c4.208 0 7.346-3.634 7.153-6.949a5.24 5.24 0 0 1 2.848 4.686M9.653 5.546h6.408c.907 0 1.942.222 2.363.541-.195 2.741-2.655 5.483-6.441 5.483H8.714Z"/></svg>
  ),
  flutterwave: (
    <svg width="22" height="22" viewBox="0 0 272.6 241.3">
      <path fill="#009A46" d="M48.2,79.9c0-9.4,2.7-17.4,8.5-23.1l10,10c-11.1,11.1-1.4,45.6,30.3,77.3s66.2,41.4,77.3,30.3l10,10
        c-18.8,18.8-61.5,5.4-97.3-30.3C62.2,129.2,48.2,101.1,48.2,79.9z"/>
      <path fill="#FF5805" d="M111.3,193c-9.4,0-17.4-2.7-23.1-8.5l10-10c11.1,11.1,45.6,1.4,77.3-30.3s41.4-66.2,30.3-77.3l10-10
        c18.8,18.8,5.4,61.5-30.3,97.3C160.6,179,132.5,193,111.3,193z"/>
      <path fill="#F5AFCB" d="M188.8,139.8c-6.1-17.5-18.5-36.2-34.9-52.6c-35.8-35.8-78.5-49.1-97.3-30.3l0,0c-1.3,1.3-0.2,4.7,2.6,7.4
        s6.1,3.9,7.4,2.6c11.1-11.1,45.6-1.4,77.3,30.3c15,15,26.2,31.8,31.6,47.3c4.7,13.6,4.3,24.6-1.2,30.1l0,0
        c-1.3,1.3-0.2,4.6,2.6,7.4s6.1,3.9,7.4,2.6C193.8,174.9,195.4,159,188.8,139.8z"/>
      <path fill="#FF9B00" d="M215.8,56.9c-9.6-9.6-25.5-11.3-44.7-4.6c-17.5,6.1-36.2,18.5-52.6,34.9c-35.8,35.8-49.1,78.5-30.3,97.3l0,0
        c1.3,1.3,4.7,0.2,7.4-2.6s3.9-6.1,2.6-7.4c-11.1-11.1-1.4-45.6,30.3-77.3c15-15,31.8-26.2,47.2-31.6c13.6-4.7,24.6-4.3,30.1,1.2
        l0,0c1.3,1.3,4.6,0.2,7.4-2.6S217.1,58.2,215.8,56.9z"/>
    </svg>
  ),
  chipper: (
    <img
      src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAACXBIWXMAAAsTAAALEwEAmpwYAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAMHSURBVHgBxZc7bxNBEIDnojQ8hF0CEuTKgILjDiQwCQ0EfJZITaSkAYGgoADxaigSKB0rjiE0iUhCyyNGQEdsC8r4IUTpO/+Bu3+wzPjOx97dnvfOjpRPmjja252Zndmd3VUgIoyxJP7cRJlCSaOoKEnns4Wio9RRfqJ8VhTFgv0ADasoyygmi8c6jYVBoRmj5Nnw5CEuzqzbbP9os6jRwI5pFmLcNC1WLK6yqzM32PjZCXboyLGunDh5il3DNvqm60Y/J9IDzZyU3r5z1zUoE+ob4kg7NBLMznnA+PvNre4MoxrnZQUjEuJEUuRAYMEtLr0ayDAvpENAXhR6D5s482GNSyKhkm3FcWADf+Z7DhlGB2auZ8HodITpymQuQU7TIJU65/Yvl8uwU/4KYfz+VYNJp79DAYvVw17uPYQtuPEzE2y3UmVh0MKjPqKxtEt8mN21gH8W/ErCjPfZYi6WZYU6UQk6vzCCoZjm47KDoRSxtvYGxsZOg4xEIgHfv4lT8SWoe4ocmPQ6EBx8GXNOEhVyNKdlA+3VSs3flB4F+1Rz6QgWniZQJuPF82fdaEhQFUoE33L4aHDQDwxpJkYE4jACBwylgC4Obmmk/NG+5jEMI3YESMfW9nagnVLDYdE23OP3BZ10EfawFFEtOX/hor/bHqWgwbskWu2Vag2q1cAKlsz+Q6A95a2ERD1WIaIiI4PuDDTTiIVovleKTVkaolRD+hZmnMYKsNcesy+dHkXH+9wBKL/8mdBoNNmjx0/63hvq2MfHupsIJjiOV4ol6a2nh+zesLj0WjR7lWx36wAeizr+FPjV8eD+Pf+WGYi5uVuo56m/ueDY9BSil2A/Llxo4DBO0Nh3b0v+Zt2xBR4HnJfMFRA48fdPK1Yhor50IgpmrpMN/tU0yn+lsGBuZvHfj8AdUlQd6TxoNltQXC1Bs9UKGKU+WjYLuZwWdnLqKLO90PeFHeTDhHOC6sMyGx7SkYRBYXY0Nlg8TMewKtOvQETY/+f5NNi3KBXEz/NdlE9Rn+f/AEn99c2mbR5YAAAAAElFTkSuQmCC"
      alt="Chipper Cash"
      width={22}
      height={22}
      style={{ display: 'block' }}
    />
  ),
  remitly: (
    <img
      src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAMAAABg3Am1AAAAQlBMVEUsQVr////l6OthcINGWW/Kz9by9PWjrLd7iJiWoK2IlKKwuME5TWTY3OC9xMxTZHnK0NaJlKJufI5TZXmwt8FufI3Z2fs4AAABVElEQVRIx+2UW3KDMAxFdYWQX2CSkOx/q41sppmUGtx+5ww/MD4e+QqZPvyNZWgjtGfAAZeGwONvKMAtwdOOyaElzBkI9IOVoa4hjBQAlrqvdy4KUVTwKk2BhKGRyjojZcBNdCDQlIC0ZGAMMT0tvREdCIa3zfVKT+QyCp0K5IBZ6MWJICPgiLqFm4IHe7v7LkGAUWpZcD2CQ7IFM/B8WM6FBF+bNVhLEE+FCI4JyNP2E6XTWOfvJtSW8HIikL87oY1SVjgS9gTrYrcg9pnBoVN4lDNLBjoF4dqK0CU8pAYbbDo6hBVsk+AZFyHfENS/xxO2srJipj1TKuNoRDMf2wkcULfaE7UuIS2m5DLffjdP9N7Y93iSZzhq44AsVl41BytnoCM813iimjmUeTpGLq+y7oornbNdfxMAXqmHhS1HKSn3IQlgtTnqJmoNvx9Z6MP/+QI2YgpeFImm7wAAAABJRU5ErkJggg=="
      alt="Remitly"
      width={22}
      height={22}
      style={{ display: 'block' }}
    />
  ),
  // Crypto: the real USDC coin mark from usdc.com's own favicon, since
  // this option pays out USDC specifically (not a generic crypto icon).
  crypto: (
    <img
      src="data:image/png;base64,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"
      alt="USDC"
      width={22}
      height={22}
      style={{ display: 'block' }}
    />
  ),
}

function suggestProviderIds(country: string): string[] {
  // Confirmed directly against Stripe's own supported-country list
  // (stripe.com/global) — Brazil, Mexico, and the UAE are all genuinely
  // Stripe-supported, same as the rest of this bucket, but were
  // previously falling into the generic catch-all below instead. Thailand
  // confirmed the same way. Taiwan and South Korea were NOT on that
  // official list despite showing up in some PayPal/Stripe marketing
  // material — that material conflates "we can charge your customers
  // there" with "you can register a payout account there," which are
  // different things; they use the generic default below instead.
  if (['US', 'CA', 'GB', 'EU', 'AU', 'NZ', 'JP', 'SG', 'HK', 'BR', 'MX', 'AE', 'TH'].includes(country)) return ['stripe', 'paypal', 'wise']
  if (['NG', 'KE', 'GH', 'ZA', 'TZ', 'UG', 'RW', 'CI', 'SN', 'CM', 'EG'].includes(country)) return ['flutterwave', 'chipper', 'remitly']
  // Central America — these 7 countries were missing from the picker
  // entirely (confirmed directly: a real reporter in Honduras had no
  // option to select her own country). The named-partner-bank evidence
  // here (Elektra-Banco Azteca, Banco Ficohsa, Banco Atlántida, Davivienda
  // in Honduras) was specifically about WorldRemit's consumer product --
  // WorldRemit was dropped after finding no real business/API payout
  // product for it at all, and that bank evidence hasn't been re-verified
  // for Remitly, so don't treat this as equally solid yet. Payoneer checks
  // out across multiple sources for this region independently of that.
  if (['GT', 'SV', 'HN', 'BZ', 'NI', 'CR', 'PA'].includes(country)) return ['remitly', 'payoneer', 'crypto']
  // Iraq — checked specifically after Jerry asked: PayPal doesn't
  // actually operate there (there's a real, active petition asking
  // PayPal to add it), and Wise appears to have the same gap. Payoneer
  // is confirmed to support Iraqi banks directly, so it replaces both
  // here rather than Iraq silently falling into the generic default
  // below, which would have recommended two providers that don't work.
  if (country === 'IQ') return ['payoneer', 'crypto']
  // Lebanon — PayPal confirmed not supported there (two independent
  // sources agree directly, including PayPal's own stated country
  // count). No specific evidence against Wise for Lebanon, so leaving
  // that in rather than guessing a replacement with the same
  // uncertainty this whole check started from.
  if (country === 'LB') return ['wise', 'payoneer', 'crypto']
  // Maldives — researched specifically since both the usual defaults
  // have real, confirmed limitations here (not excluded, just flagged):
  // PayPal could only SEND to Maldives, not receive, until a local
  // telecom's mobile wallet got licensed for inward transfers in October
  // 2025 — and multiple reports describe that rollout as still
  // inconsistent. Wise's support depends heavily on which country the
  // transfer originates from (some corridors work, others are still
  // waitlisted). Crypto has no such limitation, so it's included
  // alongside both rather than in place of them.
  if (country === 'MV') return ['wise', 'paypal', 'payoneer', 'crypto']
  // China — confirmed directly: PayPal's own individual (non-business)
  // accounts in China cannot receive payments at all, only send, so it's
  // excluded rather than offered as a dead end. Wise works but is
  // meaningfully limited there (routes through Alipay, per-transfer caps,
  // no business accounts). Payoneer has the strongest evidence — eBay's
  // own developer docs name it as the only payout provider they support
  // for mainland China sellers. Crypto is deliberately left off too:
  // mainland China has banned cryptocurrency transactions domestically
  // since 2021, so recommending it here wouldn't just be unreliable, it'd
  // point someone toward something illegal under their own law.
  if (country === 'CN') return ['payoneer', 'wise']
  // Armenia and Azerbaijan — PayPal confirmed broken for both, same
  // "send only" problem as China's individual accounts: multiple
  // independent sources for each country agree users cannot receive or
  // withdraw PayPal funds there at all. Wise confirmed working for both
  // (explicit local bank account payouts in each country's own
  // currency — AMD, AZN). Payoneer has decent supporting evidence too,
  // including a specific local bank partnership in Armenia.
  if (['AM', 'AZ'].includes(country)) return ['wise', 'payoneer', 'crypto']
  // Full audit pass (2026-11-05): checked PayPal's own official developer
  // docs (the "Country and feature support" reference table) against
  // every country then sitting on the generic default below. 17 came
  // back genuinely fine (Argentina, Colombia, Chile, Peru, Ecuador,
  // Uruguay, Saudi Arabia, Qatar, Kuwait, Bahrain, Oman, Jordan, Turkey,
  // Israel, India, Indonesia, Philippines) — no change needed for those.
  // These 5 are NOT in PayPal's own eligible-countries table at all —
  // Payoneer is confirmed as a receive-capable alternative for all five.
  if (['BO', 'PY', 'GY', 'SR', 'UA'].includes(country)) return ['wise', 'payoneer', 'crypto']
  return ['wise', 'paypal', 'crypto']
}

export default function Payouts() {
  const tr = useUITranslation('payouts', PAYOUTS_STRINGS)
  const sb = createBrowserClient()
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [connecting, setConnecting] = useState<string | null>(null)
  const [acctInput, setAcctInput] = useState('')
  const [connectMsg, setConnectMsg] = useState('')
  const [amount, setAmount] = useState('')
  const [payoutMsg, setPayoutMsg] = useState('')
  const [payoutLoading, setPayoutLoading] = useState(false)
  const [showAllProviders, setShowAllProviders] = useState(false)
  const [settingCountry, setSettingCountry] = useState(false)
  const [editingCountry, setEditingCountry] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const res = await fetch('/api/payouts')
      const d = await res.json()
      setData(d)
    } catch {}
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  async function setCountry(country: string) {
    setSettingCountry(true)
    // Update the screen immediately rather than waiting on a save-then-
    // refetch round trip — if that persist step has any hiccup, the
    // provider list should still show right away instead of the page
    // just sitting there with nothing visible.
    setData((prev: any) => ({ ...prev, country }))
    try {
      const { data: { user } } = await sb.auth.getUser()
      if (!user) { setConnectMsg(tr.notSignedIn); return }
      const { error } = await sb.from('users').update({ country }).eq('id', user.id)
      if (error) setConnectMsg(`${tr.couldNotSaveCountry} ${error.message}`)
      else setEditingCountry(false)
    } catch (e: any) {
      setConnectMsg(`${tr.couldNotSaveCountry} ${e.message}`)
    } finally { setSettingCountry(false) }
  }

  async function connect(providerId: string) {
    setConnectMsg('')
    if (providerId === 'stripe') {
      const res = await fetch('/api/payouts', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'connect', provider: 'stripe' }),
      })
      const d = await res.json()
      if (d.onboarding_url) { window.location.href = d.onboarding_url; return }
      setConnectMsg(d.error || 'Could not start Stripe onboarding')
      return
    }
    setConnecting(providerId)
    setAcctInput('')
  }

  async function saveConnect(providerId: string) {
    if (!acctInput.trim()) return
    setConnectMsg('')
    try {
      const res = await fetch('/api/payouts', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'connect', provider: providerId,
          account_details: { account_id: acctInput.trim(), email: acctInput.trim(), wallet_address: acctInput.trim() },
        }),
      })
      const d = await res.json()
      if (!res.ok) { setConnectMsg(d.error || tr.couldNotConnect); return }
      setConnecting(null)
      await load()
    } catch (e: any) { setConnectMsg(e.message) }
  }

  async function requestPayout() {
    setPayoutMsg(''); setPayoutLoading(true)
    try {
      const res = await fetch('/api/payouts', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'payout', amount: Number(amount) }),
      })
      const d = await res.json()
      if (!res.ok) setPayoutMsg(d.error || tr.payoutRequestFailed)
      else if (d.status === 'pending_review') setPayoutMsg(d.message)
      else if (d.status === 'delayed') { setPayoutMsg(tr.payoutDelayed); await load() }
      else { setPayoutMsg(`✓ $${d.amount} ${tr.sentTo} ${d.provider}`); setAmount(''); await load() }
    } catch (e: any) { setPayoutMsg(e.message) }
    setPayoutLoading(false)
  }

  if (loading) return (<div className="page"><Top /><div className="container"><p style={{ color: '#999', textAlign: 'center', padding: 40 }}>{tr.loading}</p></div></div>)

  const providers = data?.availableProviders || []
  const connectedProvider = data?.provider
  const country = data?.country
  const suggestedIds = country ? suggestProviderIds(country) : []
  const suggested = providers.filter((p: any) => suggestedIds.includes(p.id))
  const others = providers.filter((p: any) => !suggestedIds.includes(p.id))
  // Fall back to showing everything if the "recommended for this country"
  // filter would otherwise leave nothing on screen — better to show all 8
  // than to show zero.
  const providersToShow = country && !showAllProviders && suggested.length > 0 ? suggested : providers

  return (
    <div className="page"><Top />
      <div className="container">
        <a href="/settings" style={{ fontSize: 13, color: '#0a8fe8', marginBottom: 16, display: 'block' }}>{tr.backToSettings}</a>
        <h1 style={{ fontSize: 20, fontWeight: 600, marginBottom: 4 }}>{tr.pageTitle}</h1>
        <p style={{ fontSize: 13, color: '#666', marginBottom: 16 }}>{tr.pageSubtitle}</p>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, marginBottom: 16 }}>
          {[
            { l: tr.balAvailable, v: data?.balance?.available ?? 0, c: '#22C55E' },
            { l: tr.balPending, v: data?.balance?.pending ?? 0, c: '#CA8A04' },
            { l: tr.balTotal, v: data?.balance?.total ?? 0, c: '#1a1a1a' },
          ].map(b => (
            <div key={b.l} className="card"><div style={{ fontSize: 11, color: '#666', marginBottom: 4 }}>{b.l}</div><div style={{ fontSize: 24, fontWeight: 700, color: b.c }}>${Number(b.v).toFixed(2)}</div></div>
          ))}
        </div>

        {connectedProvider && (
          <div className="card" style={{ marginBottom: 24 }}>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}>{tr.requestWithdrawal}</div>
            {payoutMsg && <div style={{ fontSize: 12, marginBottom: 10, color: payoutMsg.startsWith('✓') ? '#065F46' : '#DC2626' }}>{payoutMsg}</div>}
            <div style={{ display: 'flex', gap: 8 }}>
              <input value={amount} onChange={e => setAmount(e.target.value.replace(/-/g, ''))} placeholder={tr.amountPlaceholder} type="number" min="0" step="0.01" style={{ flex: 1, padding: '10px 12px', borderRadius: 8, border: '1px solid #ddd', fontSize: 13, fontFamily: 'inherit' }} />
              <button onClick={requestPayout} disabled={payoutLoading || !amount || Number(amount) <= 0} className="btn btn-primary" style={{ opacity: (payoutLoading || !amount) ? 0.5 : 1 }}>
                {payoutLoading ? tr.sending : `${tr.withdrawVia} ${connectedProvider}`}
              </button>
            </div>
          </div>
        )}

        {(!country || editingCountry) && (
          <div className="card" style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>{tr.whereLocated}</div>
            <div style={{ fontSize: 11, color: '#666', marginBottom: 10 }}>{tr.whereLocatedHelp}</div>
            <select onChange={e => e.target.value && setCountry(e.target.value)} disabled={settingCountry} defaultValue={country || ''} style={{ width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid #ddd', fontSize: 13, fontFamily: 'inherit' }}>
              <option value="" disabled>{tr.selectCountry}</option>
              {COUNTRIES.map(c => <option key={c.code} value={c.code}>{c.label}</option>)}
            </select>
            {editingCountry && (
              <span onClick={() => setEditingCountry(false)} style={{ fontSize: 12, color: '#666', cursor: 'pointer', display: 'inline-block', marginTop: 8 }}>{tr.cancel}</span>
            )}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div style={{ fontSize: 15, fontWeight: 600 }}>{country && !showAllProviders ? tr.recommendedForYou : tr.payoutProviders}</div>
          <div style={{ display: 'flex', gap: 12 }}>
            {country && !editingCountry && (
              <span onClick={() => setEditingCountry(true)} style={{ fontSize: 12, color: '#0a8fe8', cursor: 'pointer' }}>
                {COUNTRIES.find(c => c.code === country)?.label || country} · {tr.change}
              </span>
            )}
            {country && suggested.length > 0 && others.length > 0 && (
              <span onClick={() => setShowAllProviders(s => !s)} style={{ fontSize: 12, color: '#0a8fe8', cursor: 'pointer' }}>{showAllProviders ? tr.showRecommendedOnly : tr.showAllMethods}</span>
            )}
          </div>
        </div>
        {connectMsg && <div style={{ fontSize: 12, color: '#DC2626', marginBottom: 10 }}>{connectMsg}</div>}
        {providersToShow.map((p: any) => (
          <div key={p.id} className="card">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span style={{ fontSize: 28, width: 36, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{PROVIDER_LOGOS[p.id] || p.icon}</span>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 15, fontWeight: 600 }}>{p.name}</div>
                <div style={{ fontSize: 11, color: '#666' }}>{p.description}</div>
              </div>
              {connectedProvider === p.id
                ? <span style={{ fontSize: 12, fontWeight: 600, color: '#22C55E' }}>{tr.connected}</span>
                : <button onClick={() => connect(p.id)} className="btn btn-outline">{tr.connect}</button>}
            </div>
            {connecting === p.id && (
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <input value={acctInput} onChange={e => setAcctInput(e.target.value)} placeholder={tr.acctPlaceholder} style={{ flex: 1, padding: '8px 10px', borderRadius: 8, border: '1px solid #ddd', fontSize: 12, fontFamily: 'inherit' }} />
                <button onClick={() => saveConnect(p.id)} className="btn btn-primary btn-sm">{tr.save}</button>
              </div>
            )}
          </div>
        ))}

        {data?.payouts?.length > 0 && (
          <>
            <div style={{ fontSize: 15, fontWeight: 600, margin: '20px 0 10px' }}>{tr.recentPayouts}</div>
            {data.payouts.map((p: any) => (
              <div key={p.id} className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>${Number(p.amount).toFixed(2)} via {p.provider}</div>
                  <div style={{ fontSize: 11, color: '#999' }}>{new Date(p.created_at).toLocaleDateString()}</div>
                </div>
                <span style={{ fontSize: 11, fontWeight: 600, color: p.status === 'completed' ? '#22C55E' : p.status === 'failed' ? '#DC2626' : '#CA8A04' }}>{p.status === 'delayed' ? tr.payoutDelayed : p.status}</span>
              </div>
            ))}
          </>
        )}

        <div style={{ fontSize: 11, color: '#999', textAlign: 'center', marginTop: 12 }}>{tr.ofacNote}</div>
      </div>
    </div>
  )
}
