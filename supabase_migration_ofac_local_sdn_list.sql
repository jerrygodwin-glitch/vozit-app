-- Free, self-hosted OFAC sanctions screening: mirror the Treasury's own
-- public SDN list locally and fuzzy-match names against it with pg_trgm,
-- instead of paying a third-party vendor to look up the same public data.
-- See src/lib/ofac-sdn-list.ts (refresh) and src/lib/ofac-screening.ts (search).

create extension if not exists pg_trgm;

create table if not exists ofac_sdn_entries (
  ent_num bigint primary key,
  name text not null,
  sdn_type text,
  program text,
  remarks text,
  updated_at timestamptz not null default now()
);

create index if not exists ofac_sdn_entries_name_trgm_idx
  on ofac_sdn_entries using gin (name gin_trgm_ops);

-- Admin/service-role only — same convention as ofac_screenings. No app
-- user ever needs direct access to the sanctions list table.
alter table ofac_sdn_entries enable row level security;

-- Fuzzy name search used by screenSDN(). Kept as a DB function (rather
-- than a raw query via supabase-js) because pg_trgm's `%` operator needs
-- a session-level similarity threshold (set_limit) and is what lets the
-- GIN trigram index actually get used instead of a full table scan.
create or replace function search_sdn_list(search_name text, match_limit int default 5)
returns table(ent_num bigint, name text, sdn_type text, program text, score real)
language plpgsql
stable
set search_path = public
as $$
begin
  perform set_limit(0.3);
  return query
    select e.ent_num, e.name, e.sdn_type, e.program, similarity(e.name, search_name) as score
    from ofac_sdn_entries e
    where e.name % search_name
    order by score desc
    limit match_limit;
end;
$$;
