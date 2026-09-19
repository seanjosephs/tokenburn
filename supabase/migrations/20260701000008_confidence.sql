-- =============================================================================
-- token tool — Tier 2 support: confidence-aware reading selection
-- Migration 8: confidence_rank(); bucket_status picks the highest-confidence
--              reading within the freshness horizon instead of the plain latest.
-- =============================================================================
-- Two sources now feed the SAME claude-code buckets: the browser extension
-- (claude.ai message_limit SSE — confidence 'measured') and the local helper's
-- JSONL reconstruction (confidence 'reconstructed'). Under pure latest-wins the
-- helper's estimate displaced a fresh true reading just by arriving later.
--
-- New per-bucket selection rule (only the `lr` CTE changes):
--   1. Consider readings inside the freshness horizon — the same window
--      is_stale already uses: 3x the fastest ENABLED source cadence,
--      1-day fallback for sourceless/manual dials.
--   2. Among those, take the highest confidence rank; newest within a rank.
--   3. If NO reading is inside the horizon, fall back to plain latest — a dead
--      extension degrades gracefully to whatever the fallback reader last
--      wrote, and the dial still shows is_stale = true.
-- Both branches are one ORDER BY: rows in the horizon sort first, ranked; rows
-- outside it all rank null, so the sort degrades to measured_at desc.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- confidence_rank — lower = more trustworthy. Ordering rationale:
--   * measured (1)      — the provider stated the value directly (SSE event,
--                         API field, rate-limit header). Ground truth.
--   * scraped (2)       — reads the TRUE counter, just through a fragile
--                         channel (DOM read / OCR): right value, brittle
--                         plumbing, so it sits above any estimate.
--   * reconstructed (3) — an ESTIMATE rebuilt from local logs; internally
--                         consistent but can drift from the provider's number,
--                         so a true-counter read of similar age must beat it.
--   * manual (4)        — a human-typed snapshot; correct the instant it was
--                         entered but ages worst — nothing refreshes it.
--   * anything else (5) — unknown labels rank below all known ones.
-- IMMUTABLE: pure text -> integer mapping, safe to inline into the sort.
-- -----------------------------------------------------------------------------
create or replace function confidence_rank(p_confidence text)
returns integer language sql immutable
set search_path = '' as $$
  select case p_confidence
    when 'measured'      then 1
    when 'scraped'       then 2
    when 'reconstructed' then 3
    when 'manual'        then 4
    else 5
  end;
$$;

comment on function confidence_rank(text) is
  'Trust order for readings.confidence, lower = better: measured(1) > scraped(2, true counter via fragile channel) > reconstructed(3, log-derived estimate) > manual(4, ages worst); unknown labels rank 5.';

-- -----------------------------------------------------------------------------
-- bucket_status — identical to migration 6 except the `lr` CTE (see header).
-- Column list/order preserved exactly (dashboard reads by name; append-only is
-- the compatibility rule); no new columns needed this round.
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
  select distinct on (bucket_id) *
  from (
    select r.*,
      (now() - r.measured_at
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
  'Per-bucket live dial feed: remaining/used, used%, Central-time reset + countdown, pace, staleness (expired source windows read as stale/no_data), intent-aware alert incl. prepaid low-balance threshold. Reading selection is confidence-aware within the freshness horizon (measured > scraped > reconstructed > manual, newest within rank); if nothing is fresh, plain latest wins.';
