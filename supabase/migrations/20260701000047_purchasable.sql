-- =============================================================================
-- Tokenburn — Migration 47: an explicit `purchasable` flag  [TT-056]
-- =============================================================================
-- The Credits drawer must offer "Add Credits" only for pools you can actually
-- top up with money. Some pools cannot be funded: Google Flow's monthly credits
-- are bundled in Google AI Pro, and percent-based rate-limit windows are not for
-- sale. `purchasable` is per-bucket and per-template, additive, and defaults to a
-- safe false. Measured trues (read off the live services on 2026-08-31):
--     Claude Code · usage credits (usd)    YES  (Max overage credits, bought)
--     Agent Opus  · credits                YES  (credit packs, bought)
--     HeyGen      · credits                YES  (credits, bought)
--     Google Flow · monthly credits        NO   (bundled in Google AI Pro)
--     percent windows (5h / weekly / ...)  NO   (rate limits, not for sale)
--
-- ADDITIVE: the currently-installed dashboard never selects or writes this
-- column, so adding it is invisible to it. NOTE: local apply runs migrations
-- BEFORE seed.sql, so on a fresh store these UPDATEs hit empty tables; seed.sql
-- carries the same catalog backfill for that case (existing stores skip seed via
-- its sentinel and are corrected here).
-- =============================================================================

-- ---- 1. the columns ---------------------------------------------------------
alter table catalog_bucket_templates
  add column purchasable boolean not null default false;
comment on column catalog_bucket_templates.purchasable is
  'Can this pool be topped up with money? Copied to limit_buckets by instantiate_tool. Default false; true only where a real money top-up path exists.';

alter table limit_buckets
  add column purchasable boolean not null default false;
comment on column limit_buckets.purchasable is
  'Can this pool be topped up with money? Gates the Credits drawer Add-Credits control for the tool.';

-- ---- 2. instantiate_tool copies the template flag onto new buckets ----------
-- Verbatim from migration 6 with one added column (purchasable) in the INSERT.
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

    insert into public.ingestion_sources (bucket_id, method, feasibility, locator)
    values (new_bucket_id, t.method, t.feasibility, t.source_locator);
  end loop;

  return new_tool_id;
end;
$$;

comment on function instantiate_tool(text, text) is
  'Create a tracked tool + its buckets + default ingestion sources from a catalog preset.';

-- ---- 3. backfill the catalog presets (future instantiations inherit these) --
update catalog_bucket_templates t
   set purchasable = true
  from tool_catalog c
 where t.catalog_id = c.id
   and (
        (c.slug = 'claude-code' and t.label = 'usage credits')  -- usd overage pool; the percent windows stay false
     or  c.slug = 'heygen'                                       -- single 'credits' prepaid pool
     or  c.slug = 'agent-opus'                                   -- daily + annual credit pools
   );

-- ---- 4. backfill the already-instantiated live buckets ----------------------
update limit_buckets b
   set purchasable = true,
       updated_at  = now()
  from tools t
  join tool_catalog c on c.id = t.catalog_id
 where b.tool_id = t.id
   and (
        (c.slug = 'claude-code' and b.label = 'usage credits')
     or  c.slug = 'heygen'
     or  c.slug = 'agent-opus'
   );
