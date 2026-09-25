-- -----------------------------------------------------------------------------
-- Migration 38: two corrections to True Cost.
--
-- (1) A subscription created after migration 32 had NO subscription_periods row,
--     because subscriptions_period_sync is a BEFORE UPDATE trigger and nothing
--     ever fired on INSERT. Migration 32's backfill covered the subscriptions
--     that existed at that moment; everything onboarded since — via
--     onboard_subscription or attach_subscription_to_tools — recorded no history
--     at all, so tokenburn_subscription_cost_in_window returned exactly 0 and
--     True Cost read $0 until the plan happened to be edited.
--
-- (2) The daily rate divided by a 30-day month and a 360-day year. A $200/month
--     plan billed $206.67 in January, $186.67 in February, and $2,433.33 across
--     a year. Measured error: +3.33% / -6.67% / +1.39%.
--
-- NOT changed: the 'initial' period stays UNBOUNDED to the left. Migration 32
-- documents why at length — a backfilled started_on is the billing anchor (the
-- last date the plan billed), not the date the plan began, so reading it
-- literally would cut every true-cost figure by ~70%. That reasoning still holds.
-- -----------------------------------------------------------------------------

-- -----------------------------------------------------------------------------
-- 1. Open a period when a subscription is created.
-- -----------------------------------------------------------------------------
-- billing_anchor is the best start we have; when it is null the plan's start is
-- genuinely unknown and today is the honest placeholder. Either way the row is
-- 'initial', so the cost window still reads it as unbounded to the left.
create or replace function tokenburn_subscription_period_open()
returns trigger
language plpgsql
set search_path = public as $$
begin
  insert into subscription_periods (
    subscription_id, label, catalog_plan_id, price, currency,
    cadence, seats, seat_price, started_on, reason, user_id
  ) values (
    new.id, new.label, new.catalog_plan_id, new.price, new.currency,
    new.cadence, new.seats, new.seat_price,
    coalesce(new.billing_anchor, current_date), 'initial',
    coalesce(new.user_id, auth.uid())
  );
  return null;
end $$;

comment on function tokenburn_subscription_period_open() is
  'Opens the initial subscription_periods row on INSERT. Without it a new subscription has no history and its true cost is 0.';

drop trigger if exists subscriptions_period_open on subscriptions;
create trigger subscriptions_period_open
  after insert on subscriptions
  for each row execute function tokenburn_subscription_period_open();

-- Repair every subscription that never got one.
insert into subscription_periods (
  subscription_id, label, catalog_plan_id, price, currency,
  cadence, seats, seat_price, started_on, reason, user_id
)
select s.id, s.label, s.catalog_plan_id, s.price, s.currency,
       s.cadence, s.seats, s.seat_price,
       coalesce(s.billing_anchor, current_date), 'initial', s.user_id
from subscriptions s
where not exists (
  select 1 from subscription_periods p where p.subscription_id = s.id);

-- -----------------------------------------------------------------------------
-- 2. Prorate over the real calendar.
-- -----------------------------------------------------------------------------
-- A day on a monthly plan costs price / (days in THAT month); a day on an annual
-- plan costs price / (days in THAT year), so February and leap years land exactly.
-- Both ends inclusive, matching dollarPerActiveDay's window (derive.js).
-- cadence 'none' is a prepaid wallet with no recurring charge and contributes 0 —
-- its money lives in credit_grants, and counting it here would bill it twice.
create or replace function tokenburn_subscription_cost_in_window(
  p_subscription_id uuid,
  p_start           date,
  p_end             date
) returns numeric
language sql
stable
as $$
  select coalesce(round(sum(
      case p.cadence
        when 'monthly' then coalesce(p.price, 0)
             / extract(day from (date_trunc('month', g.day) + interval '1 month - 1 day'))::numeric
        when 'annual'  then coalesce(p.price, 0)
             / ((date_trunc('year', g.day) + interval '1 year')::date
                - date_trunc('year', g.day)::date)::numeric
        else 0
      end), 2), 0)
  from subscription_periods p
  cross join lateral generate_series(
      greatest(p_start, case when p.reason = 'initial' then p_start
                             else p.started_on end)::timestamp,
      least(p_end, coalesce(p.ended_on, p_end))::timestamp,
      interval '1 day') g(day)
  where p.subscription_id = p_subscription_id
    and (p.reason = 'initial' or p.started_on <= p_end)
    and coalesce(p.ended_on, p_end) >= p_start;
$$;

comment on function tokenburn_subscription_cost_in_window(uuid, date, date) is
  'True cost across [p_start,p_end], prorated day by day over the real calendar. The initial period is unbounded to the left (see migration 32).';
