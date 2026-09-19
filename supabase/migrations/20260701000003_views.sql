-- =============================================================================
-- token tool — Tier 1 (revised): Views
-- Migration 3/4: bucket_status (the dial feed), tool_status, project_breakdown
-- =============================================================================
-- bucket_status is the read surface for the Tier 3 gauges. It unifies the three
-- feed shapes (snapshot remaining / snapshot used% / summed events), resolves
-- the reset instant (source-provided wins, else computed from a fixed cycle),
-- and derives the intent-aware alert:
--   * intent 'conserve' (prepaid $): alarm as you SPEND toward the cap.
--   * intent 'maximize' (rolling window): alarm when you're UNDER-using late in
--     the window and about to lose capacity (this is the #FF6A00 flash).
-- =============================================================================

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
    lr.measured_at as reading_at, lr.used_amount, lr.remaining_amount, lr.used_percent as reading_pct,
    lr.resets_at, lr.via, lr.confidence,
    f.cadence_seconds,
    coalesce(lr.resets_at, next_fixed_reset(b.anchor_at, b.reset_interval)) as reset_at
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
    when d.cadence_seconds is not null
         and now() - d.measured_at > (d.cadence_seconds * 3) * interval '1 second' then true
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
  end as alert_level
from derived d;

comment on view bucket_status is
  'Per-bucket live dial feed: remaining/used, used%, Central-time reset + countdown, pace, staleness, intent-aware alert.';

-- -----------------------------------------------------------------------------
-- tool_status — one row per tool, summarizing its buckets for a compact card
-- -----------------------------------------------------------------------------
create or replace view tool_status with (security_invoker = true) as
select
  t.id as tool_id,
  t.name as tool_name,
  t.provider,
  t.plan,
  t.is_active,
  count(bs.bucket_id)                          as bucket_count,
  min(bs.seconds_left)                         as soonest_reset_seconds,
  bool_or(bs.alert_level in ('critical','underutilized','depleted')) as has_alert,
  bool_or(bs.is_stale)                         as any_stale,
  max(bs.used_percent)                         as max_used_percent
from tools t
left join bucket_status bs on bs.tool_id = t.id
group by t.id, t.name, t.provider, t.plan, t.is_active;

comment on view tool_status is 'Per-tool rollup of its buckets: count, soonest reset, worst alert, staleness.';

-- -----------------------------------------------------------------------------
-- project_breakdown — spend per project across event-fed buckets
-- -----------------------------------------------------------------------------
create or replace view project_breakdown with (security_invoker = true) as
select
  p.id                             as project_id,
  p.name                           as project_name,
  p.vector,
  p.is_active,
  count(tr.id)                     as event_count,
  coalesce(sum(tr.total_cost), 0)  as total_spent,
  coalesce(sum(tr.total_cost) filter (where tr.asset_type = 'image'), 0) as spent_image,
  coalesce(sum(tr.total_cost) filter (where tr.asset_type = 'video'), 0) as spent_video,
  coalesce(sum(tr.total_cost) filter (where tr.asset_type = 'text'),  0) as spent_text,
  max(tr.occurred_at)              as last_activity_at,
  max(tr.occurred_at) at time zone 'America/Chicago' as last_activity_at_central
from projects p
left join transactions tr on tr.project_id = p.id
group by p.id, p.name, p.vector, p.is_active;

comment on view project_breakdown is 'Total spend per project (creative vector), split by asset type.';
