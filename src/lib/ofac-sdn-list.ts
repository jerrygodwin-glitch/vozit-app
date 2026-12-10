// @ts-nocheck
// Mirrors the US Treasury's public SDN (Specially Designated Nationals)
// list into our own database so sanctions screening can run as a free,
// local fuzzy-name search (see ofac-screening.ts) instead of a paid API
// call against the same public data. Refreshed on a schedule by
// src/app/api/cron/refresh-sdn-list/route.ts.

// Official government export -- the real, current URL as of 2026-12
// (Treasury retired the old treasury.gov/ofac/downloads FTP-era links).
// Columns (no header row): ent_num, SDN_Name, SDN_Type, Program, Title,
// Call_Sign, Vess_type, Tonnage, GRT, Vess_flag, Vess_owner, Remarks.
const SDN_CSV_URL = 'https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.CSV'

// Real list runs ~19,000+ rows. A parse producing far fewer means the
// download or parse broke, not that the list shrank -- treat it as a
// failure rather than letting a bad refresh gut the table.
const MIN_EXPECTED_ROWS = 10000

function cleanField(v?: string): string | null {
  const t = v?.trim()
  return !t || t === '-0-' ? null : t
}

// Minimal, dependency-free CSV parser. Handles quoted fields (with
// embedded commas and doubled "" escapes) and embedded newlines inside
// quotes, which a naive line-split would break on.
function parseCsv(content: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false

  for (let i = 0; i < content.length; i++) {
    const c = content[i]
    if (inQuotes) {
      if (c === '"') {
        if (content[i + 1] === '"') { field += '"'; i++ }
        else inQuotes = false
      } else {
        field += c
      }
    } else if (c === '"') {
      inQuotes = true
    } else if (c === ',') {
      row.push(field); field = ''
    } else if (c === '\r') {
      // skip
    } else if (c === '\n') {
      row.push(field); rows.push(row); row = []; field = ''
    } else {
      field += c
    }
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row) }
  return rows
}

// Downloads the current SDN list and upserts it into ofac_sdn_entries.
// Safe-failure design: every write is an upsert (never a blind delete
// first), and stale rows are only cleaned up *after* every batch of the
// new list has been written successfully. If the download, parse, or any
// batch write fails, we throw before touching anything further -- the
// existing (slightly stale) data is left intact rather than wiped.
export async function refreshSdnList(supabase: any): Promise<{ count: number }> {
  const startedAt = new Date().toISOString()

  const res = await fetch(SDN_CSV_URL, { redirect: 'follow', signal: AbortSignal.timeout(60000) })
  if (!res.ok) throw new Error(`OFAC SDN list download failed: HTTP ${res.status}`)
  const text = await res.text()

  const rows = parseCsv(text)
  const entries = rows
    .map(r => ({
      ent_num: Number(r[0]?.trim()),
      name: r[1]?.trim() || '',
      sdn_type: cleanField(r[2]),
      program: cleanField(r[3]),
      remarks: cleanField(r[11]),
      updated_at: startedAt,
    }))
    .filter(e => Number.isFinite(e.ent_num) && e.name)

  if (entries.length < MIN_EXPECTED_ROWS) {
    throw new Error(
      `OFAC SDN list parse produced only ${entries.length} rows (expected ${MIN_EXPECTED_ROWS}+) -- aborting refresh without touching existing data.`
    )
  }

  const BATCH = 1000
  for (let i = 0; i < entries.length; i += BATCH) {
    const { error } = await supabase
      .from('ofac_sdn_entries')
      .upsert(entries.slice(i, i + BATCH), { onConflict: 'ent_num' })
    if (error) throw new Error(`OFAC SDN list upsert failed at batch ${i}: ${error.message}`)
  }

  // Anything not touched by this run's upserts has dropped off the real
  // list (delisted, merged, etc.) -- safe to remove now that the full new
  // list is confirmed written.
  const { error: cleanupError } = await supabase
    .from('ofac_sdn_entries')
    .delete()
    .lt('updated_at', startedAt)
  if (cleanupError) throw new Error(`OFAC SDN list cleanup failed: ${cleanupError.message}`)

  return { count: entries.length }
}
