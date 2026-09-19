-- =============================================================================
-- Tokenburn — Migration 29: a rolled-over window shows its last read, not a blank
-- =============================================================================
-- THE BUG. Sean: "Claude keeps dropping out ... if it doesn't have readily
-- available information over a short period of time, it just doesn't show any
-- information. I would rather it show stale information than no information."
--
-- He was describing this, in bucket_status since migration 6 (2026-07-01):
--
--     case when lr.resets_at is null or lr.resets_at > now()
--          then lr.used_percent end as reading_pct
--
-- The instant a reading's window ends, the view stops surfacing its metrics.
-- The reading is still sitting in `readings` — the view just refuses to hand it
-- over. Downstream, headroom() returns null, the ring renders empty, and
-- alert_level reads 'no_data'.
--
-- It bites Claude hardest because Claude's headline dial is a FIVE-HOUR window
-- fed by a visit-driven scraper. Every five hours the window ends; if Sean has
-- not been on claude.ai since, the dial empties. Worse, migration 12 made
-- is_stale TOOL-level, so Claude's fresh weekly sibling vouches for the tool and
-- is_stale stays false — the dial is not even flagged. No number AND no reason.
--
-- THE FIX IS APPEND-ONLY, AND THAT IS THE POINT. The obvious fix — stop nulling
-- used_percent — would make every surface reading this view (Ultra, Value, the
-- compact tray) start drawing a dead window as though it were live. A weekly cap
-- frozen at 89% would keep shouting "nearly out" through a week that has already
-- reset. So the gated columns are left EXACTLY as they were, and three new ones
-- are appended:
--
--     reading_expired    the window ended and nothing has fed it since
--     last_used_percent  what the dial last actually read, surviving expiry
--     last_remaining     same, for balance-style buckets
--
-- measured_at was already ungated, so it dates the ghost for free. A surface
-- opts in deliberately and renders it dimmed and aged ("5% - from the window
-- that ended 2h ago"); one that does not opt in behaves exactly as before.
-- Nothing is invented: an expired window is never assumed to have reset to zero,
-- because no reader measured that.
--
-- Column ORDER is unchanged and the additions are at the tail (the compatibility
-- rule stated in migration 12's header). Idempotent: create or replace only.
-- =============================================================================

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
    b.low_balance_threshold,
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
      case when allotment is not null and remaining_amount is not null then allotment - remaining_amount end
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
           then round((1 - r.remaining / r.allotment) * 100, 2) end
    ) as used_percent,
    coalesce(
      r.last_reading_pct,
      case when r.allotment > 0 and r.last_remaining is not null
           then round((1 - r.last_remaining / r.allotment) * 100, 2) end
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
  round(d.last_remaining, 4) as last_remaining
from derived d;
comment on view bucket_status is
  'Per-bucket live dial feed: remaining/used, used%, Central-time reset + countdown, pace, staleness, intent-aware alert incl. prepaid low-balance threshold. Reading selection is confidence-aware within the freshness horizon (measured > scraped > reconstructed > manual, newest within rank); if nothing is fresh, plain latest wins. is_stale is TOOL-level: it keys on the newest delivery across all the tool''s buckets (a fresh sibling vouches for the source); a never-fed bucket is stale on its own; manual entries never rot. Expired source windows still null the LIVE metrics and read as no_data; migration 29 appends reading_expired + last_used_percent + last_remaining so a surface can show what the dial last read, dated by measured_at, instead of a blank.';
