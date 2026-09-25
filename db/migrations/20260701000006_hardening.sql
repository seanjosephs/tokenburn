-- =============================================================================
-- token tool — Tier 1: Hardening
-- Migration 6: user_id NOT NULL, natural keys, prepaid low-balance threshold,
--              next_fixed_reset drift fix, bucket_status expired-window +
--              staleness fixes.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. user_id: NOT NULL so superuser/SQL-editor inserts can never create rows
--    that are invisible under RLS (NULL = auth.uid() is never true).
--    Pre-existing NULL rows: if exactly one auth user exists (the BYO
--    single-user norm), they are backfilled to that user. Otherwise the column
--    stays nullable for legacy rows and a NOT VALID check still blocks NEW
--    NULL rows — the migration never fails on an existing database.
-- -----------------------------------------------------------------------------
do $$
declare
  sole_user uuid;
  tbl text;
  n bigint;
begin
  if (select count(*) from auth.users) = 1 then
    select id into sole_user from auth.users;
  end if;

  foreach tbl in array array['projects','tools','limit_buckets','ingestion_sources',
                             'readings','transactions','tool_settings','outputs'] loop
    if sole_user is not null then
      execute format('update public.%I set user_id = $1 where user_id is null', tbl)
        using sole_user;
    end if;
    execute format('select count(*) from public.%I where user_id is null', tbl) into n;
    if n = 0 then
      execute format('alter table public.%I alter column user_id set not null', tbl);
    else
      execute format(
        'alter table public.%I add constraint %I check (user_id is not null) not valid',
        tbl, tbl || '_user_id_required');
      raise notice 'token tool: % rows in %.user_id are null and no single owner could be inferred (0 or 2+ auth users). Column left nullable; new rows still require user_id. Backfill manually, then: alter table % alter column user_id set not null;',
        n, tbl, tbl;
    end if;
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- 2. Natural keys — stop double instantiation from silently misrouting the
--    helper's slug::label bucket map.
--    * catalog_bucket_templates: pure preset data shipped by us, so duplicates
--      (from a partially-failed historical seed run) are deduped outright.
--    * tools / limit_buckets: user data is never deleted; if duplicates already
--      exist the constraint is skipped with a notice for manual resolution.
--    tools is keyed on (user_id, catalog_id, name), not just catalog_id: two
--    accounts of one product (work + personal ChatGPT) is real, and name is the
--    non-null display identity — a deliberate second account must be renamed,
--    while a double instantiate_tool (which copies the catalog name verbatim)
--    collides and errors.
-- -----------------------------------------------------------------------------
delete from catalog_bucket_templates a
  using catalog_bucket_templates b
  where a.catalog_id = b.catalog_id and a.label = b.label and a.ctid > b.ctid;
alter table catalog_bucket_templates
  add constraint catalog_bucket_templates_catalog_label_key unique (catalog_id, label);

do $$
begin
  begin
    alter table tools
      add constraint tools_user_catalog_name_key unique (user_id, catalog_id, name);
  exception when unique_violation then
    raise notice 'token tool: duplicate tools rows exist for the same (user_id, catalog_id, name); constraint skipped. Merge or rename the duplicates, then re-add tools_user_catalog_name_key.';
  end;
  begin
    alter table limit_buckets
      add constraint limit_buckets_tool_label_key unique (tool_id, label);
  exception when unique_violation then
    raise notice 'token tool: duplicate limit_buckets rows exist for the same (tool_id, label); constraint skipped. Merge the duplicates, then re-add limit_buckets_tool_label_key.';
  end;
end $$;

-- -----------------------------------------------------------------------------
-- 3. Prepaid low-balance threshold. warn_percent/critical_percent are
--    percent-of-cap and prepaid wallets ship with allotment null, so they could
--    never warn before hitting zero. Threshold is in BUCKET UNITS (usd,
--    credits, ...): remaining <= threshold -> 'warning',
--    remaining <= threshold/2 -> 'critical', remaining <= 0 -> 'depleted'.
--    Null threshold = old behavior (green until depleted).
-- -----------------------------------------------------------------------------
alter table limit_buckets
  add column low_balance_threshold numeric(16, 4)
  check (low_balance_threshold is null or low_balance_threshold > 0);
comment on column limit_buckets.low_balance_threshold is
  'Prepaid wallets: warning at remaining <= threshold (bucket units), critical at half. Null = only depleted-at-zero.';

alter table catalog_bucket_templates
  add column default_low_balance_threshold numeric(16, 4);
comment on column catalog_bucket_templates.default_low_balance_threshold is
  'Default low_balance_threshold copied by instantiate_tool (bucket units).';

-- $5 floor on USD prepaid wallets is defensible; credit-denominated wallets
-- vary too much per plan to default.
update catalog_bucket_templates
  set default_low_balance_threshold = 5
  where kind = 'prepaid_balance' and unit = 'usd'
    and default_low_balance_threshold is null;

