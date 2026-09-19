-- =============================================================================
-- Tokenburn Migration 52: restate the plan after a downgrade or upgrade  [TT-084]
-- =============================================================================
-- Migration 24 records a renewal decision and stops there: 'downgrade' and
-- 'upgrade' both bill at a price and plan the review table cannot know, so
-- they "wait for Sean to restate the row rather than guessing". Nothing ever
-- gave him a way to restate it. Owner ruling (Sean, 2026-09-13): once a review
-- is decided as downgrade or upgrade, the app lets him restate the plan (plan,
-- cycle, price, effective date), and the effective date decides which of two
-- things happens:
--
--   * today or in the PAST: the change is WRITTEN through the period chain as
--     of that date, so every day keeps the price it was billed at and True
--     Cost is right for those days;
--   * in the FUTURE: the change is SCHEDULED in the pending_* columns
--     migration 32 added and nothing has read since, and it settles on its
--     own day.
--
-- The live case. Agent Opus moved from Max ($129/mo) to Pro ($29/mo) a few
-- days ago; the ledger still says $129 and a 'downgrade' was recorded on
-- 2026-09-13. Restating Pro / $29 effective the day it changed closes the
-- $129 period the day before and opens a $29 period from that day. A day that
-- billed at $29 never again reads as $129.
--
-- What changes to make that possible:
--
-- 1. subscriptions.edit_effective_on, a transient column the period trigger
--    consumes and nulls exactly as it does edit_intent. It carries the date a
--    material edit takes effect. Today (the default) is the behaviour every
--    existing caller already gets. A past date forks or, when it precedes the
--    open period, rewrites the tail of the chain from that date. A future date
--    raises: a future change is scheduled, never written.
--    pending_label and pending_cadence join pending_plan_id / pending_price /
--    pending_effective_on so a schedule carries the whole plan.
--    renewal_reviews.restated_at records that the decided review was acted on.
--
-- 2. tokenburn_subscription_period_sync learns the effective date. Migration
--    43's body, generalised: "the open period started today" becomes "the open
--    period started on the effective date"; the fork closes at effective - 1;
--    and a new branch handles an effective date that precedes the open
--    period's start by deleting the superseded periods and re-opening from
--    the date given.
--
--    The period delete guard (tokenburn_keep_last_period, migration 43) is
--    redefined here so its contiguity check reads migration 49's lawful gap
--    the way the cost function and the rest of the chain already do: a hole
--    followed by a 'reactivation' period is history, not damage. Without
--    that, removing a superseded period from any chain that had ever been
--    cancelled and reactivated would be refused for a gap that was already
--    there and already lawful. The last-period refusal and the cascade
--    escape hatch are unchanged.
--
-- 3. update_subscription_plan gains p_effective_on (default null = today) as a
--    ninth parameter. The eight-argument signature is DROPPED first: PostgREST
--    resolves an RPC by name and argument names, and two overloads that both
--    accept the eight-argument call are ambiguous to it. One function, one
--    default; every existing caller resolves through the default.
--
-- 4. restate_subscription_plan(review, plan..., effective date): the only way
--    the review card writes a plan change. Guards that the review really was
--    decided as downgrade or upgrade, then writes (past/today) or schedules
--    (future), then stamps restated_at on that subscription's decided reviews.
--    It writes Tokenburn's ledger only. It never contacts a provider, and
--    decide_renewal_review still records and nothing else.
--
-- 5. settle_pending_plan_changes(): any schedule whose date has arrived is
--    written through update_subscription_plan AS OF ITS OWN DATE. Because the
--    date travels through edit_effective_on, a schedule that comes due while
--    the app is closed still lands on its day when the next load settles it.
--    generate_renewal_reviews performs it right after the anchor roll, so
--    every dashboard load settles what is due, no cron.
--
-- 6. renewal_queue gains restated_at, appended after notified_at.
--
-- Hosted Supabase stays frozen at migration 36 (never db push); this applies
-- to the local store on next start like every migration before it.
--
-- Idempotent throughout: add column if not exists, create or replace
-- function, drop function if exists for the retired signature, drop-and-create
-- view. A re-run touches zero rows.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Columns
-- -----------------------------------------------------------------------------
alter table subscriptions
  add column if not exists edit_effective_on date;

