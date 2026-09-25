-- =============================================================================
-- Tokenburn — Migration 49: reactivate a cancelled plan, gap and all  [TT-069]
-- =============================================================================
-- The inverse of cancel_subscription (migration 43). Cancel closes the open
-- period and sets status='canceled'; reactivate opens a NEW period from the
-- reactivation date and sets status='active'. The stretch between the old
-- period's ended_on and the new period's started_on is a real gap — the plan
-- genuinely was not billing then — so this migration also declares that such a
-- gap is lawful history via a dedicated period_reason of 'reactivation'.
-- (Sean's ruling 2026-08-31: a cancel→reactivate gap is lawful history.)
--
-- Two traps this avoids:
--   * It must NOT mint an 'initial' period. tokenburn_subscription_cost_in_window
--     reads 'initial' as unbounded to the LEFT (migration 32/43), so an 'initial'
--     reactivation period would re-bill the plan across all of history — the same
--     trap migration 43 section 1 guards for edits. 'reactivation' is bounded at
--     started_on, so the gap before it costs exactly 0.
--   * It must NOT flip status through an UPDATE carrying a material field. status
--     is not in the period trigger's materiality list, so a status-only flip is a
--     trigger no-op; the new period is inserted here directly, before the flip.
-- Idempotent: reactivating a non-cancelled plan is a no-op. Additive: existing
-- app boots unchanged (new enum value + new function only).
-- =============================================================================

-- Bounded-left, unlike 'initial'. Precedented by migrations 22 and 31, which add
-- enum values the same way. Kept as its own statement so it commits before the
-- function that references it is ever called.
alter type period_reason add value if not exists 'reactivation';

create or replace function public.reactivate_subscription(
  p_subscription_id uuid,
  p_effective_on    date default current_date
)
returns public.subscriptions
language plpgsql
set search_path = ''
as $$
declare
  v_subscription public.subscriptions;
  v_last_ended   date;
begin
  select s.* into v_subscription
    from public.subscriptions s
   where s.id = p_subscription_id
     and s.user_id = auth.uid()
   for update;

  if not found then
    raise exception 'subscription not found or not owned by the current user';
  end if;

  -- Idempotent: only a cancelled plan reactivates.
  if v_subscription.status <> 'canceled' then
    return v_subscription;
  end if;

  -- The reactivation must begin after the cancelled history ends, or it would
  -- overlap a closed period (subscription_periods stays gap-or-touch, never
  -- double-billed).
  select max(ended_on) into v_last_ended
    from public.subscription_periods
   where subscription_id = p_subscription_id;

  if v_last_ended is not null and p_effective_on <= v_last_ended then
    raise exception 'cannot reactivate as of % — the cancelled plan period ran through %',
      p_effective_on, v_last_ended;
  end if;

  -- Open a fresh period. reason='reactivation' keeps it bounded to the left, so
  -- the gap between v_last_ended and p_effective_on genuinely costs 0.
  insert into public.subscription_periods (
    subscription_id, label, catalog_plan_id, price, currency,
    cadence, seats, seat_price, started_on, reason, user_id
  ) values (
    v_subscription.id, v_subscription.label, v_subscription.catalog_plan_id,
    v_subscription.price, v_subscription.currency, v_subscription.cadence,
    v_subscription.seats, v_subscription.seat_price, p_effective_on,
    'reactivation', v_subscription.user_id
  );

  -- Status-only flip: not in the period trigger's materiality list, so it does
  -- not fork, amend, or gap the chain the insert above just extended.
  update public.subscriptions
     set status      = 'active',
         canceled_at = null,
         edit_intent = null
   where id = p_subscription_id
     and user_id = auth.uid()
  returning * into v_subscription;

  return v_subscription;
end;
$$;

revoke all on function public.reactivate_subscription(uuid, date) from public;
grant execute on function public.reactivate_subscription(uuid, date) to authenticated;

comment on function public.reactivate_subscription(uuid, date) is
  'Reopens a cancelled charge: status=active plus a new open period from p_effective_on with reason=reactivation. The stretch since cancellation is a lawful gap that costs 0; nothing before it is re-billed.';
