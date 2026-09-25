-- =============================================================================
-- Tokenburn Migration 51: the notification lifecycle  [TT-053]
-- =============================================================================
-- Approach B, picked by Sean on 2026-09-12 and locked in Bible #46: Rust owns
-- the beat, the popover owns the picture, the store owns the state. This file
-- is the state. Only two things interrupt: money leaving an overflow wallet,
-- and a renewal review coming due. Everything else keeps the strip it has.
--
-- 1. renewal_reviews.notified_at. A review gets ONE native banner. That fact
--    has to survive an app restart, and localStorage or Rust memory would
--    re-fire it on every launch, so it is a column. Set once, never cleared.
--
-- 2. mark_review_notified(uuid). Sets notified_at where it is null and returns
--    the row. Idempotent so a retried invoke cannot double-post: the popover
--    calls it only after the notify command resolved, and a second call on an
--    already-marked row is a no-op that still hands the row back.
--
-- 3. Backfill. Seven reviews are pending in the live store with renewal dates
--    already past (the Google AI Pro review went unanswered and charged $19.99
--    on Aug 21). A banner for those would announce a charge that already
--    happened, so they are marked notified here. Their strip mark still shows:
--    the mark is driven by status, not notified_at, and overdue stays flagged.
--    This is the one judgment call in the migration. The design doc lists it
--    under Open Questions, and deleting the UPDATE in section 3 is the whole
--    reversal.
--
-- 4. renewal_queue gains notified_at, passed through from the row, so the
--    popover filters "pending, due, not yet notified" out of the one select it
--    already makes. Dropped and recreated rather than replaced, for the reason
--    migration 24 gives: replace cannot reshape a view, and the drop is free
--    because nothing depends on it. Every column migration 24 defined is kept
--    in its place; the new one is appended.
--
-- 5. strip_alerts. One row per tool that has anything to say, keyed on
--    tools.name because that is the key dashboard/src/strip.js already uses.
--    overflow_active is the literal reading of the ruling: a cap at 100% (the
--    same headroom-0 predicate that already paints the depleted glyph) AND the
--    last scrape showed a draw (the usd wallet's latest reading sits below the
--    reading before it). It goes false the moment the cap resets, and false
--    again when a later scrape shows no further draw. No acknowledgement
--    column exists because none is needed. renewal_marked clears only through
--    decide_renewal_review, which sets status to acknowledged; opening the
--    queue changes nothing.
--
-- Hosted Supabase stays frozen at migration 36; this applies to the local
-- store on next start like every migration before it.
--
-- Idempotent throughout: add column if not exists, create or replace function,
-- a backfill gated on the current value, drop-and-create views. A re-run
-- touches zero rows.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. renewal_reviews.notified_at
-- -----------------------------------------------------------------------------
alter table renewal_reviews
  add column if not exists notified_at timestamptz;

comment on column renewal_reviews.notified_at is
  'When the one native banner for this review was posted, or (migration 51 backfill) when the review was ruled past announcing. Set once, never cleared: one notification per review, surviving restarts.';

-- -----------------------------------------------------------------------------
-- 2. mark_review_notified: set once, return the row
-- -----------------------------------------------------------------------------
-- Same shape as decide_renewal_review (migration 24): plain invoker, so the
-- owner policy on renewal_reviews scopes the update. The UPDATE is gated on
-- notified_at being null; when it matches nothing, the row is re-read and
-- returned as it stands, so a retried invoke gets the same answer and the
-- popover never learns a second banner was "needed". A missing id raises,
-- exactly as decide_renewal_review does.
create or replace function mark_review_notified(p_review_id uuid)
returns renewal_reviews
language plpgsql
as $$
declare
  result renewal_reviews;
begin
  update renewal_reviews
     set notified_at = now()
   where id = p_review_id
     and notified_at is null
  returning * into result;

  if result.id is null then
    select * into result from renewal_reviews where id = p_review_id;
    if result.id is null then
      raise exception 'renewal review % not found', p_review_id;
    end if;
  end if;

  return result;
end;
$$;

comment on function mark_review_notified(uuid) is
  'Stamps notified_at once (where null) and returns the row. Idempotent: a retried invoke after a posted banner changes nothing and cannot double-post.';