comment on column subscriptions.edit_effective_on is
  'Transient, like edit_intent: the date a material edit takes effect, consumed and nulled by tokenburn_subscription_period_sync. Null means today. A past date writes the change into the period chain as of that date; a future date raises (schedule it in pending_* instead).';

alter table subscriptions
  add column if not exists pending_label   text,
  add column if not exists pending_cadence billing_cadence;

comment on column subscriptions.pending_label is
  'Label of a scheduled plan change (migration 52), alongside pending_plan_id / pending_price / pending_effective_on. Cleared when the schedule settles or a dated write supersedes it.';
comment on column subscriptions.pending_cadence is
  'Cadence of a scheduled plan change (migration 52). Cleared with the other pending_* columns.';

alter table renewal_reviews
  add column if not exists restated_at timestamptz;

comment on column renewal_reviews.restated_at is
  'When the plan was restated (written or scheduled) for this decided downgrade / upgrade review. Null until restate_subscription_plan runs for the subscription.';

-- -----------------------------------------------------------------------------
-- 2. The period trigger learns the effective date
-- -----------------------------------------------------------------------------
-- Migration 43 section 1 with v_effective in place of current_date wherever
-- the date of the change was meant, plus one new branch. Unchanged: the
-- materiality list, the cancelled-row amend, the no-open-period branch (which
-- still opens from current_date: a subscription with no history has no date
-- to restate against), the 'correction' amend and the reason derivation.
create or replace function tokenburn_subscription_period_sync()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_material  boolean;
  v_effective date;
  v_open      subscription_periods%rowtype;
  v_prev      subscription_periods%rowtype;
  v_gap_end   date;
  v_reason    period_reason;
  v_super     record;
