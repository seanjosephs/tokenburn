-- =============================================================================
-- Tokenburn — Migration 34: atomic subscription plan updates  [TT-052]
-- =============================================================================
-- Settings changes one economic fact that is rendered in two places:
-- subscriptions owns the charge and tools.plan is the linked tool label. This
-- RPC keeps them in one transaction. The subscription period trigger from
-- migration 32 remains the single owner of history creation/correction.

create or replace function public.update_subscription_plan(
  p_subscription_id uuid,
  p_label text,
  p_catalog_plan_id text,
  p_catalog_as_of date,
  p_cadence billing_cadence,
  p_price numeric,
  p_billing_anchor date,
  p_edit_intent edit_intent default 'change'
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
         edit_intent = coalesce(p_edit_intent, 'change')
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

revoke all on function public.update_subscription_plan(uuid, text, text, date, billing_cadence, numeric, date, edit_intent) from public;
grant execute on function public.update_subscription_plan(uuid, text, text, date, billing_cadence, numeric, date, edit_intent) to authenticated;

comment on function public.update_subscription_plan(uuid, text, text, date, billing_cadence, numeric, date, edit_intent) is
  'Owner-scoped atomic plan update: subscriptions plus every linked tools.plan. subscription_period history remains trigger-owned.';
