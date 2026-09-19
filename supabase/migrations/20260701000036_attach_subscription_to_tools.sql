-- =============================================================================
-- Tokenburn — Migration 36: attach_subscription_to_tools
-- =============================================================================
-- onboard_subscription (migration 33) is the only path that creates a
-- subscriptions row, but it always creates the tool too (via instantiate_tool)
-- and therefore can only ever onboard a NEW tool. A tool created the other way
-- — instantiate_tool called directly (migration 6), which is what the helper
-- CLI's `--instantiate <slug>` (the README's own documented setup step) does —
-- has no recovery path: re-running onboard_subscription for its slug hits
-- tools_user_catalog_name_key (migration 6), because the tool already exists.
--
-- attach_subscription_to_tools is that missing recovery path: given tool_id(s)
-- that already exist and are not yet subscribed, create the charge and link
-- it, without ever calling instantiate_tool or touching `tools` identity
-- columns. Same insert shape as onboard_subscription (subscriptions then
-- subscription_tools, one function body = one transaction, so a partial
-- failure can never leave a subscription with no tool behind it or vice
-- versa), same is_override rule, same nullable-billing_anchor philosophy
-- ("I don't know yet" stays null, never guessed, mockup 6c).
--
-- Takes an array, not a single tool_id, so a future "these tools share one
-- charge" UI (subscription_tools is already many-to-one on the DB side, see
-- migration 21's Gemini/Google Flow comment) never needs a second RPC or a
-- signature change — only a client that passes more than one id. Today's only
-- caller (the dashboard's Settings Adjust panel, via pushToServer in app.js)
-- always passes a single-element array.
--
-- No `security definer`, matching onboard_subscription and
-- update_subscription_plan (migrations 33, 34) — this runs as the calling
-- `authenticated` role. Ownership is re-verified explicitly with
-- `user_id = auth.uid()` checks (belt-and-suspenders alongside the existing
-- tools_owner / subscriptions_owner / subscription_tools_owner RLS policies),
-- exactly like update_subscription_plan's own style.
--
-- "already has a subscription attached" is checked in application code below
-- (a count() against subscription_tools, behind a `for update` lock on the
-- candidate tools rows), but subscription_tools' own primary key is the
-- composite (subscription_id, tool_id) — nothing at the table level stops a
-- second subscription_tools row landing on a tool_id that already has one,
-- and subscription_tools_owner (migration 21) is a plain `for all using
-- (user_id = auth.uid())` policy, so a client can reach that table directly
-- over PostgREST and bypass this RPC's check entirely. Not a cross-user
-- hole — RLS still confines it to the caller's own rows — but the client
-- (subs.js indexSubscriptions()) already assumes one subscription per tool
-- (last-write-wins if that's ever violated), so a stray duplicate becomes a
-- silent, order-dependent display bug. The unique index below is the real
-- backstop; the application check above exists only to raise a clear error
-- instead of a raw unique-violation.
-- =============================================================================

create or replace function public.attach_subscription_to_tools(
  p_tool_ids        uuid[],                             -- existing tools.id values with no subscription yet
  p_plan_label      text,                                -- free-text plan name -> tools.plan AND subscriptions.label
  p_cadence         billing_cadence,
  p_price           numeric default null,
  p_plan_catalog_id text default null,
  p_catalog_as_of   date default null,
  p_billing_anchor  date default null,
  p_managed_via     billing_channel default 'provider_direct',
  p_primary_tool_id uuid default null                    -- subscription_tools.is_primary hint; default = p_tool_ids[1]
)
returns table(tool_id uuid, subscription_id uuid)
language plpgsql
set search_path = ''
as $$
declare
  v_ids       uuid[];
  v_owned     int;
  v_taken     int;
  v_providers int;
  v_provider  text;
  v_primary   uuid;
  new_sub_id  uuid;
begin
  -- Drop nulls, preserve caller order (unnest -> array_agg has no ordering
  -- guarantee without an explicit ORDER BY; ordinality makes it explicit,
  -- since p_tool_ids[1] / p_primary_tool_id fallback below depend on order).
  select array_agg(t order by o) into v_ids
    from unnest(p_tool_ids) with ordinality as u(t, o)
   where t is not null;

  if v_ids is null or array_length(v_ids, 1) is null then
    raise exception 'at least one tool_id is required';
  end if;

  if (select count(distinct t) from unnest(v_ids) as t) <> array_length(v_ids, 1) then
    raise exception 'duplicate tool_id in p_tool_ids';
  end if;

  if trim(coalesce(p_plan_label, '')) = '' then
    raise exception 'a plan name is required';
  end if;

  -- Same shape check subscriptions carries (subscription_cadence_shape,
  -- migration 21): a prepaid wallet has no renewal date.
  if p_cadence = 'none' and p_billing_anchor is not null then
    raise exception 'a prepaid (cadence = none) subscription cannot carry a billing anchor';
  end if;

  if p_primary_tool_id is not null and not (p_primary_tool_id = any(v_ids)) then
    raise exception 'p_primary_tool_id must be one of p_tool_ids';
  end if;
  v_primary := coalesce(p_primary_tool_id, v_ids[1]);

  -- Lock the candidate tools rows BEFORE the "already attached" check below
  -- — the same "select ... for update" idiom update_subscription_plan
  -- already uses on `subscriptions` for its own race protection. A
  -- concurrent attach_subscription_to_tools call sharing any of these
  -- tool_ids blocks here until this transaction commits or rolls back, then
  -- (under READ COMMITTED, Postgres' default) re-reads the now-committed
  -- subscription_tools state on its own next statement — so two concurrent
  -- calls through THIS function can't both succeed for the same tool_id. The
  -- `order by t.id` is deadlock-avoidance best practice, not a guarantee on
  -- its own (lock acquisition follows scan order, which an id-based `= ANY`
  -- lookup typically already matches); worst case on a genuine collision is
  -- Postgres' deadlock detector aborting one transaction, never corruption.
  -- The real, unconditional backstop — including against a client writing to
  -- subscription_tools directly, past this function entirely — is the
  -- `subscription_tools_tool_id_key` unique index created below. (This lock
  -- can't be combined with the ownership count() below: FOR UPDATE is
  -- rejected by Postgres alongside an aggregate.)
  perform 1 from public.tools t where t.id = any(v_ids) order by t.id for update;

  select count(*) into v_owned
    from public.tools t
   where t.id = any(v_ids) and t.user_id = auth.uid();
  if v_owned <> array_length(v_ids, 1) then
    raise exception 'one or more tool_ids do not exist or are not owned by the current user';
  end if;

  select count(*) into v_taken
    from public.subscription_tools st
   where st.tool_id = any(v_ids) and st.user_id = auth.uid();
  if v_taken > 0 then
    raise exception 'one or more of these tools already has a subscription attached';
  end if;

  -- A charge has one provider. Reject a mixed-provider attach outright rather
  -- than silently picking one — Gemini + Google Flow sharing one Google AI Pro
  -- charge is real (migration 21), but that's a different, still-unbuilt
  -- "attach to an EXISTING subscription" operation (Bible #38); this function
  -- only ever creates a NEW subscription, so it must not mix vendors into it.
  select count(distinct t.provider) into v_providers from public.tools t where t.id = any(v_ids);
  if v_providers <> 1 then
    raise exception 'all attached tools must share one provider';
  end if;
  select t.provider into v_provider from public.tools t where t.id = v_ids[1];

  insert into public.subscriptions
    (label, provider, catalog_plan_id, catalog_as_of, cadence, price,
     billing_anchor, managed_via, is_override, status, user_id)
  values
    (trim(p_plan_label), v_provider, p_plan_catalog_id, p_catalog_as_of, p_cadence, p_price,
     p_billing_anchor, p_managed_via, p_plan_catalog_id is null, 'active', auth.uid())
  returning id into new_sub_id;

  insert into public.subscription_tools (subscription_id, tool_id, is_primary, user_id)
  select new_sub_id, x, (x = v_primary), auth.uid()
  from unnest(v_ids) as x;

  -- Keep tools.plan mirroring the charge's label, exactly as instantiate_tool
  -- sets it at creation (migration 6) and update_subscription_plan re-syncs it
  -- on every edit (migration 34) — a tool attached here must not become the
  -- one place that label silently drifts from the charge that funds it.
  update public.tools t
     set plan = trim(p_plan_label)
   where t.id = any(v_ids) and t.user_id = auth.uid();

  return query select x, new_sub_id from unnest(v_ids) as x;
end;
$$;

revoke all on function public.attach_subscription_to_tools(uuid[], text, billing_cadence, numeric, text, date, date, billing_channel, uuid) from public;
grant execute on function public.attach_subscription_to_tools(uuid[], text, billing_cadence, numeric, text, date, date, billing_channel, uuid) to authenticated;

comment on function public.attach_subscription_to_tools(uuid[], text, billing_cadence, numeric, text, date, date, billing_channel, uuid) is
  'Attach a new charge (subscriptions + subscription_tools) to one or more EXISTING tools that have no subscription yet. Never calls instantiate_tool, so it cannot hit tools_user_catalog_name_key. Companion to onboard_subscription (33) for tools created via instantiate_tool alone (e.g. the helper CLI''s --instantiate) that never got a charge.';

-- DB-level backstop for "at most one subscription per tool" — the invariant
-- this function's own application-level check enforces, but which nothing
-- previously stopped a direct subscription_tools insert (over PostgREST,
-- past this RPC entirely) from violating. Does not restrict the many-tools/
-- one-subscription direction (Gemini + Google Flow sharing one Google AI Pro
-- charge, migration 21) — only rejects the SAME tool_id appearing twice.
-- Verified against the live hosted project before writing this migration:
-- zero existing tool_id has more than one subscription_tools row today, so
-- this is safe to add as a hard constraint, not just an index.
create unique index if not exists subscription_tools_tool_id_key
  on subscription_tools (tool_id);
