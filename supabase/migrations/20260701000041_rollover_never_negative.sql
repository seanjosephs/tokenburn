-- -----------------------------------------------------------------------------
-- Migration 41: a rollover pool must never read as negative usage.
--
-- bucket_status computed usage as `allotment - remaining` and percent as
-- `(1 - remaining/allotment) * 100`, both of which assume the balance can never
-- exceed one month's grant. That is false for any bucket with rollover = true.
-- Live data on 2026-08-24:
--
--   HeyGen · monthly credits   allotment 600   remaining 1188  ->  used -588, -98%
--   Google Flow · monthly      allotment 1000  remaining 1050  ->  used  -50,  -5%
--
-- A dial reading -98% is worse than no dial. Both figures are now floored at
-- zero: holding more than a full grant means none of this cycle's grant has been
-- consumed, which is the honest reading of a surplus.
--
-- Deliberately NOT done here: inventing a denominator. For a pool that
-- accumulates, "percent of the monthly grant" is the wrong question — the useful
-- figures are the balance itself and months of runway (1788 / 600 = ~3 months).
-- `rollover` is now projected on the view so a surface can make that choice; the
-- choice itself is not baked into the data.
-- -----------------------------------------------------------------------------

create or replace view bucket_status with (security_invoker = true) as
with freshness as (
  select bucket_id, min(cadence_seconds) as cadence_seconds
  from ingestion_sources
  where is_enabled
  group by bucket_id
),
lr as (
  -- best current reading per bucket (confidence-aware within freshness):
  -- in-horizon rows sort before out-of-horizon rows, then by confidence rank,
  -- then newest (created_at/id = deterministic tiebreak, matching migration
  -- 7's reading_deltas ordering). If nothing is in the horizon every rank is
  -- null and the sort degrades to plain latest-wins.
  -- in_horizon keys on created_at (delivered lately), NOT measured_at: a
  -- dormant source's heartbeat row is fresh evidence its old reading still
  -- stands, so it must keep that reading in the confidence-ranked branch.
  select distinct on (bucket_id) *
  from (
    select r.*,
      (now() - r.created_at
         <= (coalesce(f.cadence_seconds, 86400) * 3) * interval '1 second') as in_horizon
    from readings r
    left join freshness f on f.bucket_id = r.bucket_id
  ) rf
  order by bucket_id,
    in_horizon desc,
    case when in_horizon then confidence_rank(confidence) end asc,
    measured_at desc, created_at desc, id
),
base as (
  select
    b.id as bucket_id, b.tool_id, t.name as tool_name, t.provider, t.plan,
    b.label, b.kind, b.reset_kind, b.intent, b.feed_style, b.unit,
    b.allotment, b.reset_interval, b.warn_percent, b.critical_percent, b.is_active,
    b.low_balance_threshold, b.rollover,
    lr.measured_at as reading_at,
    -- when the pipeline last DELIVERED this reading — the staleness input
    lr.created_at as reading_created_at,
    -- reading_expired: the source told us when its window ends and that instant
    -- has passed — the reading no longer describes the current window.
    (lr.resets_at is not null and lr.resets_at <= now()) as reading_expired,
    case when lr.resets_at is null or lr.resets_at > now() then lr.used_amount      end as used_amount,
    case when lr.resets_at is null or lr.resets_at > now() then lr.remaining_amount end as remaining_amount,
    case when lr.resets_at is null or lr.resets_at > now() then lr.used_percent     end as reading_pct,
    -- SAME three values, UNGATED by expiry (migration 29). The gated columns above
    -- stay exactly as they were so no existing surface silently starts rendering a
    -- dead window as live; these are the opt-in "what did it last actually say".
    lr.used_amount      as last_used_amount,
    lr.remaining_amount as last_remaining_amount,
    lr.used_percent     as last_reading_pct,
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
    -- last-known remaining, derived exactly like `remaining` above but from the
    -- ungated reading, so an expired window still reports the number it held.
    case
      when feed_style = 'event'  and allotment is not null then allotment - coalesce(event_sum, 0)
      when last_remaining_amount is not null then last_remaining_amount
      when last_used_amount is not null   and allotment is not null then allotment - last_used_amount
      when last_reading_pct is not null   and allotment is not null then allotment * (1 - last_reading_pct / 100.0)
      else null
    end as last_remaining,
    -- unified used amount
    coalesce(
      used_amount,
      event_sum,
      case when allotment is not null and remaining_amount is not null
           then greatest(0, allotment - remaining_amount) end
    ) as used,
    -- when we last learned anything about this bucket (observation time, for display)
    coalesce(reading_at, last_event_at) as measured_at,
    -- when the pipeline last checked: reading delivery, or the event itself
    coalesce(reading_created_at, last_event_at) as checked_at,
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
           then greatest(0, round((1 - r.remaining / r.allotment) * 100, 2)) end
    ) as used_percent,
    coalesce(
      r.last_reading_pct,
      case when r.allotment > 0 and r.last_remaining is not null
           then greatest(0, round((1 - r.last_remaining / r.allotment) * 100, 2)) end
    ) as last_used_percent,
    -- when the pipeline last checked THE TOOL: a fresh delivery on any sibling
    -- bucket vouches for the source (one reader feeds every window it can see)
    max(coalesce(r.reading_created_at, r.last_event_at))
      over (partition by r.tool_id) as tool_checked_at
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
  -- stale = nobody CHECKED this TOOL lately. Per-bucket only when the bucket
  -- has never delivered at all; manual declarations never rot.
  case
    when d.checked_at is null then true
    when d.confidence = 'manual' then false
    when now() - d.tool_checked_at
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
  d.low_balance_threshold,
  -- ---- migration 29 additions, appended so column order stays stable ----
  -- the source told us its window ended and that instant has passed
  coalesce(d.reading_expired, false) as reading_expired,
  -- what the dial last actually read, surviving expiry. Pair with measured_at
  -- (already ungated) to render "5% \u00b7 from the window that ended 2h ago".
  d.last_used_percent,
  round(d.last_remaining, 4) as last_remaining,
  -- ---- migration 41, appended for the same reason ----
  -- true when this pool accumulates instead of resetting, so a surface can stop
  -- framing it as "percent of a monthly grant" and show runway instead.
  coalesce(d.rollover, false) as rollover
from derived d;
comment on view bucket_status is
  'Per-bucket live dial feed: remaining/used, used%, Central-time reset + countdown, pace, staleness, intent-aware alert incl. prepaid low-balance threshold. Reading selection is confidence-aware within the freshness horizon (measured > scraped > reconstructed > manual, newest within rank); if nothing is fresh, plain latest wins. is_stale is TOOL-level: it keys on the newest delivery across all the tool''s buckets (a fresh sibling vouches for the source); a never-fed bucket is stale on its own; manual entries never rot. Expired source windows still null the LIVE metrics and read as no_data; migration 29 appends reading_expired + last_used_percent + last_remaining so a surface can show what the dial last read, dated by measured_at, instead of a blank. migration 41 floors used and used_percent at zero — a rollover pool holding more than one grant has consumed none of it — and projects rollover so a surface can choose runway over percent.';
