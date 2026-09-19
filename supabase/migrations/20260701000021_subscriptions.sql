-- =============================================================================
-- Tokenburn — Migration 21: the subscription (economics) layer  [TT-041 step 2]
-- =============================================================================
-- Until now the entire economics of a tool was ONE column:
--
--     tool_settings.monthly_cost  numeric(12,2)
--
-- One scalar, per tool, per month. It cannot express a billing cadence, a
-- renewal date, which catalog plan you are on, a contract that differs from the
-- public price, a cancellation, or a charge shared across several tools. Every
-- locked Settings rule needs something that column cannot hold — which is the
-- honest reason Settings could not be built. See docs/subscription-state-schema.md.
--
-- The bucket layer already models RESOURCES correctly (a tool has many buckets,
-- declared by catalog template, fed by ingestion_sources). Nothing there
-- changes. This migration adds the CHARGE beside it, and joins the two:
--
--     subscriptions  1 ─── N  subscription_tools  N ─── 1  tools ─── N  limit_buckets
--     (what you pay)          (what it funds)                          (what you burn)
--
-- Cost lives on `subscriptions` and is NEVER copied onto tool rows, so any
-- total is a sum over subscriptions. The locked "shared subscription costs
-- count once" rule then holds by construction rather than by discipline: there
-- is only one number to add up. Google AI Ultra funding both Gemini and Flow is
-- one row joined to two tools — cost attribution and resource attribution are
-- different joins, which is exactly what lets "shared costs count once" and
-- "Flow stays separate" both be true without contradicting each other.
--
-- Idempotent throughout: guarded type creation, `create table if not exists`,
-- `drop policy if exists` before each create, and a backfill gated on NOT
-- EXISTS. A re-run touches zero rows.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Enumerated types
-- -----------------------------------------------------------------------------
do $$ begin
  if not exists (select 1 from pg_type where typname = 'billing_cadence') then
    -- 'none' = a prepaid wallet with no recurring charge (DeepSeek, fal.ai).
    create type billing_cadence as enum ('monthly', 'annual', 'none');
  end if;
  if not exists (select 1 from pg_type where typname = 'subscription_status') then
    -- Always USER-ASSERTED. Tokenburn records what Sean tells it; it never sets
    -- 'canceled' on its own and never claims to have canceled anything.
    create type subscription_status as enum ('active', 'canceled', 'lapsed');
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 2. subscriptions — the charge
-- -----------------------------------------------------------------------------
create table if not exists subscriptions (
  id                uuid primary key default gen_random_uuid(),
  label             text not null,                    -- 'Google AI Ultra', 'Claude Max 20x'
  provider          text not null,                    -- 'Google', 'Anthropic'
  catalog_plan_id   text,                             -- the catalog.js plan id ('ultra20')
  catalog_as_of     date,                             -- WHICH snapshot it came from
  cadence           billing_cadence not null default 'monthly',
  price             numeric(12,2),                    -- what is ACTUALLY charged per period
  currency          text not null default 'USD',
  seats             integer not null default 1,
  seat_price        numeric(12,2),                    -- e.g. HeyGen Business's +$20/seat/mo
  billing_anchor    date,                             -- renewal day; null = not yet known
  status            subscription_status not null default 'active',
  canceled_at       timestamptz,
  paid_through      date,                             -- access end after cancellation
  is_override       boolean not null default false,   -- true = real contract, not the public price
  notes             text,
  user_id           uuid references auth.users(id) default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  -- A prepaid wallet has no renewal date. A recurring plan MAY have an unknown
  -- one: the design first required an anchor whenever cadence <> 'none', but the
  -- live data has no anchor for any existing tool, and inventing a date to
  -- satisfy a constraint is exactly the fabrication this project forbids.
  -- Renewal-review generation (a later migration) simply skips a null anchor.
  constraint subscription_cadence_shape check (
    cadence <> 'none' or billing_anchor is null
  ),
  constraint subscription_seats_positive check (seats >= 1)
);

comment on table subscriptions is
  'A recurring (or prepaid) charge. Cost lives here and is never copied onto tools, so shared costs can only be counted once.';
comment on column subscriptions.price is
  'What Sean is actually charged. With is_override=true this is his contract, not the public catalog price.';
comment on column subscriptions.catalog_as_of is
  'The dated catalog snapshot this row was created from — preserved even after an override, so a later refresh can tell "stale" from "deliberately different".';
comment on column subscriptions.status is
  'User-asserted. Tokenburn tracks cancellation; it never performs or claims one.';
comment on column subscriptions.billing_anchor is
  'Renewal day. Null means not yet known — never guess it; renewal reviews skip rows without one.';

create index if not exists subscriptions_user_idx     on subscriptions (user_id);
create index if not exists subscriptions_provider_idx on subscriptions (provider);
create index if not exists subscriptions_status_idx   on subscriptions (status) where status = 'active';
create index if not exists subscriptions_anchor_idx   on subscriptions (billing_anchor) where billing_anchor is not null;

