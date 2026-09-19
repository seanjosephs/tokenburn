-- =============================================================================
-- token tool — Tier 1 (revised): Foundation
-- Migration 1/4: extensions, enums, tables, keys, indexes
-- =============================================================================
-- A live "AI burn rate" dashboard. Every tracked tool exposes one or more
-- LIMIT BUCKETS (a 5-hour rolling window, a monthly credit pool, a prepaid
-- balance, ...). Each bucket is fed by an INGESTION SOURCE (local file, API,
-- browser extension, screen OCR, or manual), and its live state arrives as a
-- stream of READINGS. The dashboard renders a dial per bucket.
--
-- Design notes that shaped this (from the mid-2026 readability research):
--   * A tool can have MANY buckets at once (Codex = 5h + weekly; Agent Opus =
--     daily + annual; Claude Max = 5h + weekly).
--   * Cycles are arbitrary intervals with a rolling-vs-fixed reset, OR no reset
--     at all (a prepaid drawdown balance like DeepSeek/Grok).
--   * Some sources hand us "remaining", some "used", some only "used_percent"
--     (Codex), some a $ balance. Readings store whichever we got.
--   * Ingestion feasibility is first-class metadata so Tier 2 knows how to feed
--     each dial, and the UI can show "live" vs "stale/manual".
--
-- TIMEZONE: everything is timestamptz (UTC). "Central" display is done by
-- converting to America/Chicago in the views (DST-safe). We never store a
-- literal CDT/CST offset.
-- =============================================================================

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- Enumerated types
-- -----------------------------------------------------------------------------

-- What kind of pool a bucket is.
create type bucket_kind as enum (
  'renewing_allotment',  -- resets each cycle (use-it-or-lose-it)
  'prepaid_balance'      -- drawn down, no reset (top-up wallet)
);

-- How a bucket's reset behaves.
create type reset_kind as enum (
  'fixed',    -- resets on a calendar anchor + interval (e.g. monthly on the 7th)
  'rolling',  -- resets `interval` after first use in the window (e.g. Claude 5h)
  'none'      -- never resets (prepaid balance)
);

-- How we want the user to treat the pool (drives the alert logic + dial color).
create type bucket_intent as enum (
  'maximize',  -- rolling reset window: unused capacity vanishes, so USE IT
  'conserve'   -- prepaid $: spending it costs real money, so PACE IT
);

-- How a bucket is fed.
create type feed_style as enum (
  'snapshot',  -- source reports current state directly (remaining/used/%)
  'event'      -- we sum logged generation events against the allotment
);

-- Unit a bucket is measured in.
create type usage_unit as enum ('tokens', 'requests', 'credits', 'usd', 'messages', 'percent');

-- How a bucket's data reaches us. `browser_extension` = a first-party content
-- script reading your own logged-in DOM (the legit version of "embed a view").
create type ingest_method as enum (
  'local_file', 'api_endpoint', 'api_header', 'browser_extension', 'screen_ocr', 'manual'
);

-- Honest grade of how hard/reliable a source is to run for an individual.
create type feasibility as enum ('easy', 'medium', 'scrape', 'manual', 'infeasible');

-- Asset kind for logged generation events.
create type asset_type as enum ('image', 'video', 'text', 'audio', 'other');

-- =============================================================================
-- tool_catalog — global presets you "select from" (seeded by us, user-agnostic)
-- =============================================================================
create table tool_catalog (
  id            uuid primary key default gen_random_uuid(),
  slug          text unique not null,          -- 'claude-code', 'codex', 'google-flow'
  provider      text not null,                 -- 'Anthropic', 'OpenAI', 'Google', ...
  name          text not null,                 -- 'Claude Code', 'Codex'
  description   text,
  default_method ingest_method,                -- how this tool is typically fed
  default_feasibility feasibility,             -- typical grade
  docs_url      text,
  created_at    timestamptz not null default now()
);

comment on table tool_catalog is 'Known AI tools with default ingestion method/feasibility; the pick-list a user instantiates from.';

-- Bucket templates for a catalog tool (a tool can define several).
create table catalog_bucket_templates (
  id            uuid primary key default gen_random_uuid(),
  catalog_id    uuid not null references tool_catalog(id) on delete cascade,
  label         text not null,                 -- '5-hour window', 'weekly cap', 'monthly credits'
  kind          bucket_kind not null,
  reset_kind    reset_kind not null,
  intent        bucket_intent not null,
  feed_style    feed_style not null,
  unit          usage_unit not null,
  default_allotment numeric(16, 4),            -- typical size (null if account-specific / prepaid)
  reset_interval interval,                      -- '5 hours', '1 week', '1 mon' (null if reset_kind none)
  method        ingest_method not null,
  feasibility   feasibility not null,
  source_locator text,                         -- default path/endpoint/header/region hint
  notes         text
);

comment on table catalog_bucket_templates is 'Default bucket definitions per catalog tool (e.g. Codex: 5h + weekly).';
create index catalog_bucket_templates_catalog_idx on catalog_bucket_templates (catalog_id);

