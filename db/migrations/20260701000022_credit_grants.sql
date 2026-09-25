-- =============================================================================
-- Tokenburn — Migration 22: credit grants + arrears overage  [TT-041 step 3]
-- =============================================================================
-- Migration 21 added the CHARGE. This adds what the charge grants you, and what
-- it costs you when you run past it. Those are two different things, and the
-- research (docs/provider-billing-matrix*.md) found they are not
-- interchangeable:
--
--   PREPAID  — buy units up front, draw them down.   Creates a balance.
--              → credit_grants        (Claude, Runway, HeyGen Business,
--                                      Agent Opus, Midjourney)
--   ARREARS  — keep working past the limit, pay for  Creates NO balance.
--              exactly what you used at cycle close. → overage_charges
--                                     (Cursor, GitHub Copilot, Supabase)
--
-- Modelling arrears as a credit grant would invent a balance that does not
-- exist. There is no pool, no expiry, nothing to strand — only money already
-- committed. It belongs to cost, and therefore the Value tab, never to a dial.
--
-- The behavioural consequence inverts the product's usual advice: on Cursor and
-- Copilot "you have run out" is not an alarm, it is the meter starting. The
-- honest signal there is rate of spend, not remaining — which is what
-- bucket_intent = 'conserve' already exists to say.
--
-- Idempotent throughout: guarded types, `create table if not exists`, `add
-- column if not exists`, `drop policy if exists` before create, and a backfill
-- gated on a null check. A re-run touches zero rows.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Enumerated types
-- -----------------------------------------------------------------------------
do $$ begin
  if not exists (select 1 from pg_type where typname = 'grant_origin') then
    create type grant_origin as enum ('plan_grant', 'purchase', 'promo');
  end if;
  if not exists (select 1 from pg_type where typname = 'rate_basis') then
    -- Claude's top-up is billed at STANDARD API RATES, not the plan's rate.
    -- Effective cost per active hour must never blend the two, and this is the
    -- field that makes that enforceable rather than remembered.
    create type rate_basis as enum ('plan_rate', 'api_rate', 'pack_price');
  end if;
end $$;

-- Midjourney meters Fast GPU *time*; OpusClip meters processing minutes. Safe
-- inside a transaction on PG 12+ (this project is on 17.6) provided the new
-- value is not USED in the same migration — it is not.
alter type usage_unit add value if not exists 'minutes';

-- -----------------------------------------------------------------------------
-- 2. credit_grants — dated batches, each with its own expiry
-- -----------------------------------------------------------------------------
-- The heart of the design. `expires_at` is computed once at grant time and then
-- IMMUTABLE, which buys three observed behaviours for free:
--
--   Agent Opus  "any remaining credits will expire at their original
--               expiration date, even if that is after your billing cycle
--               ends" — cancellation simply never touches the row.
--   Midjourney  purchased Fast time expires 60 days from PURCHASE while
--               subscription time dies at cycle end — two grants, two clocks,
--               one bucket. (That is also why buying late in a cycle is the
--               rational move: the purchase survives the reset that kills the
--               base allowance.)
--   Runway      Free's 125 credits never expire, Standard forfeits monthly,
--               Max rolls one month, purchased never expire — four rules, one
--               table, and no provider-level flag could have held them.
create table if not exists credit_grants (
  id              uuid primary key default gen_random_uuid(),
  bucket_id       uuid not null references limit_buckets(id) on delete cascade,
  subscription_id uuid references subscriptions(id) on delete set null,
  origin          grant_origin not null,
  granted_on      date not null default current_date,   -- the dated entry
  amount          numeric(16,4) not null,               -- units added
  unit            usage_unit not null,
  cost            numeric(12,2),                        -- null for plan_grant
  rate_basis      rate_basis,
  expires_at      timestamptz,                          -- null = never expires
  notes           text,
  user_id         uuid references auth.users(id) default auth.uid(),
  created_at      timestamptz not null default now(),

  -- Negative amounts are allowed (a correction); zero is meaningless.
  constraint credit_grants_amount_nonzero check (amount <> 0),
  -- A plan grant's cost IS the subscription price. Recording it again here
  -- would double-count it into effective cost per hour.
  constraint credit_grants_plan_grant_free check (origin <> 'plan_grant' or cost is null)
);

