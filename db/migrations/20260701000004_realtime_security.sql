-- =============================================================================
-- token tool — Tier 1 (revised): Realtime + Security
-- Migration 4/4: realtime publication, replica identity, Row Level Security
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Realtime replication (Supabase idiom for "real-time replication triggers")
--   readings is the live feed the dials subscribe to; the rest stream config
--   changes so the UI restructures without a refresh.
-- -----------------------------------------------------------------------------
alter table readings          replica identity full;
alter table limit_buckets     replica identity full;
alter table tools             replica identity full;
alter table transactions      replica identity full;
alter table ingestion_sources replica identity full;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table readings;
    alter publication supabase_realtime add table limit_buckets;
    alter publication supabase_realtime add table tools;
    alter publication supabase_realtime add table transactions;
    alter publication supabase_realtime add table ingestion_sources;
  else
    create publication supabase_realtime
      for table readings, limit_buckets, tools, transactions, ingestion_sources;
  end if;
exception
  when duplicate_object then null;
end;
$$;

-- =============================================================================
-- Row Level Security
--   The catalog is shared, read-only reference data (any signed-in user can
--   read the presets). Everything the user creates is owned by user_id and
--   scoped to auth.uid(). service_role bypasses RLS (used by seeds / trusted
--   server ingestion). See migration 4 of the prior design for the full auth
--   discussion; the Tier 2 extension should send the user's JWT, never the
--   service_role key.
-- =============================================================================

-- Ownership columns on user data.
alter table projects          add column user_id uuid references auth.users(id) default auth.uid();
alter table tools             add column user_id uuid references auth.users(id) default auth.uid();
alter table limit_buckets     add column user_id uuid references auth.users(id) default auth.uid();
alter table ingestion_sources add column user_id uuid references auth.users(id) default auth.uid();
alter table readings          add column user_id uuid references auth.users(id) default auth.uid();
alter table transactions      add column user_id uuid references auth.users(id) default auth.uid();

create index projects_user_idx          on projects (user_id);
create index tools_user_idx             on tools (user_id);
create index limit_buckets_user_idx     on limit_buckets (user_id);
create index ingestion_sources_user_idx on ingestion_sources (user_id);
create index readings_user_idx          on readings (user_id);
create index transactions_user_idx      on transactions (user_id);

-- Enable RLS.
alter table tool_catalog             enable row level security;
alter table catalog_bucket_templates enable row level security;
alter table projects          enable row level security;
alter table tools             enable row level security;
alter table limit_buckets     enable row level security;
alter table ingestion_sources enable row level security;
alter table readings          enable row level security;
alter table transactions      enable row level security;

-- Shared catalog: readable by any authenticated user; only service_role writes.
create policy catalog_read on tool_catalog
  for select to authenticated using (true);
create policy catalog_templates_read on catalog_bucket_templates
  for select to authenticated using (true);

-- Owner-scoped policies on user data.
create policy projects_owner on projects
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy tools_owner on tools
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy limit_buckets_owner on limit_buckets
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy ingestion_sources_owner on ingestion_sources
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy readings_owner on readings
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy transactions_owner on transactions
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