-- =============================================================================
-- projects — creative work vectors that spend is allocated to
-- =============================================================================
create table projects (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  vector      text,                            -- 'video asset', 'design asset', 'script analysis'
  description text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- =============================================================================
-- tools — the user's tracked tool instances (optionally from the catalog)
-- =============================================================================
create table tools (
  id          uuid primary key default gen_random_uuid(),
  catalog_id  uuid references tool_catalog(id) on delete set null,  -- null = custom
  name        text not null,                   -- display name for this instance
  provider    text,
  plan        text,                            -- 'Max', 'Pro', 'Google AI Pro', ...
  is_active   boolean not null default true,
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table tools is 'A tool the user is actively tracking (an instance of a catalog entry, or custom).';
create index tools_catalog_idx on tools (catalog_id);
create index tools_active_idx  on tools (is_active) where is_active;

-- =============================================================================
-- limit_buckets — the core. One or more per tool.
-- =============================================================================
create table limit_buckets (
  id            uuid primary key default gen_random_uuid(),
  tool_id       uuid not null references tools(id) on delete cascade,
  label         text not null,                 -- '5-hour window', 'monthly credits'
  kind          bucket_kind not null,
  reset_kind    reset_kind not null,
  intent        bucket_intent not null,
  feed_style    feed_style not null,
  unit          usage_unit not null,
  allotment     numeric(16, 4),                -- pool size (null for prepaid_balance / unknown)
  reset_interval interval,                      -- '5 hours' / '1 week' / '1 mon'; null when reset_kind none
  anchor_at     timestamptz,                   -- cycle anchor for reset_kind = 'fixed'
  rollover      boolean not null default false,-- do unused units carry to next cycle?
  warn_percent    numeric(5,2) not null default 75,   -- used% (conserve) / idle-headroom trigger (maximize)
  critical_percent numeric(5,2) not null default 90,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  -- 'none' reset has no interval/anchor; periodic resets need an interval.
  constraint bucket_reset_shape check (
    (reset_kind = 'none'  and reset_interval is null) or
    (reset_kind = 'fixed' and reset_interval is not null and anchor_at is not null) or
    (reset_kind = 'rolling' and reset_interval is not null)
  )
);

comment on table limit_buckets is 'A single trackable pool for a tool: a rolling window, a periodic allotment, or a prepaid balance.';
create index limit_buckets_tool_idx   on limit_buckets (tool_id);
create index limit_buckets_active_idx on limit_buckets (is_active) where is_active;

-- =============================================================================
-- ingestion_sources — how each bucket is fed (self-describing for Tier 2)
-- =============================================================================
create table ingestion_sources (
  id            uuid primary key default gen_random_uuid(),
  bucket_id     uuid not null references limit_buckets(id) on delete cascade,
  method        ingest_method not null,
  feasibility   feasibility not null,
  locator       text,                          -- file path / endpoint / header name / region coords
  auth_type     text,                          -- 'none','api_key','pat','oauth','session_cookie'
  cadence_seconds integer not null default 300,-- how often to refresh this source
  is_enabled    boolean not null default true,
  notes         text,
  created_at    timestamptz not null default now()
);

comment on table ingestion_sources is 'Per-bucket recipe for reading its state: method, locator, auth, cadence, feasibility.';
create index ingestion_sources_bucket_idx on ingestion_sources (bucket_id);

-- =============================================================================
-- readings — time-series of observed bucket state (the live feed)
-- =============================================================================
create table readings (
  id            uuid primary key default gen_random_uuid(),
  bucket_id     uuid not null references limit_buckets(id) on delete cascade,
  measured_at   timestamptz not null default now(),
  -- whichever the source gave us (any/all may be present):
  used_amount     numeric(16, 4),
  remaining_amount numeric(16, 4),
  used_percent    numeric(6, 3),
  -- source-provided window reset (e.g. Codex resets_at); overrides computed reset:
  resets_at       timestamptz,
  via           ingest_method not null,        -- how this reading was obtained
  confidence    text not null default 'measured', -- 'measured','reconstructed','scraped','manual'
  raw           jsonb,                         -- optional raw payload for debugging
  created_at    timestamptz not null default now(),

  constraint readings_has_some_value check (
    used_amount is not null or remaining_amount is not null or used_percent is not null
  )
);

comment on table readings is 'Observed state of a bucket over time. Latest row drives the live dial.';
create index readings_bucket_measured_idx on readings (bucket_id, measured_at desc);

-- =============================================================================
-- transactions — logged generation events (for feed_style = 'event' buckets)
-- =============================================================================
create table transactions (
  id           uuid primary key default gen_random_uuid(),
  bucket_id    uuid not null references limit_buckets(id) on delete cascade,
  project_id   uuid references projects(id) on delete set null,
  asset_type   asset_type not null default 'other',
  unit_cost    numeric(16, 4) not null default 0 check (unit_cost >= 0),
  quantity     integer not null default 1 check (quantity > 0),
  total_cost   numeric(16, 4) generated always as (unit_cost * quantity) stored,
  description  text,
  occurred_at  timestamptz not null default now(),
  created_at   timestamptz not null default now()
);

comment on table transactions is 'Generation events for event-fed buckets; summed against the allotment within a window.';
create index transactions_bucket_idx    on transactions (bucket_id);
create index transactions_project_idx   on transactions (project_id);
create index transactions_occurred_idx  on transactions (occurred_at desc);