begin
  v_material :=
       new.price           is distinct from old.price
    or new.catalog_plan_id is distinct from old.catalog_plan_id
    or new.cadence         is distinct from old.cadence
    or new.seats           is distinct from old.seats
    or new.seat_price      is distinct from old.seat_price
    or new.label           is distinct from old.label;

  if not v_material then
    new.edit_intent       := null;
    new.edit_effective_on := null;
    return new;
  end if;

  v_effective := coalesce(new.edit_effective_on, current_date);

  -- A change that has not happened yet is not history. Schedule it (pending_*
  -- columns, restate_subscription_plan) and settle_pending_plan_changes will
  -- write it on its day.
  if v_effective > current_date then
    raise exception 'a plan change cannot be written for a future date (%); schedule it instead',
      v_effective;
  end if;

  -- A cancelled subscription's history is closed. Editing it (fixing a label,
  -- correcting a price you were wrongly charged) amends what is already there;
  -- it never re-opens the plan.
  if new.status = 'canceled' then
    update subscription_periods
       set label           = new.label,
           catalog_plan_id = new.catalog_plan_id,
           price           = new.price,
           currency        = new.currency,
           cadence         = new.cadence,
           seats           = new.seats,
           seat_price      = new.seat_price
     where subscription_id = new.id
       and ended_on = (select max(ended_on) from subscription_periods
                        where subscription_id = new.id);
    new.edit_intent       := null;
    new.edit_effective_on := null;
    return new;
  end if;

  select * into v_open
    from subscription_periods
   where subscription_id = new.id and ended_on is null
   limit 1;

  if not found then
    insert into subscription_periods (
      subscription_id, label, catalog_plan_id, price, currency,
      cadence, seats, seat_price, started_on, reason, user_id
    ) values (
      new.id, new.label, new.catalog_plan_id, new.price, new.currency,
      new.cadence, new.seats, new.seat_price, current_date, 'initial',
      coalesce(new.user_id, auth.uid())
    );
    new.edit_intent       := null;
    new.edit_effective_on := null;
    return new;
  end if;

  v_reason := case
    when new.catalog_plan_id is distinct from old.catalog_plan_id then 'plan_change'
    when new.cadence         is distinct from old.cadence         then 'cadence_change'
    when new.seats is distinct from old.seats
      or new.seat_price is distinct from old.seat_price           then 'seat_change'
    else 'price_change'
  end;

  -- Amend in place, do not fork, when either the caller declared a correction
  -- or the open period already starts on the effective date. Forking there
  -- would need ended_on = v_effective - 1 on a period that began on
  -- v_effective: a negative-length period, a lie, and a check-constraint
  -- violation. Two changes on one day are one change.
  if coalesce(new.edit_intent, 'change') = 'correction'
     or v_open.started_on = v_effective then
    update subscription_periods
       set label           = new.label,
           catalog_plan_id = new.catalog_plan_id,
           price           = new.price,
           currency        = new.currency,
           cadence         = new.cadence,
           seats           = new.seats,
           seat_price      = new.seat_price
     where id = v_open.id;
    new.edit_intent       := null;
    new.edit_effective_on := null;
    return new;
  end if;

  -- The effective date falls inside the open period: close it the day before
  -- and open the new plan from the effective date.
  if v_open.started_on < v_effective then
    update subscription_periods
       set ended_on = v_effective - 1
     where id = v_open.id;

    insert into subscription_periods (
      subscription_id, label, catalog_plan_id, price, currency,
      cadence, seats, seat_price, started_on, reason, user_id
    ) values (
      new.id, new.label, new.catalog_plan_id, new.price, new.currency,
      new.cadence, new.seats, new.seat_price, v_effective, v_reason,
      coalesce(new.user_id, auth.uid())
    );

    new.edit_intent       := null;
    new.edit_effective_on := null;
    return new;
  end if;

  -- The effective date precedes the open period's start: the change is dated
  -- earlier than something already recorded after it. Every period that
  -- starts on or after the effective date claims a plan for days that were
  -- billed at the plan being restated now, so those periods are superseded
  -- and removed, the period in force on the effective date is closed the day
  -- before it, and the new plan opens from the effective date.
  --
  -- Deleting superseded periods is "every day keeps the price it was billed
  -- at" seen from the other side: a period claiming $129 for days billed at
  -- $29 is the lie migration 32 exists to prevent. They go one at a time,
  -- newest first, so each delete leaves a chain tokenburn_keep_last_period
  -- accepts (never the last row, never a hole).
  select * into v_prev
    from subscription_periods
   where subscription_id = new.id
     and started_on < v_effective
   order by started_on desc
   limit 1;

  if not found then
    raise exception
      'cannot restate as of %: the earliest recorded period began on %. A plan that was already different then is a correction, not a dated change',
      v_effective,
      (select min(started_on) from subscription_periods where subscription_id = new.id);
  end if;

  -- The period in force before the effective date had already ended by then:
  -- the plan was cancelled across that stretch (migration 49's lawful gap)
  -- and was not billing on the effective date. There is nothing to restate.
  if v_prev.ended_on is not null and v_prev.ended_on < v_effective - 1 then
    select min(started_on) - 1 into v_gap_end
      from subscription_periods
     where subscription_id = new.id
       and started_on > v_prev.ended_on;
    raise exception 'the plan was not billing on % (cancelled % to %)',
      v_effective, v_prev.ended_on + 1, v_gap_end;
  end if;

  for v_super in
    select id
      from subscription_periods
     where subscription_id = new.id
       and started_on >= v_effective
     order by started_on desc
  loop
    delete from subscription_periods where id = v_super.id;
  end loop;

  -- v_prev keeps its own reason: what it was is unchanged, only when it ended.
  update subscription_periods
     set ended_on = v_effective - 1
   where id = v_prev.id;

  insert into subscription_periods (
    subscription_id, label, catalog_plan_id, price, currency,
    cadence, seats, seat_price, started_on, reason, user_id
  ) values (
    new.id, new.label, new.catalog_plan_id, new.price, new.currency,
    new.cadence, new.seats, new.seat_price, v_effective, v_reason,
    coalesce(new.user_id, auth.uid())
  );

  new.edit_intent       := null;
  new.edit_effective_on := null;
  return new;
end $$;

comment on function tokenburn_subscription_period_sync() is
  'BEFORE UPDATE on subscriptions: a material edit records history as of edit_effective_on (default today). Same day amends; a later date forks; an earlier date removes the superseded tail and re-opens from that date; a future date raises. Consumes edit_intent and edit_effective_on.';

-- -----------------------------------------------------------------------------
-- 2b. The period delete guard learns the lawful reactivation gap
-- -----------------------------------------------------------------------------
-- Migration 43's tokenburn_keep_last_period, with one change: a hole in the
-- chain is only a hole when the period on its far side is not a
-- 'reactivation'. Migration 49 declared cancel-then-reactivate a lawful gap
-- (the plan genuinely was not billing), and the cost function already reads it
-- that way; the guard was the one place that still counted it as damage,
-- which made every superseded-period delete in section 2 above refuse on any
-- chain that had ever been cancelled and reactivated. The last-period
-- refusal, the errcode, the messages and the cascade escape hatch are exactly
-- as they were. Trigger binding (subscription_periods_keep_last, migration
-- 39) is untouched.
create or replace function tokenburn_keep_last_period()
returns trigger
language plpgsql
set search_path = public as $$
declare
  v_gap boolean;
begin
  if not exists (select 1 from subscriptions s where s.id = old.subscription_id) then
    return old;  -- parent is going too: this is a cascade, let it through
  end if;

  if not exists (
    select 1 from subscription_periods p
     where p.subscription_id = old.subscription_id and p.id <> old.id
  ) then
    raise exception
      'refusing to delete the last period of subscription % - its true cost would read as $0. Cancel the subscription instead (cancel_subscription), or delete the subscription itself.',
      old.subscription_id
      using errcode = 'restrict_violation';
  end if;

  -- Would the survivors still be contiguous? A closed period whose next
  -- surviving successor does not start the very next day is a hole in the
  -- chain, unless that successor is a 'reactivation': the stretch before it
  -- is the lawful gap migration 49 defined, and it was already there.
  select exists (
    select 1
      from subscription_periods a
      cross join lateral (
        select b.started_on, b.reason
          from subscription_periods b
         where b.subscription_id = a.subscription_id
           and b.id <> old.id
           and b.started_on > a.ended_on
         order by b.started_on
         limit 1
      ) n
     where a.subscription_id = old.subscription_id
       and a.id <> old.id
       and a.ended_on is not null
       and n.started_on > a.ended_on + 1
       and n.reason <> 'reactivation'
  ) into v_gap;

  if v_gap then
    raise exception
      'refusing to delete this period of subscription % - it would leave a gap in the chain True Cost integrates over',
      old.subscription_id
      using errcode = 'restrict_violation';
  end if;

  return old;
end $$;

comment on function tokenburn_keep_last_period() is
  'Refuses a period delete that would leave a subscription with no history, or a hole in the middle of it. A hole closed by a reactivation period is migration 49''s lawful gap and is allowed; a cascade from deleting the subscription itself is allowed through.';

-- -----------------------------------------------------------------------------
-- 3. update_subscription_plan gains p_effective_on
-- -----------------------------------------------------------------------------
-- The eight-argument signature is dropped rather than overloaded: PostgREST
-- would see two candidates for the eight-argument call and refuse both. The
-- nine-argument function defaults p_effective_on to null (= today), so every
-- existing call resolves exactly as before.
drop function if exists public.update_subscription_plan(uuid, text, text, date, billing_cadence, numeric, date, edit_intent);

create or replace function public.update_subscription_plan(
  p_subscription_id uuid,
  p_label text,
  p_catalog_plan_id text,
  p_catalog_as_of date,
  p_cadence billing_cadence,
  p_price numeric,
  p_billing_anchor date,
  p_edit_intent edit_intent default 'change',
  p_effective_on date default null
)
returns public.subscriptions
language plpgsql
set search_path = ''
as $$
declare
  v_subscription public.subscriptions;
begin
  if trim(coalesce(p_label, '')) = '' then
    raise exception 'a plan label is required';
  end if;

  if p_cadence = 'none' and p_billing_anchor is not null then
    raise exception 'a prepaid subscription cannot carry a billing anchor';
  end if;

  if p_effective_on > current_date then
    raise exception 'a future plan change is scheduled, not written';
  end if;

  select s.* into v_subscription
    from public.subscriptions s
   where s.id = p_subscription_id
     and s.user_id = auth.uid()
   for update;

  if not found then
    raise exception 'subscription not found or not owned by the current user';
  end if;

  update public.subscriptions
     set label = trim(p_label),
         catalog_plan_id = p_catalog_plan_id,
         catalog_as_of = p_catalog_as_of,
         cadence = p_cadence,
         price = p_price,
         billing_anchor = p_billing_anchor,
         is_override = p_catalog_plan_id is null,
         edit_intent = coalesce(p_edit_intent, 'change'),
         edit_effective_on = p_effective_on
   where id = p_subscription_id
     and user_id = auth.uid()
  returning * into v_subscription;

  update public.tools t
     set plan = trim(p_label)
   where t.user_id = auth.uid()
     and exists (
       select 1
         from public.subscription_tools st
        where st.subscription_id = p_subscription_id
          and st.tool_id = t.id
          and st.user_id = auth.uid()
     );

  return v_subscription;
end;
$$;

revoke all on function public.update_subscription_plan(uuid, text, text, date, billing_cadence, numeric, date, edit_intent, date) from public;
grant execute on function public.update_subscription_plan(uuid, text, text, date, billing_cadence, numeric, date, edit_intent, date) to authenticated;

comment on function public.update_subscription_plan(uuid, text, text, date, billing_cadence, numeric, date, edit_intent, date) is
  'Owner-scoped atomic plan update: subscriptions plus every linked tools.plan. subscription_period history remains trigger-owned; p_effective_on (default today) is the date the trigger records the change as of. A future date raises.';

-- -----------------------------------------------------------------------------
-- 4. restate_subscription_plan: act on a decided downgrade or upgrade
-- -----------------------------------------------------------------------------
create or replace function public.restate_subscription_plan(
  p_review_id       uuid,
  p_label           text,
  p_catalog_plan_id text,
  p_catalog_as_of   date,
  p_cadence         billing_cadence,
  p_price           numeric,
  p_effective_on    date default current_date
)
returns public.renewal_reviews
language plpgsql
set search_path = ''
as $$
declare
  v_review   public.renewal_reviews;
  v_sub      public.subscriptions;
  v_earliest date;
begin
  select r.* into v_review
    from public.renewal_reviews r
   where r.id = p_review_id
     and r.user_id = auth.uid()
   for update;

  if not found then
    raise exception 'renewal review % not found', p_review_id;
  end if;

  if v_review.status <> 'acknowledged'
     or v_review.decision is null
     or v_review.decision not in ('downgrade', 'upgrade') then
    raise exception 'only a recorded downgrade or upgrade can be restated; this review says %',
      coalesce(v_review.decision::text, 'nothing');
  end if;

  select s.* into v_sub
    from public.subscriptions s
   where s.id = v_review.subscription_id
     and s.user_id = auth.uid()
   for update;

  if not found then
    raise exception 'subscription not found or not owned by the current user';
  end if;

  if v_sub.status <> 'active' then
    raise exception 'only an active subscription can be restated; this one is %', v_sub.status;
  end if;

  -- Same wording as the trigger's own guard, raised here before anything is
  -- written so a schedule can never be dated before the recorded history.
  select min(started_on) into v_earliest
    from public.subscription_periods
   where subscription_id = v_sub.id;

  if v_earliest is not null and p_effective_on <= v_earliest then
    raise exception
      'cannot restate as of %: the earliest recorded period began on %. A plan that was already different then is a correction, not a dated change',
      p_effective_on, v_earliest;
  end if;

  if p_effective_on > current_date then
    -- Scheduled. None of these columns is in the period trigger's materiality
    -- list, so this UPDATE is a trigger no-op and the current price keeps
    -- billing. A later schedule overwrites an earlier one.
    update public.subscriptions
       set pending_plan_id      = p_catalog_plan_id,
           pending_price        = p_price,
           pending_label        = trim(p_label),
           pending_cadence      = p_cadence,
           pending_effective_on = p_effective_on,
           edit_intent          = null
     where id = v_sub.id
       and user_id = auth.uid();
  elsif trim(p_label) = v_sub.label
        and p_catalog_plan_id is not distinct from v_sub.catalog_plan_id
        and p_cadence = v_sub.cadence
        and p_price is not distinct from v_sub.price then
    -- Already restated through the editor: nothing to write.
    null;
  else
    perform public.update_subscription_plan(
      v_sub.id, p_label, p_catalog_plan_id, p_catalog_as_of, p_cadence, p_price,
      v_sub.billing_anchor, 'change', p_effective_on);

    -- A dated write supersedes any schedule.
    update public.subscriptions
       set pending_plan_id      = null,
           pending_price        = null,
           pending_label        = null,
           pending_cadence      = null,
           pending_effective_on = null
     where id = v_sub.id
       and user_id = auth.uid();
  end if;

  -- Both the t-7 and t-1 review of the cycle carry the same decision; one
  -- restatement answers every decided review on this subscription.
  update public.renewal_reviews
     set restated_at = now()
   where subscription_id = v_sub.id
     and status = 'acknowledged'
     and decision in ('downgrade', 'upgrade')
     and restated_at is null
     and user_id = auth.uid();

  select r.* into v_review
    from public.renewal_reviews r
   where r.id = p_review_id;

  return v_review;
end;
$$;

revoke all on function public.restate_subscription_plan(uuid, text, text, date, billing_cadence, numeric, date) from public;
grant execute on function public.restate_subscription_plan(uuid, text, text, date, billing_cadence, numeric, date) to authenticated;

comment on function public.restate_subscription_plan(uuid, text, text, date, billing_cadence, numeric, date) is
  'Restates the plan behind a decided downgrade or upgrade review: written through the period chain as of p_effective_on (today or past) or scheduled in pending_* (future), then restated_at is stamped. Writes Tokenburn''s ledger only. It never contacts a provider, and decide_renewal_review still records and nothing else.';

-- -----------------------------------------------------------------------------
-- 5. settle_pending_plan_changes: a schedule lands on its own day
-- -----------------------------------------------------------------------------
-- Because the effective date travels through edit_effective_on, a schedule
-- that comes due while the app is closed lands on its own date when the next
-- load settles it, not on the day the app happened to reopen.
create or replace function public.settle_pending_plan_changes()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_sub     public.subscriptions;
  v_settled integer := 0;
begin
  for v_sub in
    select s.*
      from public.subscriptions s
     where s.status = 'active'
       and s.pending_effective_on is not null
       and s.pending_effective_on <= current_date
       and s.user_id = auth.uid()
     order by s.pending_effective_on
  loop
    perform public.update_subscription_plan(
      v_sub.id,
      coalesce(v_sub.pending_label, v_sub.label),
      v_sub.pending_plan_id,
      v_sub.catalog_as_of,
      coalesce(v_sub.pending_cadence, v_sub.cadence),
      v_sub.pending_price,
      v_sub.billing_anchor,
      'change',
      v_sub.pending_effective_on);

    update public.subscriptions
       set pending_plan_id      = null,
           pending_price        = null,
           pending_label        = null,
           pending_cadence      = null,
           pending_effective_on = null
     where id = v_sub.id;

    v_settled := v_settled + 1;
  end loop;

  return v_settled;
end;
$$;

revoke all on function public.settle_pending_plan_changes() from public;
grant execute on function public.settle_pending_plan_changes() to authenticated;

comment on function public.settle_pending_plan_changes() is
  'Writes every scheduled plan change whose pending_effective_on has arrived, as of that date, and clears the schedule. Returns how many settled. Called by generate_renewal_reviews on every load.';

-- -----------------------------------------------------------------------------
-- 6. generate_renewal_reviews: settle schedules after the anchor roll
-- -----------------------------------------------------------------------------
-- Verbatim from migration 24 with one line added after the roll. Anchor roll
-- first: a kept cycle that closed since the last refresh advances the anchor
-- before anything else is derived from it, exactly as before.
create or replace function generate_renewal_reviews()
returns integer
language plpgsql
as $$
declare
  created integer;
begin
  -- Roll first, so a cycle that closed since the last refresh advances the
  -- anchor before the next renewal is derived from it.
  perform roll_due_billing_anchors();

  -- Then land any scheduled plan change whose day has come (migration 52).
  perform settle_pending_plan_changes();

  with live as (
    select
      s.id,
      s.user_id,
      tokenburn_next_renewal(s.billing_anchor, s.cadence) as renewal_on
    from subscriptions s
    where s.status = 'active'
      and s.cadence <> 'none'
      and s.billing_anchor is not null   -- null anchor: skipped, never guessed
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

comment on function generate_renewal_reviews() is
  'Raises the t-7 and t-1 review for each active subscription''s next renewal. Idempotent; settles due anchor rolls, then due scheduled plan changes (migration 52), first. plan_migration reviews come from the client, not here.';

-- -----------------------------------------------------------------------------
-- 7. renewal_queue: migration 51's view plus restated_at
-- -----------------------------------------------------------------------------
-- Verbatim from migration 51 with one column appended at the end. Dropped and
-- recreated for the reason migration 24 gives: replace cannot reshape a view.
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
  r.notified_at,
  -- migration 52 (TT-084): when a decided downgrade / upgrade was restated.
  -- Null on such a review means the card still owes Sean the restate step.
  r.restated_at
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
  'Every renewal review joined to its charge, with days_until_renewal, is_due, is_overdue, managed_via, (migration 51) notified_at and (migration 52) restated_at. Facts only; the card writes its own copy.';

grant select on renewal_queue to authenticated;