-- instantiate_tool: copy the template threshold onto the new bucket.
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
       allotment, reset_interval, anchor_at, low_balance_threshold)
    values
      (new_tool_id, t.label, t.kind, t.reset_kind, t.intent, t.feed_style, t.unit,
       t.default_allotment, t.reset_interval, anchor, t.default_low_balance_threshold)
    returning id into new_bucket_id;

    insert into public.ingestion_sources (bucket_id, method, feasibility, locator)
    values (new_bucket_id, t.method, t.feasibility, t.source_locator);
  end loop;

  return new_tool_id;
end;
$$;

comment on function instantiate_tool(text, text) is
  'Create a tracked tool + its buckets + default ingestion sources from a catalog preset.';

-- -----------------------------------------------------------------------------
-- 4. next_fixed_reset: compute anchor + n*step directly instead of stepping.
--    Stepping clamps at every short month and never recovers (Jan 31 -> Feb 28
--    -> Mar 28 forever); anchor + n*'1 mon' clamps per-candidate from the
--    ORIGINAL anchor (Jan 31 -> Feb 28 -> Mar 31). Also O(1)-ish instead of one
--    loop iteration per elapsed period for old anchors.
--    NOTE: anchors are UTC-fixed instants; a fixed reset anchored to Central
--    midnight reads an hour shifted across DST (documented in supabase/README).
-- -----------------------------------------------------------------------------
create or replace function next_fixed_reset(p_anchor timestamptz, p_step interval)
returns timestamptz language plpgsql stable
set search_path = '' as $$
declare
  n bigint;
  r timestamptz;
begin
  if p_anchor is null or p_step is null then
    return null;
  end if;
  if p_step <= interval '0' then
    return p_anchor;
  end if;
  if p_anchor > now() then
    return p_anchor;
  end if;
  -- Estimate n from epoch seconds ('1 mon' counts as 30 days there), then
  -- correct by a few bounded iterations. Result: smallest anchor + n*step
  -- strictly after now(), n >= 0.
  n := greatest(
    floor(extract(epoch from (now() - p_anchor)) / extract(epoch from p_step))::bigint,
    0);
  r := p_anchor + n * p_step;
  while r <= now() loop
    n := n + 1;
    r := p_anchor + n * p_step;
  end loop;
  while n > 0 and p_anchor + (n - 1) * p_step > now() loop
    n := n - 1;
    r := p_anchor + n * p_step;
  end loop;
  return r;
end;
$$;

comment on function next_fixed_reset(timestamptz, interval) is
  'Next fixed-cycle reset strictly after now(), as anchor + n*step (calendar-correct, no month-end clamp drift). Anchors are UTC-fixed instants.';

