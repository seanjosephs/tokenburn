-- =============================================================================
-- Tokenburn — Migration 25: HeyGen's real terms, Claude's missing credit pool,
-- and subscription labels a human can tell apart  [TT-036, TT-041]
-- =============================================================================
-- Three unrelated corrections, all surfaced the same way: by reading the live
-- data back against what the provider actually shows.
--
-- 1. HEYGEN'S TERMS WERE WRONG IN THREE PLACES. Sean's HeyGen UI (2026-08-11)
--    reports 600 monthly credits resetting Jan 8, plus 1,119 rollover credits,
--    1,719 total. Stored, we had: anchor Jan 6, allotment NULL, the number 600
--    sitting in the bucket's LABEL, and rollover_periods = 1.
--
--    The renewal date is Jan 8, not Jan 6 — HeyGen's own cycle, not 365 days
--    from purchase. Per Bible #34 this is Sean's assertion and he made it.
--
--    rollover_periods = 1 is the interesting one. Sean is on a GRANDFATHERED
--    plan: when HeyGen restructured, holders of his tier kept accumulation of
--    unused credits all the way to the annual anchor. One period of rollover on
--    a 600/month grant caps near 600; he is holding 1,119. The integer is not
--    merely wrong, it is INEXPRESSIVE — "everything survives until Jan 8" is
--    not a cycle count. A grant issued in March survives ten cycles, one issued
--    in November survives two.
--
--    So rollover_periods goes NULL (no period rule applies) and each grant's
--    expires_at is stamped at the annual anchor directly. That is exactly the
--    escape hatch migration 22 built: rollover_periods only GENERATES
--    expires_at, and once stamped the grant row is the source of truth. Forcing
--    an integer here would have put a false number in the database to satisfy a
--    column, which is the failure mode this project keeps refusing.
--
-- 2. CLAUDE'S USAGE-CREDIT POOL NEVER GOT CREATED. Migration 20 added the
--    catalog template AND a backfill for already-instantiated claude-code
--    tools. The template landed; the bucket did not. The backfill was not
--    buggy — it ran before Sean's Claude Code tool existed, matched zero rows,
--    and migrations do not re-run, so it never caught up. Verified live: the
--    template is present, the tool IS linked to catalog slug 'claude-code', and
--    there are zero 'usage credits' buckets anywhere.
--
--    This is what blocks TT-036: credit_grants.bucket_id is NOT NULL, so Sean's
--    two $213.20 top-ups have nowhere to land. Steps 2 and 3 below are migration
--    20's own inserts, re-run verbatim now that the tool exists.
--
-- 3. TWO SUBSCRIPTIONS WERE BOTH CALLED "MAX". Migration 21 backfilled `label`
--    from raw tools.plan text, which gave us 'Max' ($200, Claude) and 'Max plan'
--    ($129, Agent Opus) — distinguishable only by price. For most surfaces that
--    is cosmetic. For the renewal queue, whose entire job is catching the RIGHT
--    subscription before it renews, two cards both called Max is the wrong
--    moment to be ambiguous. Real product names go in; (provider,
--    catalog_plan_id) remains the machine key, so no display-mapping layer is
--    introduced.
--
-- Idempotent throughout: every statement is guarded on the value it changes or
-- a NOT EXISTS, so a re-run touches zero rows and never clobbers a later edit.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. HeyGen — the renewal date, the allowance, and the rollover rule
-- -----------------------------------------------------------------------------
-- Anchor Jan 6 -> Jan 8. Guarded on the old value so a later correction stands.
update subscriptions s
   set billing_anchor = date '2026-01-08'
 where s.billing_anchor = date '2026-01-06'
   and s.cadence = 'annual'
   and exists (
     select 1 from subscription_tools st
     join tools t on t.id = st.tool_id
     left join tool_catalog c on c.id = t.catalog_id
     where st.subscription_id = s.id and (c.slug = 'heygen' or t.name = 'HeyGen')
   );

-- The bucket: the allowance had been typed into the NAME field, leaving the
-- bucket called "600" with no allotment at all — so nothing could compute a
-- remaining percentage. 'monthly credits' is also the bucketLabel the helper's
-- HeyGen poller emits, so fixing the name is what lets an automated reading
-- find its bucket at all.
update limit_buckets b
   set label     = 'monthly credits',
       allotment = coalesce(b.allotment, 600)
  from tools t
 where t.id = b.tool_id
   and t.name = 'HeyGen'
   and b.label = '600';

-- The annual cycle boundary, matching the corrected anchor.
update limit_buckets b
   set anchor_at = date '2027-01-08'
  from tools t
 where t.id = b.tool_id
   and t.name = 'HeyGen'
   and b.anchor_at::date = date '2027-01-06';

