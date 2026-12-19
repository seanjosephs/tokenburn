-- =============================================================================
-- Tokenburn Migration 66: monthly credit pools follow the billing anchor
-- =============================================================================
-- Owner decision (2026-12-19): when onboarding a tool with a known
-- billing_anchor (last-billed date), fixed-reset pools with a cycle of at least
-- one month should anchor on that billing date rather than the day the tool
-- was added. Daily fixed pools (e.g. daily credits) keep their day anchor.
--
-- Applies to both onboarding RPCs:
--   1. onboard_subscription (migration 33)
--   2. onboard_tool_on_subscription (migration 60)
--
-- Idempotent: create or replace function preserves signatures and permissions.
-- =============================================================================

create or replace function public.onboard_subscription(
  p_slug            text,
  p_plan_label      text,
  p_cadence         public.billing_cadence,
  p_price           numeric default null,
  p_plan_catalog_id text default null,
  p_catalog_as_of   date default null,
  p_billing_anchor  date default null,
  p_managed_via     public.billing_channel default 'provider_direct'
)
returns table(tool_id uuid, subscription_id uuid)
language plpgsql
set search_path = ''
as $$
declare
  c           public.tool_catalog;
  new_tool_id uuid;
  new_sub_id  uuid;
begin
  select * into c from public.tool_catalog where slug = p_slug;
  if not found then
    raise exception 'tool_catalog slug % not found', p_slug;
  end if;

  if trim(coalesce(p_plan_label, '')) = '' then
    raise exception 'a plan name is required';
  end if;

  if p_cadence = 'none' and p_billing_anchor is not null then
    raise exception 'a prepaid (cadence = none) subscription cannot carry a billing anchor';
  end if;

  new_tool_id := public.instantiate_tool(p_slug, p_plan_label);

  if p_billing_anchor is not null then
    update public.limit_buckets
       set anchor_at = (p_billing_anchor::timestamp at time zone 'UTC')
     where public.limit_buckets.tool_id = new_tool_id
       and reset_kind = 'fixed'::public.reset_kind
       and reset_interval >= interval '1 mon';
  end if;

  insert into public.subscriptions
    (label, provider, catalog_plan_id, catalog_as_of, cadence, price,
     billing_anchor, managed_via, is_override, status, user_id)
  values
    (p_plan_label, c.provider, p_plan_catalog_id, p_catalog_as_of, p_cadence, p_price,
     p_billing_anchor, p_managed_via, p_plan_catalog_id is null, 'active', auth.uid())
  returning id into new_sub_id;

  insert into public.subscription_tools (subscription_id, tool_id, is_primary, user_id)
  values (new_sub_id, new_tool_id, true, auth.uid());

  return query select new_tool_id, new_sub_id;
end;
$$;

comment on function public.onboard_subscription(text, text, public.billing_cadence, numeric, text, date, date, public.billing_channel) is
  'Onboard a catalog tool that has no subscription yet: creates the tool + buckets (instantiate_tool), anchors monthly+ fixed pools on p_billing_anchor when supplied, and creates the charge as one transaction.';

create or replace function public.onboard_tool_on_subscription(
  p_slug            text,
  p_subscription_id uuid
)
returns table(tool_id uuid, subscription_id uuid)
language plpgsql
set search_path = ''
as $$
declare
  v_sub       public.subscriptions;
  new_tool_id uuid;
  has_primary boolean;
begin
  select s.* into v_sub
    from public.subscriptions s
   where s.id = p_subscription_id
     and s.user_id = auth.uid()
   for update;

  if not found then
    raise exception 'subscription not found or not owned by the current user';
  end if;

  new_tool_id := public.instantiate_tool(p_slug, v_sub.label);

  if v_sub.billing_anchor is not null then
    update public.limit_buckets
       set anchor_at = (v_sub.billing_anchor::timestamp at time zone 'UTC')
     where public.limit_buckets.tool_id = new_tool_id
       and reset_kind = 'fixed'::public.reset_kind
       and reset_interval >= interval '1 mon';
  end if;

  select exists (
    select 1 from public.subscription_tools st
     where st.subscription_id = p_subscription_id and st.is_primary
  ) into has_primary;

  insert into public.subscription_tools (subscription_id, tool_id, is_primary, user_id)
  values (p_subscription_id, new_tool_id, not has_primary, auth.uid());

  return query select new_tool_id, p_subscription_id;
end;
$$;

revoke all on function public.onboard_tool_on_subscription(text, uuid) from public;
grant execute on function public.onboard_tool_on_subscription(text, uuid) to authenticated;

comment on function public.onboard_tool_on_subscription(text, uuid) is
  'Instantiate a catalog tool, anchor monthly+ fixed pools on the subscription billing_anchor when supplied, and link it to an existing subscription in one transaction.';
