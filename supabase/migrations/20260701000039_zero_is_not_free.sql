-- -----------------------------------------------------------------------------
-- Migration 39: stop "no cost recorded" from rendering as "free".
--
-- tokenburn_subscription_cost_in_window wrapped its sum in coalesce(..., 0), so
-- a subscription with NO subscription_periods rows returned 0 — identical to a
-- genuinely free plan. The client keeps any finite number (app.js), derive.js
-- then hits `if (!cost) return { verdict: "free", reason: "No cost — keep." }`,
-- and a $200/month plan renders as free with no error anywhere. Verified live.
--
-- Returning NULL for "I summed zero rows" restores the distinction the caller
-- already knows how to use: app.js only substitutes the window cost when it is
-- non-null, so a null falls back to the subscription's flat price — approximately
-- right, instead of confidently wrong.
--
--   no periods            -> null  -> caller falls back to the flat price
--   periods, price 0      -> 0     -> genuinely free
--
-- Also enforces the invariant that made the empty set reachable at all: the last
-- remaining period of a live subscription cannot be deleted.
-- -----------------------------------------------------------------------------

create or replace function tokenburn_subscription_cost_in_window(
  p_subscription_id uuid,
  p_start           date,
  p_end             date
) returns numeric
language sql
stable
as $$
  -- No coalesce to 0: sum() over zero rows is null, and null is the honest answer.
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
    and coalesce(p.ended_on, p_end) >= p_start;
$$;

comment on function tokenburn_subscription_cost_in_window(uuid, date, date) is
  'True cost across [p_start,p_end], prorated day by day over the real calendar. NULL means "no periods recorded" and must not be read as 0 — a free plan returns 0 because it has periods priced at 0. The initial period is unbounded to the left (see migration 32).';

-- -----------------------------------------------------------------------------
-- Guard: a live subscription must always keep at least one period.
-- -----------------------------------------------------------------------------
-- Deleting the last one is what produced the "$200/mo reads as free" state. A
-- cascade from the parent subscription is still allowed: by then the parent row
-- is gone, so history leaving with it is intentional, not an accident.
create or replace function tokenburn_keep_last_period()
returns trigger
language plpgsql
set search_path = public as $$
begin
  if not exists (select 1 from subscriptions s where s.id = old.subscription_id) then
    return old;  -- parent is going too: this is a cascade, let it through
  end if;
  if not exists (
    select 1 from subscription_periods p
     where p.subscription_id = old.subscription_id and p.id <> old.id
  ) then
    raise exception
      'refusing to delete the last period of subscription % — its true cost would read as $0. Cancel the subscription instead, or delete the subscription itself.',
      old.subscription_id
      using errcode = 'restrict_violation';
  end if;
  return old;
end $$;

drop trigger if exists subscription_periods_keep_last on subscription_periods;
create trigger subscription_periods_keep_last
  before delete on subscription_periods
  for each row execute function tokenburn_keep_last_period();
