-- =============================================================================
-- Migration 57: a new tool's staleness horizon comes from the catalog. [TT-090]
--
-- bucket_status marks a tool stale after 3x its sources' cadence_seconds. The
-- column defaults to 300 and instantiate_tool never set it, so every tool added
-- to a store got a 15-minute horizon whatever feeds it. Migration 30 raised the
-- page-fed sources that existed when it ran to 3600, and tried to do the same
-- for future ones through a table (ingestion_source_presets) that has never
-- existed, so that half was inert. On a store created after it, Gemini, Flow
-- and HeyGen read stale for most of every hour between hourly visits.
--
-- The rule, now in one place:
--   * a template may state its own cadence_seconds;
--   * otherwise a browser_extension source gets 3600 (the wake is hourly, so
--     the horizon is three hours) and everything else gets 300.
-- Claude Code's templates are still declared browser_extension, but the helper
-- has fed them every five minutes since TT-073, so they state 300: a stopped
-- helper shows stale after 15 minutes, not three hours.
--
-- Idempotent. seed.sql carries the fresh-store companion for the Claude Code
-- override, because migrations apply before seed.
-- =============================================================================

alter table catalog_bucket_templates
  add column if not exists cadence_seconds integer
  check (cadence_seconds is null or cadence_seconds > 0);

comment on column catalog_bucket_templates.cadence_seconds is
  'How often this source is expected to report, in seconds. Null = by method: browser_extension 3600, anything else 300. A tool reads stale after 3x this.';

create or replace function source_cadence_seconds(p_stated integer, p_method ingest_method)
returns integer language sql immutable
set search_path = '' as $$
  select coalesce(p_stated,
                  case when p_method = 'browser_extension'::public.ingest_method then 3600 else 300 end);
$$;

update catalog_bucket_templates t
   set cadence_seconds = 300
  from tool_catalog c
 where t.catalog_id = c.id
   and c.slug = 'claude-code'
   and t.cadence_seconds is distinct from 300;

create or replace function instantiate_tool(p_slug text, p_plan text default null)
returns uuid language plpgsql
set search_path = '' as $$
declare
  c    public.tool_catalog;
  t    public.catalog_bucket_templates;
  new_tool_id uuid;
  new_bucket_id uuid;
  anchor timestamptz;
begin
  select * into c from public.tool_catalog where slug = p_slug;
  if not found then
    raise exception 'tool_catalog slug % not found', p_slug;
  end if;

  insert into public.tools (catalog_id, name, provider, plan)
  values (c.id, c.name, c.provider, p_plan)
  returning id into new_tool_id;

  for t in select * from public.catalog_bucket_templates where catalog_id = c.id loop
    anchor := case when t.reset_kind = 'fixed'::public.reset_kind
                   then date_trunc('day', now()) else null end;

    insert into public.limit_buckets
      (tool_id, label, kind, reset_kind, intent, feed_style, unit,
       allotment, reset_interval, anchor_at, low_balance_threshold, purchasable)
    values
      (new_tool_id, t.label, t.kind, t.reset_kind, t.intent, t.feed_style, t.unit,
       t.default_allotment, t.reset_interval, anchor, t.default_low_balance_threshold, t.purchasable)
    returning id into new_bucket_id;

    insert into public.ingestion_sources (bucket_id, method, feasibility, locator, cadence_seconds)
    values (new_bucket_id, t.method, t.feasibility, t.source_locator,
            public.source_cadence_seconds(t.cadence_seconds, t.method));
  end loop;

  return new_tool_id;
end;
$$;

-- Sources that already exist, brought to the same rule. Only catalog tools:
-- a tool made with Add anything keeps the 86400 that migration 44 gave it.
update ingestion_sources s
   set cadence_seconds = source_cadence_seconds(t.cadence_seconds, s.method)
  from limit_buckets b
  join tools tl on tl.id = b.tool_id
  join catalog_bucket_templates t on t.catalog_id = tl.catalog_id and t.label = b.label
 where s.bucket_id = b.id
   and s.method <> 'manual'
   and s.cadence_seconds is distinct from source_cadence_seconds(t.cadence_seconds, s.method);
