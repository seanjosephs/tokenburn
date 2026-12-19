-- =============================================================================
-- Tokenburn — Migration 60: cancel/reactivate lifecycle consistency,
-- shared-subscription onboarding, Antigravity catalog preset, and template sync
-- =============================================================================
-- Fixes five structural issues found in the v0.1.5 audit:
--   1. cancel_subscription left pending renewal_reviews open, left scheduled
--      pending_* changes intact, and left exclusive tools/buckets/ultra_placement
--      active — so a canceled tool stayed in Ultra and Settings top rows and kept
--      raising renewal reviews after cancellation.
--   2. generate_renewal_reviews (migration 56) only dismissed orphaned reviews on
--      active subscriptions, never on canceled ones.
--   3. reactivate_subscription refused same-day cancel -> reactivate instead of
--      reopening the period closed today, and did not restore deactivated tools.
--   4. renewal_queue reported a future next_renewal_on on canceled subscriptions.
--   5. Adding a bundled tool (Google Flow, Antigravity) onto an existing shared
--      subscription had no transactional RPC; Antigravity had no catalog preset;
--      and several catalog_bucket_templates still named retired feeds.
--
-- Idempotent throughout. Fresh-store seed companion lives in db/seed.sql.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. cancel_subscription — complete soft removal without losing cost history
-- -----------------------------------------------------------------------------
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
  v_tool_ids     uuid[];
begin
  select s.* into v_subscription
    from public.subscriptions s
   where s.id = p_subscription_id
     and s.user_id = auth.uid()
   for update;

  if not found then
    raise exception 'subscription not found or not owned by the current user';
  end if;

  if v_subscription.status <> 'canceled' then
    select * into v_open
      from public.subscription_periods
     where subscription_id = p_subscription_id and ended_on is null
     limit 1;

    if found then
      if p_effective_on < v_open.started_on then
        raise exception 'cannot cancel as of % — the current plan period began on %',
          p_effective_on, v_open.started_on;
      end if;
      update public.subscription_periods
         set ended_on = p_effective_on
       where id = v_open.id;
    end if;

    update public.subscriptions
       set status               = 'canceled',
           canceled_at          = now(),
           edit_intent          = null,
           edit_effective_on    = null,
           pending_plan_id      = null,
           pending_price        = null,
           pending_effective_on = null,
           pending_label        = null,
           pending_cadence      = null
     where id = p_subscription_id
       and user_id = auth.uid()
    returning * into v_subscription;
  end if;

  -- Dismiss any pending renewal reviews for this subscription so a canceled
  -- plan never raises a renewal mark, banner, or repeat cancel prompt.
  update public.renewal_reviews
     set status = 'dismissed'
   where subscription_id = p_subscription_id
     and user_id = auth.uid()
     and status = 'pending';

  -- Deactivate tools exclusively owned by this subscription (no other active
  -- subscription covers them), along with their buckets and Ultra placement.
  select array_agg(st.tool_id) into v_tool_ids
    from public.subscription_tools st
   where st.subscription_id = p_subscription_id
     and st.user_id = auth.uid()
     and not exists (
       select 1
         from public.subscription_tools other_st
         join public.subscriptions other_s on other_s.id = other_st.subscription_id
        where other_st.tool_id = st.tool_id
          and other_st.subscription_id <> p_subscription_id
          and other_s.status = 'active'
     );

  if coalesce(array_length(v_tool_ids, 1), 0) > 0 then
    update public.tools
       set is_active = false
     where id = any(v_tool_ids)
       and user_id = auth.uid();

    update public.limit_buckets
       set is_active = false
     where tool_id = any(v_tool_ids)
       and user_id = auth.uid();

    delete from public.ultra_placement
     where tool_id = any(v_tool_ids)
       and user_id = auth.uid();
  end if;

  return v_subscription;
end;
$$;

revoke all on function public.cancel_subscription(uuid, date) from public;
grant execute on function public.cancel_subscription(uuid, date) to authenticated;

