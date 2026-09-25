-- =============================================================================
-- token tool — Tier 1 (revised): Logic
-- Migration 2/4: updated_at automation, reset math, catalog instantiation
-- =============================================================================

-- -----------------------------------------------------------------------------
-- updated_at automation
-- -----------------------------------------------------------------------------
create or replace function set_updated_at()
returns trigger language plpgsql
set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger tools_set_updated_at
  before update on tools for each row execute function set_updated_at();
create trigger projects_set_updated_at
  before update on projects for each row execute function set_updated_at();
create trigger limit_buckets_set_updated_at
  before update on limit_buckets for each row execute function set_updated_at();

-- -----------------------------------------------------------------------------
-- next_fixed_reset(anchor, step)
--   For reset_kind = 'fixed': advance the anchor by `step` until it lands in the
--   future. Uses true interval arithmetic, so '1 mon' is a calendar month, not
--   30 days. Returns null if either argument is null.
-- -----------------------------------------------------------------------------
create or replace function next_fixed_reset(p_anchor timestamptz, p_step interval)
returns timestamptz language plpgsql stable
set search_path = '' as $$
declare
  r timestamptz := p_anchor;
begin
  if p_anchor is null or p_step is null then
    return null;
  end if;
  -- guard against a zero/negative step causing an infinite loop
  if p_step <= interval '0' then
    return p_anchor;
  end if;
  while r <= now() loop
    r := r + p_step;
  end loop;
  return r;
end;
$$;

comment on function next_fixed_reset(timestamptz, interval) is
  'Next fixed-cycle reset instant at/after now (calendar-correct interval stepping).';

-- -----------------------------------------------------------------------------
-- instantiate_tool(catalog_slug, plan)
--   Convenience: create a tracked tool from a catalog entry, materializing its
--   bucket templates into limit_buckets + a default ingestion_source each.
--   For 'fixed' buckets the anchor defaults to the start of the current period
--   (caller can correct it afterward to the real billing anchor).
--   Returns the new tools.id.
-- -----------------------------------------------------------------------------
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
       allotment, reset_interval, anchor_at)
    values
      (new_tool_id, t.label, t.kind, t.reset_kind, t.intent, t.feed_style, t.unit,
       t.default_allotment, t.reset_interval, anchor)
    returning id into new_bucket_id;

    insert into public.ingestion_sources (bucket_id, method, feasibility, locator)
    values (new_bucket_id, t.method, t.feasibility, t.source_locator);
  end loop;

  return new_tool_id;
end;
$$;

comment on function instantiate_tool(text, text) is
  'Create a tracked tool + its buckets + default ingestion sources from a catalog preset.';