comment on table credit_grants is
  'A dated batch of units added to a bucket, with its own immutable expiry. Prepaid top-ups and plan grants both live here; arrears overage does NOT (see overage_charges).';
comment on column credit_grants.expires_at is
  'Stamped once at grant time from the bucket''s rollover rule, then never recalculated — which is what lets a grant outlive the plan that issued it.';
comment on column credit_grants.rate_basis is
  'Which rate card the cost was priced on. Claude top-ups are api_rate, NOT plan_rate; blending them corrupts $/hr.';

create index if not exists credit_grants_bucket_idx on credit_grants (bucket_id, granted_on desc);
create index if not exists credit_grants_sub_idx    on credit_grants (subscription_id);
create index if not exists credit_grants_user_idx   on credit_grants (user_id);
create index if not exists credit_grants_expiry_idx on credit_grants (expires_at) where expires_at is not null;

-- -----------------------------------------------------------------------------
-- 3. overage_charges — arrears spend, which is NOT a grant
-- -----------------------------------------------------------------------------
create table if not exists overage_charges (
  id              uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references subscriptions(id) on delete cascade,
  bucket_id       uuid references limit_buckets(id) on delete set null,
  period_start    date not null,
  period_end      date not null,
  amount_usd      numeric(12,2) not null,
  -- true while the cycle is still open and the figure is accruing; false once
  -- the provider has actually billed it.
  is_estimate     boolean not null default false,
  notes           text,
  user_id         uuid references auth.users(id) default auth.uid(),
  created_at      timestamptz not null default now(),

  constraint overage_period_ordered check (period_end >= period_start),
  constraint overage_amount_nonneg  check (amount_usd >= 0),
  unique (subscription_id, period_start, period_end)
);

comment on table overage_charges is
  'Usage billed in arrears past a plan allowance (Cursor, Copilot, Supabase). Money already committed — no pool, no expiry, nothing to strand. Feeds cost, never a dial.';

create index if not exists overage_charges_sub_idx    on overage_charges (subscription_id, period_start desc);
create index if not exists overage_charges_bucket_idx on overage_charges (bucket_id);
create index if not exists overage_charges_user_idx   on overage_charges (user_id);

-- -----------------------------------------------------------------------------
-- 4. limit_buckets.rollover_periods — the rule that stamps expires_at
-- -----------------------------------------------------------------------------
-- The existing `rollover boolean` cannot express what the research found:
-- Runway varies BY TIER inside one vendor, HeyGen annual accumulates to the
-- renewal anchor, and Agent Opus yearly is a single grant with a 12-month fuse.
--
--   0    forfeit at cycle end            (Google Flow, Midjourney, Runway Standard)
--   1    survives one extra cycle        (HeyGen monthly, Agent Opus monthly, Runway Max)
--   null never expires / not published   (Runway purchased, Cursor + Copilot: undocumented)
--
-- This is NOT the expiry itself — it is the rule used to stamp expires_at on
-- each new grant, after which the grant row is the source of truth.
alter table limit_buckets add column if not exists rollover_periods integer;

comment on column limit_buckets.rollover_periods is
  'Cycles a grant survives past its own: 0 forfeit, 1 one extra cycle, null never expires or not published. Generates credit_grants.expires_at; it is not the expiry.';

-- Backfill from the boolean: false -> 0, true -> 1. Only touches rows that have
-- not been set, so a re-run is a no-op and any hand-tuned value is preserved.
update limit_buckets
   set rollover_periods = case when rollover then 1 else 0 end
 where rollover_periods is null;

-- The boolean stays for now — dashboard/src/derive.js still reads it. Dropping
-- it belongs with the Settings UI work, once nothing consumes it.

-- -----------------------------------------------------------------------------
-- 5. Row-level security — owner-scoped, same shape as migrations 4 and 21
-- -----------------------------------------------------------------------------
alter table credit_grants   enable row level security;
alter table overage_charges enable row level security;

drop policy if exists credit_grants_owner on credit_grants;
create policy credit_grants_owner on credit_grants
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists overage_charges_owner on overage_charges;
create policy overage_charges_owner on overage_charges
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