-- -----------------------------------------------------------------------------
-- 3. subscription_tools — which tools a charge funds
-- -----------------------------------------------------------------------------
create table if not exists subscription_tools (
  subscription_id uuid not null references subscriptions(id) on delete cascade,
  tool_id         uuid not null references tools(id) on delete cascade,
  -- Display hint only: which tool the cost is shown against. Google AI Ultra
  -- shows against Gemini while Flow keeps its own dial and no cost of its own.
  -- It does NOT affect any total — totals sum subscriptions, never this table.
  is_primary      boolean not null default false,
  user_id         uuid references auth.users(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  primary key (subscription_id, tool_id)
);

comment on table subscription_tools is
  'Join: one charge funds one or more tools. is_primary is a display hint, never an input to a cost total.';

create index if not exists subscription_tools_tool_idx on subscription_tools (tool_id);
create index if not exists subscription_tools_user_idx on subscription_tools (user_id);

-- At most one primary per subscription.
create unique index if not exists subscription_tools_one_primary_idx
  on subscription_tools (subscription_id) where is_primary;

-- -----------------------------------------------------------------------------
-- 4. updated_at trigger (set_updated_at() comes from migration 2)
-- -----------------------------------------------------------------------------
drop trigger if exists subscriptions_set_updated_at on subscriptions;
create trigger subscriptions_set_updated_at
  before update on subscriptions for each row execute function set_updated_at();

-- -----------------------------------------------------------------------------
-- 5. Row-level security — owner-scoped, same shape as migration 4
-- -----------------------------------------------------------------------------
alter table subscriptions      enable row level security;
alter table subscription_tools enable row level security;

drop policy if exists subscriptions_owner on subscriptions;
create policy subscriptions_owner on subscriptions
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists subscription_tools_owner on subscription_tools;
create policy subscription_tools_owner on subscription_tools
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- -----------------------------------------------------------------------------
-- 6. Backfill from tool_settings.monthly_cost
-- -----------------------------------------------------------------------------
-- Grouping: (user_id, provider, plan) straight off `tools`. No special-casing
-- is needed, because tools that share a charge already share their plan text —
-- Gemini and Google Flow both read 'Google AI Pro (5TB)' in the live data, so
-- they collapse into ONE subscription automatically. That is the shared-cost
-- rule falling out of the existing data rather than being imposed on it.
--
-- price = MAX(monthly_cost) across the group, never SUM. This mirrors seedFor()
-- in dashboard/src/app.js, which already takes the max across a subscription's
-- tools. Summing would turn one $20 Google charge into $40 — the precise
-- double-count this table exists to prevent.
--
-- nullif(..., 0): a 0.00 cost in the current data means "not entered yet", not
-- "free" — derive.js already treats a zero-cost Agent Opus/HeyGen as
-- 'cost-needed'. Carrying it as NULL keeps that reading instead of asserting
-- that a paid plan is free.
--
-- is_override = true: these are Sean's own figures, not catalog snapshots.
-- catalog_plan_id stays NULL — free-text plans ('Max', 'ChatGPT Plus') cannot be
-- mapped to catalog ids reliably in SQL, and Settings sets it when he picks.
--
-- user_id is taken from the owning tool, NOT left to `default auth.uid()`: this
-- runs as the migration role with no JWT claim, so the default would resolve to
-- null (the same gotcha migrations 14 and 20 hit).
--
-- NOTE: this cannot see localStorage. Sean's per-subscription edits live in
-- `tokentool.subCost` in the browser and are NOT captured here — the backfill
-- restores the server-side baseline only. A client-side import is a separate
-- job, tracked with the Settings UI work.
with grouped as (
  select
    t.user_id,
    t.provider,
    coalesce(t.plan, '')                        as plan_text,
    max(ts.monthly_cost)                        as max_cost,
    min(t.name)                                 as primary_tool_name
  from tools t
  left join tool_settings ts on ts.tool_id = t.id
  where t.provider is not null
  group by t.user_id, t.provider, coalesce(t.plan, '')
)
insert into subscriptions (label, provider, cadence, price, is_override, status, user_id, notes)
select
  case when g.plan_text = '' then g.provider else g.plan_text end,
  g.provider,
  'monthly',
  nullif(g.max_cost, 0),
  true,
  'active',
  g.user_id,
  'Backfilled from tool_settings.monthly_cost by migration 21. Billing anchor and catalog plan not yet set.'
from grouped g
where not exists (
  select 1 from subscriptions s
  where s.user_id is not distinct from g.user_id
    and s.provider = g.provider
    and s.label = (case when g.plan_text = '' then g.provider else g.plan_text end)
);

-- Link every tool to its backfilled subscription. Inserted with is_primary
-- FALSE, then promoted in a separate statement below — computing the primary
-- with a window over these rows would only see the *unlinked* tools on a
-- partial re-run and could elect a second primary, which the unique index would
-- then reject. Two plain statements are idempotent without that hazard.
insert into subscription_tools (subscription_id, tool_id, is_primary, user_id)
select s.id, t.id, false, t.user_id
from tools t
join subscriptions s
  on s.user_id is not distinct from t.user_id
 and s.provider = t.provider
 and s.label = (case when coalesce(t.plan, '') = '' then t.provider else t.plan end)
where not exists (
  select 1 from subscription_tools st
  where st.subscription_id = s.id and st.tool_id = t.id
);

-- Promote one primary per subscription that has none: the alphabetically-first
-- tool (Gemini before Google Flow), which is deterministic and correct for the
-- live data. Settings lets Sean flip it. Skips any subscription that already
-- has a primary, so a re-run is a no-op.
update subscription_tools st
set is_primary = true
where not exists (
    select 1 from subscription_tools other
    where other.subscription_id = st.subscription_id and other.is_primary
  )
  and st.tool_id = (
    select t.id from subscription_tools st2
    join tools t on t.id = st2.tool_id
    where st2.subscription_id = st.subscription_id
    order by t.name
    limit 1
  );
