-- Kibble diary: one JSON document per row. The contracts hold the hashes; this holds the text.
-- Run once in the Supabase SQL editor. The app talks to it with the service role key only,
-- so row level security stays on with no public policies: browsers can never read it directly.

create table if not exists public.docs (
  key        text primary key,            -- pet-2, duel-1, job-1, job-brief-<sha256>
  kind       text not null check (kind in ('pet', 'duel', 'job', 'brief', 'talk', 'misc')),
  data       jsonb not null,
  updated_at timestamptz not null default now()
);

create index if not exists docs_kind_updated_idx on public.docs (kind, updated_at desc);

alter table public.docs enable row level security;
-- no policies on purpose: only the service role (server side) can read or write
-- prefix lookups (listPrefix, key LIKE 'misc-…%'): the database's collation isn't C, so the primary key can't serve them (7 Nov scan)
create index if not exists docs_key_prefix_idx on public.docs (key text_pattern_ops);