-- Grandfathered accumulation: no cycle count is true, so no cycle count is
-- stored. Grants get expires_at stamped at the annual anchor instead.
-- The `rollover` boolean is deliberately left TRUE — dashboard/src/derive.js
-- still reads it, and it remains accurate: these credits do roll over.
update limit_buckets b
   set rollover_periods = null
  from tools t
 where t.id = b.tool_id
   and t.name = 'HeyGen'
   and b.rollover_periods = 1;

comment on column limit_buckets.rollover_periods is
  'Cycles a grant survives past its own: 0 forfeit, 1 one extra cycle, null never expires OR no cycle count applies (HeyGen grandfathered: accumulates to the annual anchor, so expires_at is stamped from the anchor instead). Generates credit_grants.expires_at; it is not the expiry.';

-- -----------------------------------------------------------------------------
-- 2. Claude usage-credits bucket — migration 20's backfill, re-run
-- -----------------------------------------------------------------------------
-- Verbatim from migration 20 step 2, including the explicit user_id (this runs
-- as the migration role with no JWT claim, so `default auth.uid()` would
-- resolve to null and violate the not-null constraint).
insert into limit_buckets
  (tool_id, label, kind, reset_kind, intent, feed_style, unit, allotment, reset_interval, anchor_at, user_id)
select
  tl.id, 'usage credits', 'renewing_allotment', 'fixed', 'conserve', 'snapshot', 'usd',
  null, interval '1 mon', date_trunc('day', now()), tl.user_id
from tools tl
join tool_catalog c on c.id = tl.catalog_id
where c.slug = 'claude-code'
  and not exists (
    select 1 from limit_buckets b where b.tool_id = tl.id and b.label = 'usage credits'
  );

-- -----------------------------------------------------------------------------
-- 3. Its ingestion source — migration 20 step 3, same re-run
-- -----------------------------------------------------------------------------
insert into ingestion_sources (bucket_id, method, feasibility, locator, user_id)
select
  b.id, 'browser_extension', 'easy', 'claude.ai usage panel (DOM text, "Usage credits" card)', b.user_id
from limit_buckets b
join tools tl on tl.id = b.tool_id
join tool_catalog c on c.id = tl.catalog_id
where c.slug = 'claude-code'
  and b.label = 'usage credits'
  and not exists (
    select 1 from ingestion_sources s where s.bucket_id = b.id
  );

-- -----------------------------------------------------------------------------
-- 4. Subscription labels — the product names, not the raw plan text
-- -----------------------------------------------------------------------------
-- Keyed on (provider, catalog_plan_id) AND the current label. The pair is the
-- real identity: catalog_plan_id alone is ambiguous across vendors, since
-- Agent Opus's plan id is 'max' while Claude's family runs max5/max20. Adding
-- the current label makes each statement a no-op once applied.
update subscriptions set label = 'Claude Max 20x'
 where provider = 'Anthropic' and catalog_plan_id = 'max20' and label = 'Max';

update subscriptions set label = 'Agent Opus Max'
 where provider = 'Opus'      and catalog_plan_id = 'max'   and label = 'Max plan';

update subscriptions set label = 'HeyGen Creator'
 where provider = 'HeyGen'    and catalog_plan_id = 'creator' and label = 'HeyGen';

-- Google AI Pro (5TB) and ChatGPT Pro (5× Plus) are already correct and are
-- deliberately left alone.

-- -----------------------------------------------------------------------------
-- 5. Retire reviews for a renewal date that no longer exists
-- -----------------------------------------------------------------------------
-- Moving HeyGen's anchor orphans the two reviews migration 24 already raised
-- against 2027-01-06. Left alone, the generator would add a Jan 8 pair beside
-- them and HeyGen would carry four reviews, two of them for a renewal that
-- never happens.
--
-- Three deliberate limits on what this deletes:
--   * status 'pending' AND decision is null — a recorded decision is a fact
--     about what Sean chose and is never destroyed, even if the cycle moved.
--   * renewal_on > current_date — a PAST unanswered review is honest signal
--     that a cycle went by without an answer (renewal_queue.is_overdue exists
--     to show exactly that). Only future phantoms are cleared.
--   * the two anchor-derived kinds only. 'plan_migration' reviews come from the
--     provider's calendar via the client and have no billing_anchor to disagree
--     with.
delete from renewal_reviews r
 using subscriptions s
 where s.id = r.subscription_id
   and r.kind in ('t_minus_7', 't_minus_1')
   and r.status = 'pending'
   and r.decision is null
   and r.renewal_on > current_date
   and r.renewal_on is distinct from tokenburn_next_renewal(s.billing_anchor, s.cadence);

-- Raise the correct pair immediately, so the queue is right the moment this
-- migration finishes rather than at the next dashboard load. Idempotent by
-- its own on-conflict guard.
select generate_renewal_reviews();
