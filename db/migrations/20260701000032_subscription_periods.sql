-- =============================================================================
-- Tokenburn — Migration 32: plan history, so an edit stops rewriting the past
-- =============================================================================
-- Today a plan change overwrites subscriptions.price in place. There is exactly
-- one price, so it is also the price for every day that came before it: raise
-- Claude Max from $200 to $250 and last month's "$1.25/hr" silently becomes
-- "$1.56/hr". The row restates a past that did not happen. That is the whole
-- reason TT-048 was undeferred — Edit means a plan change, and a plan change has
-- to write a NEW period rather than overwrite the old one.
--
-- So: one row per plan-as-it-was. subscriptions keeps holding what is true NOW
-- (nothing reading it has to change); subscription_periods holds what was true
-- THEN, and true cost over any window is summed across whichever periods that
-- window actually touches.
--
-- Two things this deliberately does NOT do:
--   * It does not fork history on a typo. A trigger cannot tell "the price went
--     up" from "I typed 20 instead of 200" — both are an UPDATE of price. So the
--     caller declares which, via subscriptions.edit_intent, and a 'correction'
--     amends the open period in place instead of opening a new one. Same shape
--     as the credit drawer's top-up-vs-correction split.
--   * It does not restate a single existing number. The daily rate is the
--     monthly equivalent / 30, so a subscription that never changed produces
--     precisely the figure it produces today. A more "accurate" divisor (30.44,
--     actual month length) would shift every historical $/hr the moment this
--     shipped, which is the exact dishonesty this migration exists to prevent.
--
-- The pending_* columns are added here because they are additive and free, but
-- nothing reads them yet — the scheduled-downgrade behaviour lands with the
-- renewal card, against a UI that exists.
--
-- Idempotent throughout: guarded types, `create table if not exists`, `add
-- column if not exists`, `create or replace` functions, and a backfill gated on
-- absence. A re-run touches zero rows.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Enumerated types
-- -----------------------------------------------------------------------------
do $$ begin
  if not exists (select 1 from pg_type where typname = 'period_reason') then
    -- Why a period ENDED and a new one began. 'initial' is the opening period —
    -- the plan as it stood when Tokenburn first learned about it, which for the
    -- backfill below is the billing anchor, not an invented date.
    create type period_reason as enum
      ('initial', 'price_change', 'plan_change', 'cadence_change', 'seat_change');
  end if;
  if not exists (select 1 from pg_type where typname = 'edit_intent') then
    -- Declared by the caller on the same UPDATE that changes the plan.
    -- 'change'     — the charge genuinely changed: close the period, open a new one.
    -- 'correction' — the stored value was wrong: amend the open period in place.
    -- null is read as 'change', so a caller that never heard of this still
    -- records history rather than silently losing it.
    create type edit_intent as enum ('change', 'correction');
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 2. subscription_periods — the plan as it was
-- -----------------------------------------------------------------------------
create table if not exists subscription_periods (
  id              uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references subscriptions(id) on delete cascade,
  label           text not null,
  catalog_plan_id text,
  price           numeric(12,2),
  currency        text not null default 'USD',
  cadence         billing_cadence not null default 'monthly',
  seats           integer not null default 1,
  seat_price      numeric(12,2),
  started_on      date not null,
  -- null = the period still running. Exactly one per subscription, enforced by
  -- the partial unique index below.
  ended_on        date,
  reason          period_reason not null default 'initial',
  created_at      timestamptz not null default now(),
  user_id         uuid default auth.uid(),
  constraint subscription_periods_dates_sane check (ended_on is null or ended_on >= started_on)
);

-- One open period per subscription. This is what makes "the current plan" a
-- single unambiguous row rather than whichever one happens to sort last.
create unique index if not exists subscription_periods_one_open
  on subscription_periods (subscription_id) where ended_on is null;

create index if not exists subscription_periods_lookup
  on subscription_periods (subscription_id, started_on);

-- -----------------------------------------------------------------------------
-- 3. Row level security — same _owner shape as renewal_reviews
-- -----------------------------------------------------------------------------
alter table subscription_periods enable row level security;

drop policy if exists subscription_periods_owner on subscription_periods;
create policy subscription_periods_owner on subscription_periods
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- -----------------------------------------------------------------------------
-- 4. Backfill — one open period per existing subscription
-- -----------------------------------------------------------------------------
-- started_on is the billing anchor (the last date the plan ACTUALLY billed,
-- user-asserted per migration 24) and falls back to the row's creation date.
-- Neither is invented; a subscription with neither is skipped rather than
-- guessed at, and picks up a period on its first edit.
insert into subscription_periods (
  subscription_id, label, catalog_plan_id, price, currency,
  cadence, seats, seat_price, started_on, reason, user_id
)
select s.id, s.label, s.catalog_plan_id, s.price, s.currency,
       s.cadence, s.seats, s.seat_price,
       coalesce(s.billing_anchor, s.created_at::date), 'initial', s.user_id
