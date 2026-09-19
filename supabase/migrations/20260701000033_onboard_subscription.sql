-- =============================================================================
-- Tokenburn — Migration 33: onboard_subscription  [TT-051 remainder]
-- =============================================================================
-- instantiate_tool (migration 6) creates a tools row + its buckets + its
-- ingestion sources from a catalog preset. It has never touched `subscriptions`
-- or `subscription_tools` — migration 32's comment on
-- tokenburn_subscription_period_sync() already names this as a known failure
-- mode ("instantiate_tool ... was supposed to create a subscriptions row and
-- never did"). So this is a new function, not an extension of instantiate_tool:
-- overloading a narrowly-named helper with a second, silently-gated behavior is
-- the exact shape of that prior drift.
--
-- onboard_subscription wraps instantiate_tool and adds the charge in the same
-- transaction — a tool with buckets but no subscription (or a subscription
-- with no tool behind it) is not a state a partial failure can leave behind,
-- because a plpgsql function body is one transaction.
--
-- Field mapping mirrors the client's existing write path (dashboard/src/subs.js
-- subscriptionPatchFromConf, used by the Edit flow): cadence, price,
-- catalog_plan_id/catalog_as_of only when a catalog plan was actually picked,
-- billing_anchor left null rather than guessed. is_override follows the same
-- rule app.js's pushToServer already applies: true whenever there is no
-- catalog_plan_id, because the price is Sean's own figure, not the catalog's.
--
-- billing_anchor stays nullable by design (mockup 6c, "I don't know yet") —
-- generate_renewal_reviews() (migration 24) already skips a null anchor, so no
-- renewal review is raised for a subscription onboarded without one. Nothing
-- here has to special-case that; it falls out of behavior that already exists.
--
-- Google's shared-charge case (mockup 6d, attaching Google Flow to an existing
-- Google AI Pro subscription rather than creating a new one) is deliberately
-- NOT this function's job — Bible #38: one vendor's shape gets a hardcoded
-- special case when it's actually built, not a general "does a matching charge
-- already exist" detector here.
-- =============================================================================

create or replace function onboard_subscription(
  p_slug            text,                             -- tool_catalog.slug
  p_plan_label      text,                              -- free-text plan name -> tools.plan AND subscriptions.label
  p_cadence         billing_cadence,                   -- 'monthly' | 'annual' | 'none' (Monthly / Yearly / Prepaid)
  p_price           numeric default null,              -- what is ACTUALLY charged per period; null only when cadence = 'none'
  p_plan_catalog_id text default null,                 -- catalog.js plan id, when a preset was picked
  p_catalog_as_of   date default null,                 -- the catalog.js snapshot date the preset came from
  p_billing_anchor  date default null,                 -- last-billed date; null = "I don't know yet" (mockup 6c)
  p_managed_via     billing_channel default 'provider_direct'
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

  -- Same constraint subscriptions carries (subscription_cadence_shape,
  -- migration 21): a prepaid wallet has no renewal date. Caught here rather
  -- than surfaced as a raw check-constraint violation from the insert below.
  if p_cadence = 'none' and p_billing_anchor is not null then
    raise exception 'a prepaid (cadence = none) subscription cannot carry a billing anchor';
  end if;

  new_tool_id := public.instantiate_tool(p_slug, p_plan_label);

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

comment on function onboard_subscription(text, text, billing_cadence, numeric, text, date, date, billing_channel) is
  'Onboard a catalog tool that has no subscription yet: creates the tool + buckets (instantiate_tool) and the charge (subscriptions + subscription_tools) as one transaction. The only path that inserts into subscriptions outside of migration 21''s one-time backfill.';
