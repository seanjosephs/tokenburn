-- =============================================================================
-- Tokenburn Migration 65: renewals and credit pools, four defects
-- =============================================================================
-- Found by onboarding every catalog plan against a real store
-- (local/test/catalog-onboarding.test.mjs). Each was in the product before
-- this migration; none was introduced by 0.2.0.
--
-- 1. A free plan raised renewal reviews. generate_renewal_reviews had no price
--    filter, so a $0 plan given a last-billed date got a 7-day and a 1-day
--    review for a renewal that charges nothing. A plan whose price is zero now
--    raises none, and any still pending on one are dismissed. A plan whose
--    price is not known (null) keeps its reviews: not known is not free.
--
-- 2. A kept renewal in a short month lost the day of the month for good.
--    Billed on 31 May and kept through June, the anchor was moved to 30 June,
--    and every later month then renewed on the 30th. Migration 24 measures
--    each cycle from the anchor precisely to avoid that chain. The anchor now
--    moves only to a renewal that falls on the anchor's own day of the month.
--    A renewal that a short month pulled earlier (30 June for the 31st,
--    28 February for the 29th, 30th or 31st) leaves the anchor where it is, so
--    the next cycle is still measured from the real day: 31 July.
--    Not repaired: an anchor that already drifted. The day it started on is
--    recorded nowhere, so it is left alone; re-entering the last billed date
--    in Settings puts it right.
--
-- 3. A reactivated plan had no reviews for its next renewal. Cancelling
--    dismisses the cycle's reviews, reactivating did not reopen them, and
--    regeneration cannot re-raise them (same subscription, kind and date), so
--    the renewal passed with no warning. 'dismissed' is only ever set by the
--    store itself (a cancel, or a moved anchor), never by a person, so
--    generate_renewal_reviews now reopens a dismissed, undecided review of an
--    active plan when it is for that plan's next renewal. This runs on every
--    dashboard load, so plans reactivated before this migration are repaired
--    the first time the dashboard opens. notified_at is left as it was: a
--    review that already posted its one banner does not post another.
--
-- 4. A pool on a fresh store read as never expiring, and the Settings
--    "Expires / Carries over" button changed nothing. limit_buckets
--    .rollover_periods is the rule the dashboard reads (0 forfeits at the
--    cycle end, 1 survives one more cycle, null never expires), but only
--    migration 22's one-time backfill ever set it. A pool created afterwards
--    was null, and the button writes the `rollover` flag alone. A trigger now
--    keeps the two in step with migration 22's own rule (flag off = 0, flag
--    on = 1): on insert, for a pool that resets and names no rule; on update,
--    when the flag changes and the rule was not changed in the same statement.
--    A pool with no reset (a prepaid balance) keeps null. A rule set on
--    purpose, null included (migration 25), is never overwritten.
--    Existing pools that reset and still have no rule are given one from their
--    flag, which is exactly what migration 22 did for the pools of its day.
--
-- Idempotent: functions are create-or-replace, the trigger is dropped and
-- recreated, and both updates touch only rows still in the old state.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. roll_due_billing_anchors: move only to a renewal on the anchor's own day
-- -----------------------------------------------------------------------------
create or replace function roll_due_billing_anchors()
returns integer
language plpgsql
as $$
declare
  rolled integer;
begin
  with due as (
    select
      r.subscription_id,
      -- max(): if several cycles were kept and the anchor is behind all of
      -- them, land on the latest one that has passed. The t-7 and t-1 review
      -- of one cycle collapse here too.
      max(r.renewal_on) as roll_to
    from renewal_reviews r
    join subscriptions s on s.id = r.subscription_id
    where r.decision = 'keep'
      and r.kind in ('t_minus_7', 't_minus_1')
      and r.renewal_on <= current_date
      and s.status = 'active'
      and s.billing_anchor is not null
      and s.billing_anchor < r.renewal_on
      -- A renewal a short month pulled earlier is not a new anchor: moving to
      -- it would lose the real day of the month for every cycle after.
      and extract(day from r.renewal_on) = extract(day from s.billing_anchor)
    group by r.subscription_id
  )
  update subscriptions s
     set billing_anchor = d.roll_to
    from due d
   where s.id = d.subscription_id;

  get diagnostics rolled = row_count;
  return rolled;
end;
$$;

comment on function roll_due_billing_anchors() is
  'Moves billing_anchor to a kept renewal once that date has arrived, and only when the renewal falls on the anchor''s own day of the month, so a short month never costs a plan its billing day.';