-- -----------------------------------------------------------------------------
-- 5. bucket_status:
--    * A reading whose source-provided resets_at has already passed describes a
--      window that ENDED — its usage numbers are unknown-current. Previously it
--      clamped to seconds_left=0 / elapsed=1 and fired a false 'underutilized'
--      flash. Now: usage fields null (alert falls to 'no_data'), is_stale true,
--      and reset_at falls back to the computed fixed cycle (null for rolling).
--    * is_stale now works for buckets whose only source is disabled or absent
--      (manual dials): cadence falls back to 1 day, so 3x = stale after 3 days.
--    * conserve alert honors low_balance_threshold for prepaid wallets.
--    Column list/order preserved; low_balance_threshold appended at the end.
-- -----------------------------------------------------------------------------
create or replace view bucket_status with (security_invoker = true) as
with lr as (
  -- latest reading per bucket
  select distinct on (bucket_id) *
  from readings
  order by bucket_id, measured_at desc
),
freshness as (
  select bucket_id, min(cadence_seconds) as cadence_seconds
  from ingestion_sources
  where is_enabled
  group by bucket_id
),
base as (
  select
    b.id as bucket_id, b.tool_id, t.name as tool_name, t.provider, t.plan,
    b.label, b.kind, b.reset_kind, b.intent, b.feed_style, b.unit,
    b.allotment, b.reset_interval, b.warn_percent, b.critical_percent, b.is_active,
    b.low_balance_threshold,
    lr.measured_at as reading_at,
    -- reading_expired: the source told us when its window ends and that instant
    -- has passed — the reading no longer describes the current window.
    (lr.resets_at is not null and lr.resets_at <= now()) as reading_expired,
    case when lr.resets_at is null or lr.resets_at > now() then lr.used_amount      end as used_amount,
    case when lr.resets_at is null or lr.resets_at > now() then lr.remaining_amount end as remaining_amount,
    case when lr.resets_at is null or lr.resets_at > now() then lr.used_percent     end as reading_pct,
    lr.resets_at, lr.via, lr.confidence,
    f.cadence_seconds,
    -- an expired source resets_at never wins; fixed cycles fall back to the
    -- computed next reset, rolling windows to null (unknown until a new reading)
    coalesce(
      case when lr.resets_at > now() then lr.resets_at end,
      next_fixed_reset(b.anchor_at, b.reset_interval)
    ) as reset_at
  from limit_buckets b
  join tools t on t.id = b.tool_id
  left join lr on lr.bucket_id = b.id
  left join freshness f on f.bucket_id = b.id
),
withwindow as (
  select base.*,
    case when reset_at is not null and reset_interval is not null
         then reset_at - reset_interval end as window_start
  from base
),
withevents as (
  select w.*,
    case when feed_style = 'event' then (
      select coalesce(sum(tr.total_cost), 0)
      from transactions tr
      where tr.bucket_id = w.bucket_id
        and (w.window_start is null or tr.occurred_at >= w.window_start)
    ) end as event_sum,
    case when feed_style = 'event' then (
      select max(tr.occurred_at)
      from transactions tr
      where tr.bucket_id = w.bucket_id
        and (w.window_start is null or tr.occurred_at >= w.window_start)
    ) end as last_event_at
  from withwindow w
),
resolved as (
  select e.*,
    -- effective remaining
    case
      when feed_style = 'event'  and allotment is not null then allotment - coalesce(event_sum, 0)
      when remaining_amount is not null then remaining_amount
      when used_amount is not null   and allotment is not null then allotment - used_amount
      when reading_pct is not null   and allotment is not null then allotment * (1 - reading_pct / 100.0)
      else null
    end as remaining,
    -- unified used amount
    coalesce(
      used_amount,
      event_sum,
      case when allotment is not null and remaining_amount is not null then allotment - remaining_amount end
    ) as used,
    -- when we last learned anything about this bucket
    coalesce(reading_at, last_event_at) as measured_at,
    -- seconds left until reset
    case when reset_at is not null
         then greatest(extract(epoch from (reset_at - now()))::bigint, 0) end as seconds_left,
    -- fraction of the window elapsed, using the real (calendar-correct) window span
    case when window_start is not null and reset_at is not null and reset_at > window_start
         then least(greatest(
                extract(epoch from (now() - window_start))
                / extract(epoch from (reset_at - window_start)),
              0), 1)
    end as elapsed_frac
  from withevents e
),
derived as (
  select r.*,
    coalesce(
      r.reading_pct,
      case when r.allotment > 0 and r.remaining is not null
           then round((1 - r.remaining / r.allotment) * 100, 2) end
    ) as used_percent
  from resolved r
)
select
  d.bucket_id, d.tool_id, d.tool_name, d.provider, d.plan,
  d.label, d.kind, d.reset_kind, d.intent, d.feed_style, d.unit, d.is_active,
  d.allotment,
  round(d.remaining, 4) as remaining,
  round(d.used, 4)      as used,
  d.used_percent,
  d.reset_at,
  d.reset_at at time zone 'America/Chicago' as reset_at_central,
  d.seconds_left,
  round(d.elapsed_frac * 100, 1) as pct_window_elapsed,
  case when d.remaining > 0 and d.seconds_left > 0
       then round(d.remaining / (d.seconds_left / 3600.0), 4) end as pace_per_hour,
  d.measured_at,
  d.measured_at at time zone 'America/Chicago' as measured_at_central,
  d.via, d.confidence,
  case
    when d.measured_at is null then true
    when d.reading_expired then true
    when now() - d.measured_at
         > (coalesce(d.cadence_seconds, 86400) * 3) * interval '1 second' then true
    else false
  end as is_stale,
  -- intent-aware alert
  case
    when d.remaining is null and d.used_percent is null and d.used is null then 'no_data'
    when d.remaining is not null and d.remaining <= 0 and d.intent = 'conserve' then 'depleted'
    when d.remaining is not null and d.remaining <= 0 and d.intent = 'maximize' then 'exhausted'
    when d.intent = 'conserve' then
      case
        when d.used_percent >= d.critical_percent then 'critical'
        when d.kind = 'prepaid_balance' and d.low_balance_threshold is not null
             and d.remaining is not null
             and d.remaining <= d.low_balance_threshold / 2 then 'critical'
        when d.kind = 'prepaid_balance' and d.low_balance_threshold is not null
             and d.remaining is not null
             and d.remaining <= d.low_balance_threshold then 'warning'
        when d.used_percent >= d.warn_percent     then 'warning'
        else 'ok'
      end
    when d.intent = 'maximize' then
      -- under-utilization: late in the window but usage is lagging the clock
      case
        when d.elapsed_frac is not null and d.used_percent is not null
             and d.elapsed_frac * 100 >= d.critical_percent
             and d.used_percent < d.elapsed_frac * 100 then 'underutilized'
        when d.elapsed_frac is not null and d.used_percent is not null
             and d.elapsed_frac * 100 >= d.warn_percent
             and d.used_percent < d.elapsed_frac * 100 then 'warning'
        else 'ok'
      end
    else 'ok'
  end as alert_level,
  d.low_balance_threshold
from derived d;

comment on view bucket_status is
  'Per-bucket live dial feed: remaining/used, used%, Central-time reset + countdown, pace, staleness (expired source windows read as stale/no_data), intent-aware alert incl. prepaid low-balance threshold.';