comment on function public.cancel_subscription(uuid, date) is
  'Soft removal for a charge: status=canceled, closes the open period, clears pending scheduled changes, dismisses pending renewal reviews, and deactivates exclusive tools/buckets/Ultra placement. Deletes no history.';

-- -----------------------------------------------------------------------------
-- 2. reactivate_subscription — handles same-day reactivation and restores tools
-- -----------------------------------------------------------------------------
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
  v_tool_ids     uuid[];
begin
  select s.* into v_subscription
    from public.subscriptions s
   where s.id = p_subscription_id
     and s.user_id = auth.uid()
   for update;

  if not found then
    raise exception 'subscription not found or not owned by the current user';
  end if;

  if v_subscription.status <> 'canceled' then
    return v_subscription;
  end if;

  select max(ended_on) into v_last_ended
    from public.subscription_periods
   where subscription_id = p_subscription_id;

  if v_last_ended is not null and p_effective_on < v_last_ended then
    raise exception 'cannot reactivate as of % — the cancelled plan period ran through %',
      p_effective_on, v_last_ended;
  end if;

  -- Same-day cancel -> reactivate: reopen the period that closed today rather
  -- than refusing or creating an overlapping row.
  if v_last_ended is not null and p_effective_on = v_last_ended then
    update public.subscription_periods
       set ended_on = null
     where subscription_id = p_subscription_id
       and ended_on = v_last_ended;
  else
    insert into public.subscription_periods (
      subscription_id, label, catalog_plan_id, price, currency,
      cadence, seats, seat_price, started_on, reason, user_id
    ) values (
      v_subscription.id, v_subscription.label, v_subscription.catalog_plan_id,
      v_subscription.price, v_subscription.currency, v_subscription.cadence,
      v_subscription.seats, v_subscription.seat_price, p_effective_on,
      'reactivation', v_subscription.user_id
    );
  end if;

  update public.subscriptions
     set status      = 'active',
         canceled_at = null,
         edit_intent = null
   where id = p_subscription_id
     and user_id = auth.uid()
  returning * into v_subscription;

  select array_agg(st.tool_id) into v_tool_ids
    from public.subscription_tools st
   where st.subscription_id = p_subscription_id
     and st.user_id = auth.uid();

  if coalesce(array_length(v_tool_ids, 1), 0) > 0 then
    update public.tools
       set is_active = true
     where id = any(v_tool_ids)
       and user_id = auth.uid();

    -- Restore active buckets without resurrecting buckets retired by migrations
    -- (for catalog tools, only buckets still in catalog_bucket_templates).
    update public.limit_buckets b
       set is_active = true
      from public.tools t
     where b.tool_id = t.id
       and t.id = any(v_tool_ids)
       and b.user_id = auth.uid()
       and (
         t.catalog_id is null
         or exists (
           select 1
             from public.catalog_bucket_templates tpl
            where tpl.catalog_id = t.catalog_id
              and tpl.label = b.label
         )
       );
  end if;

  return v_subscription;
end;
$$;

revoke all on function public.reactivate_subscription(uuid, date) from public;
grant execute on function public.reactivate_subscription(uuid, date) to authenticated;

comment on function public.reactivate_subscription(uuid, date) is
  'Reopens a cancelled charge (including same-day reactivation) and restores its tools and non-retired buckets.';

-- -----------------------------------------------------------------------------
-- 3. reactivate_tool — clean inverse of retire_tool (migration 43)
-- -----------------------------------------------------------------------------
create or replace function public.reactivate_tool(p_tool_id uuid)
returns public.tools
language plpgsql
set search_path = ''
as $$
declare
  v_tool public.tools;