grant execute on function mark_review_notified(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Backfill: reviews whose renewal has already passed
-- -----------------------------------------------------------------------------
-- Owner ruling 2026-09-12 (Bible #46): a renewal review gets one banner, and
-- the banner is a warning about a charge that is coming. For a review whose
-- renewal_on is already behind current_date, the charge has gone through (or
-- the cycle was skipped) and a banner now would announce old news. So those
-- reviews are marked notified at migration time rather than posting a
-- backlog of banners on first launch. Their strip mark is untouched: it reads
-- status, not this column, and overdue stays flagged until Sean decides.
--
-- Gated on notified_at being null, so a re-run touches zero rows. Migrations
-- apply once, tracked by the ledger; a deliberate re-run days later would
-- also mark any review that went overdue in between, which is the same rule
-- applied later, not a different one.
update renewal_reviews
   set notified_at = now()
 where notified_at is null
   and renewal_on < current_date;

-- -----------------------------------------------------------------------------
-- 4. renewal_queue: migration 24's view plus notified_at
-- -----------------------------------------------------------------------------
-- Verbatim from migration 24 with one column appended at the end. The popover
-- filters status = 'pending', is_due, notified_at is null, posts one banner
-- per row in due_at order, then calls mark_review_notified.
drop view if exists renewal_queue;
create view renewal_queue with (security_invoker = true) as
select
  r.id                                   as review_id,
  r.kind,
  r.status,
  r.decision,
  r.due_at,
  r.renewal_on,
  r.decided_at,
  r.notes                                as review_notes,
  (r.renewal_on - current_date)          as days_until_renewal,
  (r.due_at <= now())                    as is_due,
  -- True when this review's cycle has come and gone with no decision: the
  -- warning was never answered. Surface it; do not quietly delete it.
  (r.renewal_on < current_date and r.status = 'pending') as is_overdue,
  s.id                                   as subscription_id,
  s.label,
  s.provider,
  s.price,
  s.currency,
  s.cadence,
  s.billing_anchor,
  s.managed_via,
  s.status                               as subscription_status,
  -- The card offers keep / downgrade / cancel, so it needs to know which plan
  -- it is standing on (to price the alternatives out of catalog.js) and whether
  -- the price shown is the public one or Sean's own contract figure.
  s.catalog_plan_id,
  s.is_override,
  -- The subscription's CURRENT next renewal. Differs from renewal_on exactly
  -- when this review belongs to a superseded cycle.
  tokenburn_next_renewal(s.billing_anchor, s.cadence) as next_renewal_on,
  pt.name                                as primary_tool,
  -- migration 51 (TT-053): when this review's one banner was posted. Null
  -- means the popover still owes it one, provided it is pending and due.
  r.notified_at
from renewal_reviews r
join subscriptions s on s.id = r.subscription_id
left join lateral (
  select t.name
  from subscription_tools st
  join tools t on t.id = st.tool_id
  where st.subscription_id = s.id and st.is_primary
  limit 1
) pt on true;

comment on view renewal_queue is
  'Every renewal review joined to its charge, with days_until_renewal, is_due, is_overdue, managed_via and (migration 51) notified_at. Facts only; the card writes its own copy.';

grant select on renewal_queue to authenticated;

-- -----------------------------------------------------------------------------
-- 5. strip_alerts: what the menu-bar strip has to say, per tool
-- -----------------------------------------------------------------------------
-- Read by dashboard/src/compact.js alongside bucket_status on every tick. A
-- tool with nothing to say has no row, so an empty result and an absent view
-- (older store) both render the strip exactly as today.
drop view if exists strip_alerts;
create view strip_alerts with (security_invoker = true) as
with capped as (
  -- Cap at 100%. dashboard/src/derive.js headroom() reads 100 - used_percent
  -- before anything else, and bucket_status.used_percent already folds the
  -- remaining / allotment fallback into that one column, so used_percent >= 100
  -- is the same headroom-0 predicate that paints the depleted glyph. Nothing
  -- new is invented here. bucket_status nulls used_percent the instant a
  -- source-provided window ends, and the next scrape after a reset reads low,
  -- so either way the flag drops when the cap resets. Retired buckets
  -- (migration 45) render nowhere, so they cannot flash either.
  select distinct bs.tool_id
  from bucket_status bs
  where bs.is_active
    and bs.kind = 'renewing_allotment'
    and bs.used_percent >= 100
),
wallet_readings as (
  -- The tool's overflow wallet is the shape migration 50 gave it: a usd
  -- prepaid_balance. Newest reading first, with the tiebreak bucket_status
  -- uses, so "the reading before it" is the row lead() lands on.
  select b.tool_id,
         r.remaining_amount,
         lead(r.remaining_amount) over w as prior_remaining,
         row_number()             over w as recency
  from limit_buckets b
  join readings r on r.bucket_id = b.id
  where b.is_active
    and b.kind = 'prepaid_balance'
    and b.unit = 'usd'
  window w as (partition by r.bucket_id order by r.measured_at desc, r.created_at desc, r.id)
),
drawing as (
  -- The last scrape showed a draw: the latest remaining is strictly below the
  -- one before it, both present. A wallet with a single reading, or whose
  -- latest row carries only used_amount, has not shown a draw. A tool with no
  -- usd wallet never appears here, so it can never be overflow_active.
  select distinct tool_id
  from wallet_readings
  where recency = 1
    and remaining_amount is not null
    and prior_remaining is not null
    and remaining_amount < prior_remaining
),
renewals as (
  -- Pending reviews on subscriptions whose PRIMARY tool is this tool, the same
  -- join renewal_queue resolves primary_tool through. Status alone drives the
  -- mark: decide_renewal_review sets acknowledged and nothing else clears it
  -- (owner ruling 2026-09-12, Bible #46). Overdue is a subset of marked, since
  -- a review whose renewal date has passed was due days before it.
  select st.tool_id,
         bool_or(r.due_at <= now())                                 as marked,
         bool_or(r.due_at <= now() and r.renewal_on < current_date) as overdue
  from renewal_reviews r
  join subscription_tools st
    on st.subscription_id = r.subscription_id
   and st.is_primary
  where r.status = 'pending'
  group by st.tool_id
)
select
  t.name                                            as tool,
  (c.tool_id is not null and d.tool_id is not null) as overflow_active,
  coalesce(rn.marked, false)                        as renewal_marked,
  coalesce(rn.overdue, false)                       as renewal_overdue
from tools t
left join capped   c  on c.tool_id  = t.id
left join drawing  d  on d.tool_id  = t.id
left join renewals rn on rn.tool_id = t.id
where (c.tool_id is not null and d.tool_id is not null)
   or coalesce(rn.marked, false);

comment on view strip_alerts is
  'One row per tool the menu-bar strip must flag: overflow_active (a cap at headroom 0 while the usd wallet''s latest reading fell below the prior one) and renewal_marked / renewal_overdue (a pending review on the tool''s subscription is due / its renewal date has passed). No acknowledgement; overflow clears on its own, renewal clears through decide_renewal_review.';

grant select on strip_alerts to authenticated;
