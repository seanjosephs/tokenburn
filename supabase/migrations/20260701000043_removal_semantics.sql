-- =============================================================================
-- Tokenburn — Migration 43: removal that never destroys cost history  [TT-061]
-- =============================================================================
-- Product Bible #42: removal is SOFT for anything carrying cost — the row stays,
-- its status changes, and its open period is closed — and HARD for readings and
-- credit grants, which are discrete records a user may simply have entered wrong.
--
-- Why soft, concretely. The FK graph is built for cascade, and cascade is
-- exactly wrong here:
--
--   subscription_periods.subscription_id -> subscriptions   ON DELETE CASCADE
--   subscription_tools.tool_id           -> tools           ON DELETE CASCADE
--   limit_buckets.tool_id                -> tools           ON DELETE CASCADE
--   readings.bucket_id / credit_grants.bucket_id -> limit_buckets CASCADE
--
-- So `delete from subscriptions` takes the entire period chain with it, and every
-- True Cost figure that ever depended on it silently becomes a different number.
-- Deleting a tool additionally takes its buckets, its readings, and its credit
-- grants — money the user typed in by hand. Nothing in this migration deletes.

-- -----------------------------------------------------------------------------
-- 1. The period trigger must not resurrect a cancelled plan.
-- -----------------------------------------------------------------------------
-- tokenburn_subscription_period_sync has a `not found` branch that opens a fresh
-- 'initial' period whenever a material edit lands on a subscription with no open
-- period. That branch exists for rows the migration-32 backfill skipped — but a
-- cancelled subscription ALSO has no open period, by design. Editing one would
-- therefore mint a new 'initial' period, and because the cost function reads
-- 'initial' as unbounded to the LEFT, that single row would re-bill the plan
-- across all of history. Cancelled rows now return before that branch.
create or replace function tokenburn_subscription_period_sync()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_material boolean;
  v_open     subscription_periods%rowtype;
  v_reason   period_reason;
begin
  v_material :=
       new.price           is distinct from old.price
    or new.catalog_plan_id is distinct from old.catalog_plan_id
    or new.cadence         is distinct from old.cadence
    or new.seats           is distinct from old.seats
    or new.seat_price      is distinct from old.seat_price
    or new.label           is distinct from old.label;

  if not v_material then
    new.edit_intent := null;
    return new;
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
    new.edit_intent := null;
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
    new.edit_intent := null;
    return new;
  end if;

  v_reason := case
    when new.catalog_plan_id is distinct from old.catalog_plan_id then 'plan_change'
    when new.cadence         is distinct from old.cadence         then 'cadence_change'
    when new.seats is distinct from old.seats
      or new.seat_price is distinct from old.seat_price           then 'seat_change'
    else 'price_change'
  end;

  if coalesce(new.edit_intent, 'change') = 'correction'
     or v_open.started_on >= current_date then
    update subscription_periods
       set label           = new.label,
           catalog_plan_id = new.catalog_plan_id,
           price           = new.price,
           currency        = new.currency,
           cadence         = new.cadence,
           seats           = new.seats,
           seat_price      = new.seat_price
     where id = v_open.id;
    new.edit_intent := null;
    return new;
  end if;

  update subscription_periods
     set ended_on = current_date - 1
   where id = v_open.id;

  insert into subscription_periods (
    subscription_id, label, catalog_plan_id, price, currency,
    cadence, seats, seat_price, started_on, reason, user_id
  ) values (
    new.id, new.label, new.catalog_plan_id, new.price, new.currency,
    new.cadence, new.seats, new.seat_price, current_date, v_reason,
    coalesce(new.user_id, auth.uid())
  );

  new.edit_intent := null;
  return new;
end $$;

-- -----------------------------------------------------------------------------
-- 2. cancel_subscription — the plan stops billing; its past stays computable.
-- -----------------------------------------------------------------------------
-- Closes the open period at p_effective_on rather than deleting it, so every
-- window that ended before the cancellation returns exactly what it returned
-- before, and every window after it returns 0 — not null, and not a stale
-- monthly figure that keeps accruing forever.
create or replace function public.cancel_subscription(
  p_subscription_id uuid,
  p_effective_on    date default current_date
)
returns public.subscriptions
language plpgsql
set search_path = ''
as $$
declare
  v_subscription public.subscriptions;
  v_open         public.subscription_periods%rowtype;
begin
  select s.* into v_subscription
    from public.subscriptions s
   where s.id = p_subscription_id
     and s.user_id = auth.uid()
   for update;

  if not found then
    raise exception 'subscription not found or not owned by the current user';
  end if;

  -- Idempotent: cancelling twice is a no-op, not a second closed period.
  if v_subscription.status = 'canceled' then
    return v_subscription;
  end if;

  select * into v_open
    from public.subscription_periods
   where subscription_id = p_subscription_id and ended_on is null
   limit 1;

  if found then
    -- A period cannot end before it began (subscription_periods_dates_sane).
    if p_effective_on < v_open.started_on then
      raise exception 'cannot cancel as of % — the current plan period began on %',
        p_effective_on, v_open.started_on;
    end if;
    update public.subscription_periods
       set ended_on = p_effective_on
     where id = v_open.id;
  end if;

  update public.subscriptions
     set status      = 'canceled',
         canceled_at = now(),
         edit_intent = null
   where id = p_subscription_id
     and user_id = auth.uid()
  returning * into v_subscription;

  return v_subscription;
end;
$$;

revoke all on function public.cancel_subscription(uuid, date) from public;
grant execute on function public.cancel_subscription(uuid, date) to authenticated;

