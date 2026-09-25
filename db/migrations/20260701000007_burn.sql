-- =============================================================================
-- token tool — Tier 3 support: burn views
-- Migration 7: reading_deltas (per-reading consumption), daily_burn (Central-day
--              rollup). Feeds Section 2 charts + prepaid days-remaining math.
-- =============================================================================
-- readings are SNAPSHOTS ("used is now X" / "remaining is now Y"), not events.
-- To chart burn we difference consecutive snapshots per bucket:
--
--   * Each reading is first normalized to an effective "used so far" value,
--     preferring the most direct field present:
--       1. used_amount                                (direct)
--       2. allotment - remaining_amount               (allotment known)
--       3. -remaining_amount                          (prepaid / allotment null:
--          a monotone used-proxy — its delta IS the decrease in remaining)
--       4. allotment * used_percent / 100             (percent-only, allotment known)
--     Percent-only readings on a bucket with NO allotment normalize to null and
--     are excluded — a % delta has no unit to burn in.
--   * lag() per bucket ordered by measured_at (then created_at, id as a
--     deterministic tiebreak) — out-of-order ARRIVAL is fine, the window sorts
--     by when the reading was measured, not when it was inserted.
--   * used_delta = increase in used since the prior reading, clamped at 0:
--     a negative delta means the window RESET (used dropped to ~0) or a prepaid
--     wallet was TOPPED UP (remaining jumped) — that's not consumption, so it
--     reads as 0 rather than poisoning the burn totals.
--   * Readings with no prior normalized reading are excluded (no pair, no delta).
--
-- Caveat (documented, accepted): on an allotment-null bucket that MIXES
-- used_amount and remaining_amount feeds, shapes 1 and 3 aren't on the same
-- scale, so the single delta at each switch-over is meaningless (one direction
-- clamps to 0, the other inflates). Real feeds are shape-stable per source;
-- fix the feed, not the view.
--
-- Both views are security_invoker: they read `readings`/`limit_buckets` as the
-- caller, so RLS keeps them owner-scoped with no user_id logic repeated here.
-- =============================================================================

create or replace view reading_deltas with (security_invoker = true) as
with eff as (
  select
    r.bucket_id, r.measured_at, r.created_at, r.id,
    coalesce(
      r.used_amount,
      case when b.allotment is not null and r.remaining_amount is not null
           then b.allotment - r.remaining_amount end,
      -r.remaining_amount,
      case when b.allotment is not null
           then b.allotment * r.used_percent / 100.0 end
    ) as used_eff
  from readings r
  join limit_buckets b on b.id = r.bucket_id
),
lagged as (
  select bucket_id, measured_at, used_eff,
    lag(used_eff) over (partition by bucket_id
                        order by measured_at, created_at, id) as prev_used
  from eff
  where used_eff is not null
)
select
  bucket_id,
  measured_at,
  greatest(used_eff - prev_used, 0) as used_delta
from lagged
where prev_used is not null;

comment on view reading_deltas is
  'Per-reading consumption: increase in used (or decrease in remaining) since the prior reading of the same bucket, ordered by measured_at. Negative deltas (resets, prepaid top-ups) clamp to 0; first readings and percent-only readings without an allotment are excluded.';

-- -----------------------------------------------------------------------------
-- daily_burn — units burned per bucket per Central day (the project's display
-- convention: a 11:30 PM CDT reading belongs to that Central day, not the next
-- UTC day). Delta attribution: a delta lands on the day of the LATER reading.
-- -----------------------------------------------------------------------------
create or replace view daily_burn with (security_invoker = true) as
select
  bucket_id,
  (measured_at at time zone 'America/Chicago')::date as day,
  sum(used_delta) as units_burned
from reading_deltas
group by bucket_id, (measured_at at time zone 'America/Chicago')::date;

comment on view daily_burn is
  'Units burned per bucket per America/Chicago day (sum of reading_deltas.used_delta). Feeds the Section 2 burn charts and prepaid days-remaining estimates.';