begin
  update public.tools
     set is_active = true
   where id = p_tool_id
     and user_id = auth.uid()
  returning * into v_tool;

  if not found then
    raise exception 'tool not found or not owned by the current user';
  end if;

  update public.limit_buckets b
     set is_active = true
   where b.tool_id = p_tool_id
     and b.user_id = auth.uid()
     and (
       v_tool.catalog_id is null
       or exists (
         select 1
           from public.catalog_bucket_templates tpl
          where tpl.catalog_id = v_tool.catalog_id
            and tpl.label = b.label
       )
     );

  return v_tool;
end;
$$;

revoke all on function public.reactivate_tool(uuid) from public;
grant execute on function public.reactivate_tool(uuid) to authenticated;

comment on function public.reactivate_tool(uuid) is
  'Inverse of retire_tool: sets is_active=true on the tool and its non-retired buckets.';

-- -----------------------------------------------------------------------------
-- 4. generate_renewal_reviews — also self-heal pending reviews on canceled subs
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

  -- Dismiss orphaned pending reviews on active subscriptions whose anchor moved
  -- (migration 56), AND dismiss any pending reviews left on canceled subscriptions.
  update renewal_reviews r
     set status = 'dismissed'
    from subscriptions s
   where s.id = r.subscription_id
     and r.status = 'pending'
     and r.decision is null
     and r.kind in ('t_minus_7', 't_minus_1')
     and (
       s.status = 'canceled'
       or (
         s.status = 'active'
         and r.renewal_on > current_date
         and r.renewal_on is distinct from tokenburn_next_renewal(s.billing_anchor, s.cadence)
       )
     );

  with live as (
    select
      s.id,
      s.user_id,
      tokenburn_next_renewal(s.billing_anchor, s.cadence) as renewal_on
    from subscriptions s
    where s.status = 'active'
      and s.cadence <> 'none'
      and s.billing_anchor is not null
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
-- 5. renewal_queue — canceled subscriptions have no next_renewal_on
-- -----------------------------------------------------------------------------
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
  s.catalog_plan_id,
  s.is_override,
  case when s.status = 'canceled' then null
       else tokenburn_next_renewal(s.billing_anchor, s.cadence)
  end                                    as next_renewal_on,
  pt.name                                as primary_tool,
  r.notified_at,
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

grant select on renewal_queue to authenticated;

-- -----------------------------------------------------------------------------
-- 6. onboard_tool_on_subscription — attach a bundled catalog tool to an existing
--    subscription (e.g., Antigravity or Google Flow onto Google AI Pro)
-- -----------------------------------------------------------------------------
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
  'Instantiate a catalog tool and link it to an existing subscription in one transaction so bundled tools share one charge.';

-- -----------------------------------------------------------------------------
-- 7. Antigravity catalog preset + template metadata sync
-- -----------------------------------------------------------------------------
insert into tool_catalog (slug, provider, name, description, default_method, default_feasibility, docs_url)
values (
  'antigravity',
  'Google',
  'Antigravity',
  'Google Antigravity agent platform; Gemini 5h/weekly + separate partner-model (Claude/GPT) pools',
  'api_endpoint',
  'easy',
  'https://antigravity.google/docs'
)
on conflict (slug) do update set
  description         = excluded.description,
  default_method      = excluded.default_method,
  default_feasibility = excluded.default_feasibility,
  docs_url            = excluded.docs_url;

insert into catalog_bucket_templates
  (catalog_id, label, kind, reset_kind, intent, feed_style, unit,
   default_allotment, default_low_balance_threshold, reset_interval,
   method, feasibility, source_locator, notes, cadence_seconds)
select id, 'Gemini · 5-hour', 'renewing_allotment'::bucket_kind, 'rolling'::reset_kind,
       'maximize'::bucket_intent, 'snapshot'::feed_style, 'percent'::usage_unit,
       null::numeric, null::numeric, interval '5 hours',
       'api_endpoint'::ingest_method, 'easy'::feasibility,
       'agy usage (Antigravity CLI), via the Tokenburn helper',
       'Shared compute pool across Gemini models inside Antigravity (separate from gemini.google.com/usage).',
       300
  from tool_catalog where slug = 'antigravity'
union all
select id, 'Gemini · weekly', 'renewing_allotment', 'rolling',
       'maximize', 'snapshot', 'percent',
       null, null, interval '7 days',
       'api_endpoint', 'easy',
       'agy usage (Antigravity CLI), via the Tokenburn helper',
       'Cumulative weekly Gemini model cap inside Antigravity.',
       300
  from tool_catalog where slug = 'antigravity'
union all
select id, 'Partner models', 'renewing_allotment', 'rolling',
       'maximize', 'snapshot', 'percent',
       null, null, interval '5 hours',
       'api_endpoint', 'easy',
       'agy usage (Antigravity CLI), via the Tokenburn helper',
       'Separate rate-limit pool for Claude and GPT models hosted inside Antigravity (does not draw from direct Anthropic or OpenAI plans).',
       300
  from tool_catalog where slug = 'antigravity'
on conflict (catalog_id, label) do nothing;

-- Sync stale catalog_bucket_templates metadata on existing stores (mirrors seed.sql).
update catalog_bucket_templates t
   set method          = 'api_endpoint',
       feasibility     = 'easy',
       source_locator  = 'codex app-server account/rateLimits/read, via the Tokenburn helper (rollout log fallback)',
       cadence_seconds = 300
  from tool_catalog c
 where t.catalog_id = c.id
   and c.slug = 'chatgpt'
   and t.label = 'weekly cap';

update catalog_bucket_templates t
   set source_locator = 'app.heygen.com credits panel (passive visit scrape) or manual balance in Settings'
  from tool_catalog c
 where t.catalog_id = c.id
   and c.slug = 'heygen'
   and t.label = 'credits';

update catalog_bucket_templates t
   set default_allotment = 15
  from tool_catalog c
 where t.catalog_id = c.id
   and c.slug = 'github-copilot'
   and t.label = 'monthly credits';

update tool_catalog
   set description         = 'Manual balance tracking (API balance is dashboard-only; no free read-only balance endpoint)',
       default_method      = 'manual',
       default_feasibility = 'manual'
 where slug = 'perplexity-api';

update catalog_bucket_templates t
   set method         = 'manual',
       feasibility    = 'manual',
       source_locator = 'Settings > Edit > Credits (balance is dashboard-only)'
  from tool_catalog c
 where t.catalog_id = c.id
   and c.slug = 'perplexity-api'
   and t.label = 'API balance';

-- -----------------------------------------------------------------------------
-- 8. Backfill: already-canceled subscriptions (e.g., canceled before migration 60)
--    have their exclusive tools, buckets, and ultra_placement cleaned up so they
--    stop showing on Ultra and move cleanly into the Settings Archive.
-- -----------------------------------------------------------------------------
with canceled_exclusive as (
  select st.tool_id
    from subscription_tools st
    join subscriptions s on s.id = st.subscription_id
   where s.status = 'canceled'
     and not exists (
       select 1
         from subscription_tools other_st
         join subscriptions other_s on other_s.id = other_st.subscription_id
        where other_st.tool_id = st.tool_id
          and other_s.id <> s.id
          and other_s.status <> 'canceled'
     )
)
update tools
   set is_active = false
 where id in (select tool_id from canceled_exclusive)
   and is_active = true;

with canceled_exclusive as (
  select st.tool_id
    from subscription_tools st
    join subscriptions s on s.id = st.subscription_id
   where s.status = 'canceled'
     and not exists (
       select 1
         from subscription_tools other_st
         join subscriptions other_s on other_s.id = other_st.subscription_id
        where other_st.tool_id = st.tool_id
          and other_s.id <> s.id
          and other_s.status <> 'canceled'
     )
)
update limit_buckets
   set is_active = false
 where tool_id in (select tool_id from canceled_exclusive)
   and is_active = true;

delete from ultra_placement
 where tool_id in (select id from tools where is_active = false);
