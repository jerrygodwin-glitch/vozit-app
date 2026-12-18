-- WhatsApp bot intake — second chat-based report submission channel,
-- mirrors the Telegram bot (see supabase_migration_telegram_bot.sql).
-- reports.submission_channel already allows 'whatsapp' (added by that
-- earlier migration's CHECK constraint), so nothing to change there.
--
-- Applied directly to the live DB via Supabase MCP on 2026-12-18; kept here
-- as a record, same convention as the other supabase_migration_*.sql files
-- in this repo.

alter table public.users
  add column if not exists whatsapp_id text unique,
  add column if not exists whatsapp_language text;

-- Per-conversation state for the stateless WhatsApp webhook, keyed by the
-- reporter's WhatsApp number (wa_id) instead of a Telegram chat_id.
create table if not exists public.whatsapp_sessions (
  wa_id text primary key,
  step text,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.whatsapp_sessions enable row level security;
-- Service-role only (createAdminClient()) — same reasoning as
-- telegram_sessions: no end-user session tied to a wa_id for RLS to check.