-- -----------------------------------------------------------------------------
-- 2. generate_renewal_reviews: nothing for a free plan; reopen after reactivate
-- -----------------------------------------------------------------------------
create or replace function generate_renewal_reviews()
returns integer
language plpgsql
as $$
declare
  created integer;
begin
  perform roll_due_billing_anchors();
  perform settle_pending_plan_changes();

  -- Dismiss pending reviews that no longer describe a renewal to decide: on a
  -- canceled plan, on a free plan, or for a date the anchor has moved off
  -- (migration 56).
  update renewal_reviews r
     set status = 'dismissed'
    from subscriptions s
   where s.id = r.subscription_id
     and r.status = 'pending'
     and r.decision is null
     and r.kind in ('t_minus_7', 't_minus_1')
     and (
       s.status = 'canceled'
       or (s.status = 'active' and s.price = 0)
       or (
         s.status = 'active'
         and r.renewal_on > current_date
         and r.renewal_on is distinct from tokenburn_next_renewal(s.billing_anchor, s.cadence)
       )
     );

  -- Reopen what a cancel dismissed, once the plan is active again and the
  -- review is for its next renewal. The clause above never dismisses these
  -- (the date matches and the plan is active and not free), so the two cannot
  -- undo each other.
  update renewal_reviews r
     set status = 'pending'
    from subscriptions s
   where s.id = r.subscription_id
     and r.status = 'dismissed'
     and r.decision is null
     and r.kind in ('t_minus_7', 't_minus_1')
     and s.status = 'active'
     and s.cadence <> 'none'
     and (s.price is null or s.price > 0)
     and r.renewal_on > current_date
     and r.renewal_on = tokenburn_next_renewal(s.billing_anchor, s.cadence);

  with live as (
    select
      s.id,
      s.user_id,
      tokenburn_next_renewal(s.billing_anchor, s.cadence) as renewal_on
    from subscriptions s
    where s.status = 'active'
      and s.cadence <> 'none'
      and s.billing_anchor is not null
      -- Nothing is charged when a free plan renews, so there is nothing to
      -- decide. A price that is not known is not a free one.
      and (s.price is null or s.price > 0)
  ),
  wanted as (
    select
      l.id,
      l.user_id,
      l.renewal_on,
      k.kind,
      (l.renewal_on - k.lead_days)::timestamptz as due_at
    from live l
    cross join (values
      ('t_minus_7'::review_kind, 7),
      ('t_minus_1'::review_kind, 1)
    ) as k(kind, lead_days)
    where l.renewal_on is not null
  )
  insert into renewal_reviews (subscription_id, kind, renewal_on, due_at, user_id)
  select w.id, w.kind, w.renewal_on, w.due_at, w.user_id
  from wanted w
  on conflict (subscription_id, kind, renewal_on) do nothing;

  get diagnostics created = row_count;
  return created;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. limit_buckets: the rollover flag and the rollover rule stay in step
-- -----------------------------------------------------------------------------
create or replace function public.limit_buckets_rollover_rule()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    -- A pool that resets and names no rule gets migration 22's: the flag.
    if new.rollover_periods is null and new.reset_kind <> 'none' then
      new.rollover_periods := case when new.rollover then 1 else 0 end;
    end if;
  elsif new.rollover is distinct from old.rollover
        and new.rollover_periods is not distinct from old.rollover_periods then
    -- The flag changed and the rule did not: the Settings button. A statement
    -- that sets the rule itself, to null included, is left exactly as written.
    new.rollover_periods := case when new.rollover then 1 else 0 end;
  end if;
  return new;
end;
$$;

drop trigger if exists limit_buckets_rollover_rule on public.limit_buckets;
create trigger limit_buckets_rollover_rule
  before insert or update on public.limit_buckets
  for each row execute function public.limit_buckets_rollover_rule();

comment on function public.limit_buckets_rollover_rule() is
  'Keeps limit_buckets.rollover_periods (the rule the dashboard reads) in step with the rollover flag: set from the flag for a new pool that resets, and whenever the flag alone is changed.';

-- Pools made since migration 22 that reset and still carry no rule.
update public.limit_buckets
   set rollover_periods = case when rollover then 1 else 0 end
 where rollover_periods is null
   and reset_kind <> 'none';

-- Reviews already pending on a free plan.
update renewal_reviews r
   set status = 'dismissed'
  from subscriptions s
 where s.id = r.subscription_id
   and r.status = 'pending'
   and r.decision is null
   and r.kind in ('t_minus_7', 't_minus_1')
   and s.price = 0;
