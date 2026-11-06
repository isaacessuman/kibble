-- The store's one table, as on the Kibble project (6 Nov 2026). Run in a new project's SQL editor before
-- scripts/store-backup.mjs restore. RLS on with no policies: only the service key (the server) reads or writes.
create table if not exists public.docs (
  key text primary key,
  kind text not null,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
create index if not exists docs_kind_updated_idx on public.docs (kind, updated_at desc);
alter table public.docs enable row level security;