comment on function public.cancel_subscription(uuid, date) is
  'Soft removal for a charge: status=canceled and the open period closed at p_effective_on. Deletes nothing, so past True Cost is unchanged and future windows read 0.';

-- -----------------------------------------------------------------------------
-- 3. retire_tool — stop tracking a tool without losing what it cost.
-- -----------------------------------------------------------------------------
-- is_active=false rather than DELETE, because deleting a tool cascades through
-- limit_buckets into readings AND credit_grants. Its subscription is left alone:
-- a charge shared by two tools must not stop being a charge because one of them
-- was retired. Cancelling the charge is a separate, deliberate act.
create or replace function public.retire_tool(p_tool_id uuid)
returns public.tools
language plpgsql
set search_path = ''
as $$
declare
  v_tool public.tools;
begin
  update public.tools
     set is_active = false
   where id = p_tool_id
     and user_id = auth.uid()
  returning * into v_tool;

  if not found then
    raise exception 'tool not found or not owned by the current user';
  end if;

  update public.limit_buckets
     set is_active = false
   where tool_id = p_tool_id
     and user_id = auth.uid();

  return v_tool;
end;
$$;

revoke all on function public.retire_tool(uuid) from public;
grant execute on function public.retire_tool(uuid) to authenticated;

comment on function public.retire_tool(uuid) is
  'Soft removal for a tool: is_active=false on the tool and its buckets. Readings, credit grants and any shared subscription are left intact.';

-- -----------------------------------------------------------------------------
-- 4. Reading and credit-grant removal stays HARD; period removal stays guarded.
-- -----------------------------------------------------------------------------
-- Readings and credit grants are discrete records a user may simply have entered
-- wrong, so a plain DELETE is right for them and nothing here restricts it.
--
-- subscription_periods is different: it is the series True Cost integrates over.
-- Migration 39 already refuses to delete a subscription's LAST period. That
-- guard counts rows, though, and coverage is what actually matters — deleting a
-- period from the MIDDLE leaves two siblings and a hole, and the cost function
-- integrates straight across it and under-reports. This extends the same
-- function rather than adding a second guard beside it, so there stays exactly
-- one rule about removing a period, including its cascade escape hatch.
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

  -- Would the survivors still be contiguous? A closed period whose successor no
  -- longer starts the very next day is a hole in the chain.
  select exists (
    select 1
      from subscription_periods a
     where a.subscription_id = old.subscription_id
       and a.id <> old.id
       and a.ended_on is not null
       and exists (
         select 1 from subscription_periods b
          where b.subscription_id = a.subscription_id
            and b.id <> old.id
            and b.started_on > a.ended_on + 1)
       and not exists (
         select 1 from subscription_periods x
          where x.subscription_id = a.subscription_id
            and x.id <> old.id
            and x.started_on = a.ended_on + 1)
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
  'Refuses a period delete that would leave a subscription with no history, or a hole in the middle of it. A cascade from deleting the subscription itself is allowed through.';

-- -----------------------------------------------------------------------------
-- 5. A cancelled plan costs 0 after it ends — not "unknown".
-- -----------------------------------------------------------------------------
-- Migration 39 made this function return NULL when it summed zero rows, because
-- "no periods recorded" and "genuinely free" had collapsed into the same 0 and a
-- $200/mo plan was rendering as free. Its contract:
--
--   no periods       -> null -> the caller falls back to the flat price
--   periods, price 0 -> 0    -> genuinely free
--
-- Cancellation introduces a third case that contract never anticipated: periods
-- DO exist, but none of them cover the window, because the plan ended before it
-- began. That also sums zero rows, so it also returned null — and null sends the
-- caller back to the flat price. A cancelled $100/mo plan would therefore keep
-- reporting ~$100/mo for every month after it ended, forever: exactly the
-- confidently-wrong number migration 39 was written to abolish, arriving through
-- a different door.
--
-- The distinction that fixes it is whether the subscription has ANY history:
--
--   no periods at all          -> null -> unknown, fall back (migration 39, kept)
--   periods, none in window    -> 0    -> it genuinely cost nothing then
--   periods in window, price 0 -> 0    -> genuinely free (migration 39, kept)
create or replace function tokenburn_subscription_cost_in_window(
  p_subscription_id uuid,
  p_start           date,
  p_end             date
) returns numeric
language sql
stable
as $$
  select case
    when not exists (
      select 1 from subscription_periods p where p.subscription_id = p_subscription_id
    ) then null
    else coalesce((
      select round(sum(
          case p.cadence
            when 'monthly' then coalesce(p.price, 0)
                 / extract(day from (date_trunc('month', g.day) + interval '1 month - 1 day'))::numeric
            when 'annual'  then coalesce(p.price, 0)
                 / ((date_trunc('year', g.day) + interval '1 year')::date
                    - date_trunc('year', g.day)::date)::numeric
            else 0
          end), 2)
      from subscription_periods p
      cross join lateral generate_series(
          greatest(p_start, case when p.reason = 'initial' then p_start
                                 else p.started_on end)::timestamp,
          least(p_end, coalesce(p.ended_on, p_end))::timestamp,
          interval '1 day') g(day)
      where p.subscription_id = p_subscription_id
        and (p.reason = 'initial' or p.started_on <= p_end)
        and coalesce(p.ended_on, p_end) >= p_start
    ), 0)
  end;
$$;

comment on function tokenburn_subscription_cost_in_window(uuid, date, date) is
  'True cost across [p_start,p_end], prorated day by day over the real calendar. NULL only when the subscription has no recorded history at all; 0 when it has history that does not reach this window (a cancelled plan) or genuinely cost nothing.';