from subscriptions s
where coalesce(s.billing_anchor, s.created_at::date) is not null
  and not exists (
    select 1 from subscription_periods p where p.subscription_id = s.id
  );

-- -----------------------------------------------------------------------------
-- 5. subscriptions — pending change fields + the edit intent
-- -----------------------------------------------------------------------------
-- A scheduled downgrade shows as pending while the CURRENT price keeps billing.
-- Nothing reads these yet; they ship with the renewal card.
alter table subscriptions
  add column if not exists pending_plan_id     text,
  add column if not exists pending_price       numeric(12,2),
  add column if not exists pending_effective_on date;

-- Transient by design: the trigger below consumes it and resets it to null, so
-- it never persists a stale intent into the next edit.
alter table subscriptions
  add column if not exists edit_intent edit_intent;

-- -----------------------------------------------------------------------------
-- 6. The trigger — history that cannot be forgotten
-- -----------------------------------------------------------------------------
-- A trigger rather than an RPC on purpose. instantiate_tool is this codebase's
-- own proof that an RPC's intent and its behaviour drift apart quietly — it was
-- supposed to create a subscriptions row and never did. A rule bolted to the
-- table cannot be bypassed by a future code path that forgets it exists.
create or replace function tokenburn_subscription_period_sync()
returns trigger
language plpgsql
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

  select * into v_open
    from subscription_periods
   where subscription_id = new.id and ended_on is null
   limit 1;

  -- No open period: a subscription the backfill skipped (no anchor, no created
  -- date) or one written by a path that never recorded history. Open one from
  -- today rather than inventing a start we cannot know.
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

  -- Amend in place, do not fork, when either:
  --   * the caller declared this a correction — the stored number was wrong, so
  --     the plan-as-it-was is what changes, not the plan-as-it-is; or
  --   * the open period already starts today. Forking would need ended_on =
  --     current_date - 1 on a period that began today: a negative-length period,
  --     a lie, and a check-constraint violation. A second edit on one day is
  --     one edit.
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

drop trigger if exists subscriptions_period_sync on subscriptions;
create trigger subscriptions_period_sync
  before update on subscriptions
  for each row execute function tokenburn_subscription_period_sync();

-- -----------------------------------------------------------------------------
-- 7. Time-weighted true cost
-- -----------------------------------------------------------------------------
-- What this subscription actually cost across [p_start, p_end], prorated over
-- whichever periods that window touches. Both ends inclusive, matching
-- dollarPerActiveDay's calendar-day window (derive.js:641) — the one that had to
-- be bounded at both ends to stop "31 of the last 30 days".
--
-- Daily rate = monthly equivalent / 30. cadence 'none' is a prepaid wallet with
-- no recurring charge and contributes 0 — its money is in credit_grants, and
-- counting it here would bill it twice.
--
-- The 'initial' period is treated as UNBOUNDED to the left, and that is load
-- bearing. started_on for a backfilled row is the billing anchor — the last date
-- the plan billed, NOT the day the plan began. Claude Max's anchor is 2026-08-10,
-- so honouring it literally would cover only 9 days of a 30-day window and report
-- $60 for a $200 plan: a 70% cut to every true-cost figure on the dashboard, on
-- the day this shipped. We know the plan existed before we started recording it;
-- we just do not know since when. Reading the opening period as "since forever"
-- is both the honest answer and the one that reproduces today's flat
-- monthly_cost exactly. Every period after it has a real, observed start.
create or replace function tokenburn_subscription_cost_in_window(
  p_subscription_id uuid,
  p_start           date,
  p_end             date
) returns numeric
language sql
stable
as $$
  select coalesce(round(sum(
      (least(p_end, coalesce(p.ended_on, p_end))
       - greatest(p_start, case when p.reason = 'initial' then p_start
                                else p.started_on end) + 1)
      * (case p.cadence
           when 'annual'  then coalesce(p.price, 0) / 12.0
           when 'monthly' then coalesce(p.price, 0)
           else 0
         end) / 30.0
    ), 2), 0)
  from subscription_periods p
  where p.subscription_id = p_subscription_id
    and (p.reason = 'initial' or p.started_on <= p_end)
    and coalesce(p.ended_on, p_end) >= p_start;
$$;
