-- =============================================================================
-- token tool — Tier 3 support: cycle-waste engine
-- Migration 10: cycle_waste (per completed reset cycle: how much of the
--               allotment EXPIRED unused) + cycle_waste_summary (per-tool
--               rollup). Feeds the automated Value page.
-- =============================================================================
-- bucket_status answers "where am I NOW"; reading_deltas/daily_burn answer
-- "how fast am I burning"; cycle_waste answers "how much did I LEAVE ON THE
-- TABLE each cycle" — the use-it-or-lose-it waste history for renewing buckets.
--
-- A COMPLETED CYCLE is detected from the readings time-series (same
-- battle-tested ordering as migration 7's reading_deltas). For each renewing
-- bucket, readings are first normalized to a best-known used_percent,
-- preferring the most direct field present:
--   1. used_percent                                   (direct, e.g. Codex)
--   2. used_amount / allotment * 100                  (used-fed, allotment known)
--   3. (allotment - remaining_amount) / allotment*100 (remaining-fed, allotment known)
-- Readings that normalize to null (no percent AND no usable allotment math)
-- are excluded — so a bucket with UNKNOWN allotment and no percent feed
-- contributes no rows at all (give it an allotment to unlock waste history).
-- Prepaid wallets (reset_kind = 'none') are excluded: a drawdown balance has
-- no cycle and nothing expires.
--
-- A CYCLE BOUNDARY lies between two consecutive percent-known readings when:
--   (a) the source-stated window ADVANCED: both carry resets_at and the later
--       reading's resets_at is strictly greater (a new window began), OR
--   (b) effective used DROPPED to near zero (next < current AND next <= 5%):
--       a reset was observed directly. The 5% tolerance absorbs "already
--       burned a little in the fresh window before we read it".
-- Ordering is measured_at (then created_at, id as a deterministic tiebreak),
-- exactly like reading_deltas — out-of-order ARRIVAL is fine, late-inserted
-- readings sort into place by when they were measured.
--
--   * closing_used_percent = the last known percent BEFORE the boundary,
--     clamped 0–100.
--   * expired_percent = 100 - closing_used_percent, clamped 0–100 — the slice
--     of the cycle's capacity that vanished at reset.
--   * cycle_ended_at = the closing reading's resets_at when it falls at or
--     before the next reading (the window's stated end), else the next
--     reading's measured_at (when the reset was observed).
--
-- Documented limits (accepted):
--   * Cycles nobody measured don't exist here: if 2+ resets pass between two
--     readings they collapse into ONE boundary row (the view reports observed
--     cycle closes, not a calendar reconstruction).
--   * The closing percent is only as fresh as the last reading before the
--     reset — a bucket read every 5 minutes closes tight; a manual dial read
--     daily under-reports the close (honest floor, never an over-count of use).
--
-- Both views are security_invoker: they read readings/limit_buckets/tools as
-- the caller, so RLS keeps them owner-scoped with no user_id logic repeated.
-- =============================================================================

create or replace view cycle_waste with (security_invoker = true) as
with pct as (
  -- Normalize each reading of a renewing bucket to a best-known used_percent.
  select
    r.bucket_id,
    b.tool_id,
    t.name as tool_name,
    b.label,
    r.measured_at, r.created_at, r.id,
    r.resets_at,
    coalesce(
      r.used_percent,
      case when b.allotment is not null and b.allotment > 0
           and r.used_amount is not null
           then r.used_amount / b.allotment * 100.0 end,
      case when b.allotment is not null and b.allotment > 0
           and r.remaining_amount is not null
           then (b.allotment - r.remaining_amount) / b.allotment * 100.0 end
    ) as pct_used
  from readings r
  join limit_buckets b on b.id = r.bucket_id
  join tools t on t.id = b.tool_id
  where b.kind = 'renewing_allotment'
    and b.reset_kind <> 'none'
),
seq as (
  select
    bucket_id, tool_id, tool_name, label,
    measured_at, resets_at, pct_used,
    lead(pct_used)    over w as next_pct,
    lead(resets_at)   over w as next_resets_at,
    lead(measured_at) over w as next_measured_at
  from pct
  where pct_used is not null
  window w as (partition by bucket_id order by measured_at, created_at, id)
)
select
  bucket_id,
  tool_id,
  tool_name,
  label,
  case when resets_at is not null and resets_at <= next_measured_at
       then resets_at
       else next_measured_at
  end as cycle_ended_at,
  least(greatest(pct_used, 0), 100)       as closing_used_percent,
  least(greatest(100 - pct_used, 0), 100) as expired_percent
from seq
where next_pct is not null
  and (
    -- (a) source-stated window advanced: a new cycle began between readings
    (resets_at is not null and next_resets_at is not null
     and next_resets_at > resets_at)
    -- (b) effective used dropped to near zero: a reset observed directly
    or (next_pct < pct_used and next_pct <= 5)
  );

comment on view cycle_waste is
  'One row per COMPLETED reset cycle of a renewing bucket, detected from consecutive readings (resets_at advanced, or used dropped to near zero). closing_used_percent = last known utilization before the boundary (0-100); expired_percent = 100 - closing (0-100) — the use-it-or-lose-it waste. Prepaid buckets and buckets with no percent feed and unknown allotment are excluded. Feeds the Value page.';

-- -----------------------------------------------------------------------------
-- cycle_waste_summary — per-tool rollup for the Value page: how many cycle
-- closes we observed and how much typically expired.
-- -----------------------------------------------------------------------------
create or replace view cycle_waste_summary with (security_invoker = true) as
select
  tool_id,
  tool_name,
  count(*)::bigint as cycles,
  round(avg(expired_percent), 1) as avg_expired_percent,
  round((percentile_cont(0.5) within group (order by expired_percent))::numeric, 1)
    as median_expired_percent
from cycle_waste
group by tool_id, tool_name;

comment on view cycle_waste_summary is
  'Per-tool rollup of cycle_waste: observed completed cycles, average and median expired_percent. Client can aggregate per bucket from cycle_waste directly.';
