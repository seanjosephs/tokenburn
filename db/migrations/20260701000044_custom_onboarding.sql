-- =============================================================================
-- Tokenburn — Migration 44: onboard_custom_subscription  [TT-071]
-- =============================================================================
-- Every path into `tools` so far starts from a catalog preset. instantiate_tool
-- (migration 6) copies a tool_catalog row and its bucket templates;
-- onboard_subscription (33) wraps that and adds the charge;
-- attach_subscription_to_tools (36) is the recovery path for a tool that already
-- exists. All three need a slug. There is no way to track a platform Tokenburn
-- has never heard of — which is most of what a person actually pays for.
--
-- This is that path: a name, a provider, a number, and (optionally) the date it
-- refills. Everything else is DERIVED, because the five things above are what a
-- receipt actually tells you, and the ten NOT NULL enum columns underneath are
-- not questions a user can answer.
--
-- -----------------------------------------------------------------------------
-- WHY A NEW NAME AND NOT AN OVERLOAD OF onboard_subscription
-- -----------------------------------------------------------------------------
-- Because the local API dispatcher cannot address an overload, and would break
-- the SHIPPED catalog path if one existed. local/src/postgrest.mjs:161-176
-- resolves an RPC by proname alone —
--
--     where n.nspname = 'public' and p.proname = $1      -- no ORDER BY
--     const declared = (r.rows[0].names || []).filter(...)
--
-- — and then binds named arguments against whichever row Postgres happened to
-- return first. With two onboard_subscription rows in pg_proc, the existing
-- eight-argument call from the Settings catalog grid silently loses every
-- argument that is not in the chosen row's proargnames (measured: p_slug and
-- p_plan_label vanish, and the call errors as "function does not exist"). Which
-- of the two paths breaks is pg_proc scan order — i.e. a coin flip.
--
-- Migration 33's own header made the same argument from the other direction:
-- "overloading a narrowly-named helper with a second, silently-gated behavior is
-- the exact shape of that prior drift." A sibling function, same insert shape,
-- same one-body-one-transaction guarantee, a name the dispatcher can resolve.
--
-- -----------------------------------------------------------------------------
-- THE DERIVATION, AND THE DEFENCE OF EACH BRANCH
-- -----------------------------------------------------------------------------
-- Two inputs decide the shape: does it refill on a date, and does what you did
-- not spend carry over. That is three real pools:
--
--   no reset date              -> prepaid_balance / none / conserve
--                                 A wallet you top up. It has no cycle, so
--                                 nothing is stranded by a clock, and spending
--                                 it costs real money -> conserve.
--                                 THE ONLY BRANCH THAT GETS AN OPENING READING:
--                                 with no cycle, the number you typed IS the
--                                 balance right now, and nothing else will ever
--                                 say so.
--
--   reset date, no rollover    -> renewing_allotment / fixed / maximize
--                                 A grant that expires on a date. Unused
--                                 capacity vanishes -> maximize. This is the
--                                 product's whole thesis.
--
--   reset date, WITH rollover  -> prepaid_balance / fixed / conserve
--                                 rollover = true, rollover_periods = 1.
--                                 The Agent Opus shape, verbatim from the live
--                                 row: a grant that refills on a date AND
--                                 accumulates. It is NOT use-it-or-lose-it —
--                                 what you skip this month is still there next
--                                 month — so 'maximize' would nag about
--                                 "underutilized" credits that were never at
--                                 risk. It behaves like a wallet that gets topped
--                                 up, which is what prepaid_balance/conserve
--                                 describes. rollover_periods = 1 is migration
--                                 22's scale ("survives one extra cycle") and
--                                 matches what Agent Opus carries today.
--
-- WHY NO OPENING READING ON THE TWO DATED BRANCHES. An opening reading would say
-- "0% used" against a window the typed anchor says is already most of the way
-- through — so bucket_status would compute elapsed_frac high, used_percent zero,
-- and badge USE IT OR LOSE IT the second the tool was created (measured:
-- alert_level 'warning' on a grant added seconds earlier). With no reading,
-- remaining / used / used_percent are all null, alert_level is 'no_data', and
-- no pace verdict is fabricated. Bible #43's spirit: no history is not the same
-- claim as zero.
--
-- reset_interval is ALWAYS '1 mon' on a dated branch, never derived from the
-- billing cadence. Live data falsifies that shortcut: HeyGen Creator bills
-- ANNUALLY ($288/yr) and grants MONTHLY. The grant clock and the billing clock
-- are two different clocks and conflating them puts a wrong window under the
-- pace verdict. For the same reason billing_anchor stays NULL — the reset date
-- is the grant clock, and stamping it onto the charge would be a guess. Migration
-- 33: "billing_anchor left null rather than guessed" (mockup 6c, "I don't know
-- yet"); generate_renewal_reviews already skips a null anchor.
--
-- reset_kind 'rolling' is deliberately unreachable here. A rolling window (Claude's
-- 5-hour) is a vendor mechanic nobody can read off a receipt; offering it would
-- invite a wrong clock under the pace verdict.
--
-- feed_style is ALWAYS 'snapshot'. 'event' makes bucket_status sum transactions
-- against the allotment (migration 41), and nothing can emit transactions for a
-- platform no connector knows. The number the user types IS the measurement.
--
-- allotment = the typed amount on ALL THREE branches, including prepaid. A pool
-- with no allotment has no denominator, so headroom is undrawable and the ring
-- can never be filled — for a hand-fed tool the typed figure is the only size
-- anyone will ever supply. (bucket_status floors used/used_percent at zero since
-- migration 41, so a rollover balance above one grant reads 0% consumed rather
-- than negative.)
--
-- THE PRICE IS NEVER NULLED, not even for a prepaid wallet. subscription_cadence_shape
-- (migration 21) only forbids a billing_anchor when cadence = 'none'; price is
-- unconstrained. Dropping it would make tokenburn_subscription_cost_in_window
-- report the plan as costing nothing, and migration 39 fixed exactly that
-- confusion: 0 means genuinely free, null means no history. A $20 credit pack is
-- neither. It is kept on the subscription (and therefore on the 'initial' period
-- that migration 38's insert trigger opens) so the flat-price fallback has a
-- number to fall back to. Note that a cadence-'none' row still contributes 0 to
-- a cost WINDOW by design (migration 38: prepaid money lives in credit_grants and
-- counting it twice would double-bill) — that is a property of the window, not of
-- a missing price.
--
-- ingestion_sources gets ('manual', 'manual') — both columns are NOT NULL with no
-- default, and without the row the freshness CTE finds no cadence at all.
-- cadence_seconds is 86400, not the table's 300: migration 30's rule is that a
-- declared cadence is a promise the source has to be able to keep, and a human
-- typing a number is a daily event at best. 86400 is also bucket_status's own
-- fallback, so the source declares what the view already assumes.
--
-- -----------------------------------------------------------------------------
-- WHY THE NAME GUARDS EXIST
-- -----------------------------------------------------------------------------
-- tools_user_catalog_name_key (migration 6) is UNIQUE (user_id, catalog_id, name)
-- and Postgres unique indexes treat NULLs as distinct — so it has NEVER
-- constrained a catalog_id-null row. Verified: two custom tools with the same
-- name both insert today. The dashboard groups rollups by display name, so the
-- result is not an error but a doubled dial. Hence both an in-body check (a
-- readable sentence) and a partial unique index (the real backstop, which also
-- closes a direct insert into `tools` over the local API, past this function).
--
-- The index is wrapped in the house guard from
-- 20260701000006_hardening.sql:64-78 — a do-block that catches unique_violation
-- and raises a NOTICE. `if not exists` guards the index NAME, not the DATA; on a
-- store that already holds duplicate custom names an unguarded CREATE INDEX
-- aborts the migration, and local/src/db.mjs applies migrations unguarded at
-- startup, so the server would refuse to boot. A skipped constraint plus a notice
-- is the correct failure here; the in-body check still stops new duplicates.
--
-- A name that collides with a tool_catalog NAME is refused too, and steered to
-- the catalog picker instead. The picker builds its "already have it" set from
-- tools.name, so a custom tool called "Cursor" silently removes the real Cursor
-- from the grid — a vendor disappearing with no explanation is worse than being
-- told to use the preset that can actually be fed automatically.
--
-- Ownership is asserted with user_id = auth.uid() on every insert rather than
-- left to RLS, following update_subscription_plan and attach_subscription_to_tools:
-- RLS is enabled but not FORCEd, and the local single-user store connects as
-- superuser, so locally the policies filter nothing at all.
-- =============================================================================

create or replace function public.onboard_custom_subscription(
  p_name        text,                                  -- tools.name; the platform, as the user calls it
  p_provider    text,                                  -- REQUIRED: subscriptions.provider is NOT NULL
  p_amount      numeric  default null,                 -- the number -> limit_buckets.allotment
  p_unit        usage_unit default 'credits',
  p_reset_date  date     default null,                 -- null = a balance that never refills
  p_rollover    boolean  default false,                -- does unused balance carry forward?
  p_price       numeric  default null,
  p_cadence     billing_cadence default null,          -- derived when null
  p_plan_label  text     default null,                 -- defaults to the tool name
  p_managed_via billing_channel default 'provider_direct'
)
returns table(tool_id uuid, subscription_id uuid, bucket_id uuid)
language plpgsql
set search_path = ''
as $$
declare
  v_name         text := trim(coalesce(p_name, ''));
  v_provider     text := trim(coalesce(p_provider, ''));
  v_label        text;
  v_unit         public.usage_unit := coalesce(p_unit, 'credits');
  v_rollover     boolean := coalesce(p_rollover, false);
  v_kind         public.bucket_kind;
  v_reset_kind   public.reset_kind;
  v_intent       public.bucket_intent;
  v_interval     interval;
  v_anchor       timestamptz;
  v_periods      integer;
  v_cadence      public.billing_cadence;
  v_bucket_label text;
  v_clash        text;
  new_tool_id    uuid;
  new_sub_id     uuid;
  new_bucket_id  uuid;
begin
  -- ---------------------------------------------------------------------------
  -- Guards. Each one exists because the alternative is a raw constraint
  -- violation reaching a person who typed something reasonable.
  -- ---------------------------------------------------------------------------
  if v_name = '' then
    raise exception 'a name is required — it is the only thing identifying a custom tool';
  end if;

  -- subscriptions.provider is `text not null` (migration 21). A blank one would
  -- surface as a null-value-in-column error from an insert three statements away.
  if v_provider = '' then
    raise exception 'who bills you for % ? a provider is required — it is what the charge is filed under', v_name;
  end if;

  if p_amount is not null and p_amount < 0 then
    raise exception 'the amount cannot be negative (got %)', p_amount;
  end if;

  -- limit_buckets.allotment is numeric(16,4): 12 digits before the decimal.
  if p_amount is not null and p_amount >= 1e12 then
    raise exception 'the amount is too large to store (max 12 digits before the decimal)';
  end if;

  if p_price is not null and p_price < 0 then
    raise exception 'the price cannot be negative (got %)', p_price;
  end if;

  -- subscriptions.price is numeric(12,2): 10 digits before the decimal.
  if p_price is not null and p_price >= 1e10 then
    raise exception 'the price is too large to store (max 10 digits before the decimal)';
  end if;

  -- A catalog tool wearing a custom row would hide the real one from the picker.
  select c.name into v_clash
    from public.tool_catalog c
   where lower(c.name) = lower(v_name)
   limit 1;
  if v_clash is not null then
    raise exception '% is already in the catalog — add it from the catalog list so its dial can be fed automatically', v_clash;
  end if;

  -- tools_user_catalog_name_key never covered catalog_id-null rows (NULLS DISTINCT).
  -- Retired tools keep their names, so this deliberately looks at them too.
  select t.name into v_clash
    from public.tools t
   where t.user_id = auth.uid()
     and t.catalog_id is null
     and lower(t.name) = lower(v_name)
   limit 1;
  if v_clash is not null then
    raise exception 'you already have a custom tool called % — rename this one, or edit the one you have', v_clash;
  end if;

  v_label := coalesce(nullif(trim(coalesce(p_plan_label, '')), ''), v_name);

  -- ---------------------------------------------------------------------------
  -- The derivation. See the header for the defence of each row.
  -- ---------------------------------------------------------------------------
  if p_reset_date is null then
    -- A wallet with no clock. bucket_reset_shape: 'none' requires a NULL interval.
    v_kind       := 'prepaid_balance';
    v_reset_kind := 'none';
    v_intent     := 'conserve';
    v_interval   := null;
    v_anchor     := null;
    v_rollover   := false;      -- nothing to carry over: there is no cycle to end
    v_periods    := null;       -- migration 22's scale: null = never expires
    v_cadence    := coalesce(p_cadence, 'none');
  elsif v_rollover then
    -- The Agent Opus shape: refills on a date AND accumulates.
    v_kind       := 'prepaid_balance';
    v_reset_kind := 'fixed';
    v_intent     := 'conserve';
    v_interval   := interval '1 mon';
    v_anchor     := p_reset_date::timestamptz;
    v_periods    := 1;          -- survives one extra cycle
    v_cadence    := coalesce(p_cadence, 'monthly');
  else
    -- Use it or lose it. The dial the whole product exists for.
    v_kind       := 'renewing_allotment';
    v_reset_kind := 'fixed';
    v_intent     := 'maximize';
    v_interval   := interval '1 mon';
    v_anchor     := p_reset_date::timestamptz;
    v_periods    := 0;          -- forfeit at cycle end
    v_cadence    := coalesce(p_cadence, 'monthly');
  end if;

  -- 'prepaid credits' / 'recurring credits' / 'monthly credits' — the same
  -- vocabulary the live catalog buckets already use, so a custom dial reads like
  -- its neighbours rather than announcing itself as a different species.
  v_bucket_label := case
    when v_reset_kind = 'none' then 'prepaid '
    when v_rollover            then 'recurring '
    else                            'monthly '
  end || v_unit::text;

  -- ---------------------------------------------------------------------------
  -- Writes. One function body = one transaction, so a partial failure cannot
  -- leave a tool with no charge behind it or a bucket with no source.
  -- ---------------------------------------------------------------------------
  insert into public.tools (catalog_id, name, provider, plan, notes, user_id)
  values (null, v_name, v_provider, v_label,
          'Custom tool — no catalog entry, so no connector can feed it. Every reading is typed in by hand.',
          auth.uid())
  returning id into new_tool_id;

  insert into public.limit_buckets
    (tool_id, label, kind, reset_kind, intent, feed_style, unit,
     allotment, reset_interval, anchor_at, rollover, rollover_periods, user_id)
  values
    (new_tool_id, v_bucket_label, v_kind, v_reset_kind, v_intent, 'snapshot', v_unit,
     p_amount, v_interval, v_anchor, v_rollover, v_periods, auth.uid())
  returning id into new_bucket_id;

  insert into public.ingestion_sources
    (bucket_id, method, feasibility, cadence_seconds, notes, user_id)
  values
    (new_bucket_id, 'manual', 'manual', 86400,
     'Typed in by hand from Settings. No connector knows this platform.',
     auth.uid());

  -- Only the no-clock branch gets an opening reading: there, the number IS the
  -- balance. On a dated branch it would be a fabricated 0% against a window that
  -- has already mostly elapsed. See the header.
  if p_reset_date is null and p_amount is not null then
    insert into public.readings
      (bucket_id, measured_at, remaining_amount, via, confidence, user_id)
    values
      (new_bucket_id, now(), p_amount, 'manual'::public.ingest_method, 'manual', auth.uid());
  end if;

  -- billing_anchor is always null: the reset date is the GRANT clock, and a
  -- charge's renewal day is a different fact nobody was asked for. This also
  -- keeps subscription_cadence_shape satisfied when v_cadence = 'none'.
  -- catalog_plan_id / catalog_as_of stay null, so is_override is true by
  -- migration 33's rule — the price is the user's own figure, and stamping it
  -- with a catalog verification date that never happened would render a false
  -- "catalog price · verified" badge.
  insert into public.subscriptions
    (label, provider, catalog_plan_id, catalog_as_of, cadence, price,
     billing_anchor, managed_via, is_override, status, user_id)
  values
    (v_label, v_provider, null, null, v_cadence, p_price,
     null, coalesce(p_managed_via, 'provider_direct'), true, 'active', auth.uid())
  returning id into new_sub_id;

  insert into public.subscription_tools (subscription_id, tool_id, is_primary, user_id)
  values (new_sub_id, new_tool_id, true, auth.uid());

  return query select new_tool_id, new_sub_id, new_bucket_id;
end;
$$;

revoke all on function public.onboard_custom_subscription(text, text, numeric, usage_unit, date, boolean, numeric, billing_cadence, text, billing_channel) from public;
grant execute on function public.onboard_custom_subscription(text, text, numeric, usage_unit, date, boolean, numeric, billing_cadence, text, billing_channel) to authenticated;

comment on function public.onboard_custom_subscription(text, text, numeric, usage_unit, date, boolean, numeric, billing_cadence, text, billing_channel) is
  'Onboard a tool that is NOT in the catalog: creates the tool, one bucket, its manual ingestion source and the charge in one transaction. The bucket shape is derived from two answers — does it refill on a date, and does unused balance carry over — giving prepaid_balance/none, renewing_allotment/fixed, or the rollover shape prepaid_balance/fixed. Only the no-reset branch records an opening reading; a dated branch stays no_data rather than fabricating 0% against an already-elapsed window. A sibling of onboard_subscription, NOT an overload: local/src/postgrest.mjs resolves RPCs by name alone and cannot address one.';

-- -----------------------------------------------------------------------------
-- The real backstop for duplicate custom names.
-- -----------------------------------------------------------------------------
-- Guarded exactly like migration 6's tools_user_catalog_name_key: `if not exists`
-- protects against a re-run, and the exception handler protects against a store
-- that ALREADY holds duplicates. Unguarded this statement aborts the migration,
-- and local/src/db.mjs applies migrations at startup with no try/catch — so the
-- store would stop opening and the app would stop starting. A notice plus a
-- skipped constraint is recoverable; a server that will not boot is not.
do $$
begin
  begin
    create unique index if not exists tools_user_custom_name_key
      on public.tools (user_id, lower(name)) where catalog_id is null;
  exception
    when unique_violation then
      raise notice 'Tokenburn: duplicate custom tool names exist for one user (tools rows with catalog_id null); tools_user_custom_name_key skipped. Rename the duplicates, then: create unique index tools_user_custom_name_key on public.tools (user_id, lower(name)) where catalog_id is null;';
    when duplicate_table then
      null;  -- index already present under this name
  end;
end $$;
