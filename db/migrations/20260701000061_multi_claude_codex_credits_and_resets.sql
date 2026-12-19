-- =============================================================================
-- Tokenburn — Migration 61: Claude Enterprise catalog preset, Codex live
-- credits + reset credits buckets, Claude extra-allowance + reset buckets,
-- and existing-tool backfill
-- =============================================================================
-- Idempotent throughout. Fresh-store seed companion lives in db/seed.sql.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Claude Enterprise catalog preset (separate configDir, zero browser login)
-- -----------------------------------------------------------------------------
insert into tool_catalog (slug, provider, name, description, default_method, default_feasibility, docs_url)
values (
  'claude-enterprise',
  'Anthropic',
  'Claude Enterprise',
  'Claude Team/Enterprise plan limits; read by the helper via isolated CLAUDE_CONFIG_DIR (~/.claude-enterprise)',
  'api_endpoint',
  'easy',
  'https://platform.claude.com/docs/en/api/rate-limits'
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
select id, '5-hour window', 'renewing_allotment'::bucket_kind, 'rolling'::reset_kind,
       'maximize'::bucket_intent, 'snapshot'::feed_style, 'percent'::usage_unit,
       null::numeric, null::numeric, interval '5 hours',
       'api_endpoint'::ingest_method, 'easy'::feasibility,
       'claude CLI get_usage control request (CLAUDE_CONFIG_DIR=~/.claude-enterprise)',
       'Claude Enterprise 5-hour session window.', 300
  from tool_catalog where slug = 'claude-enterprise'
union all
select id, 'weekly cap', 'renewing_allotment', 'rolling',
       'maximize', 'snapshot', 'percent',
       null, null, interval '7 days',
       'api_endpoint', 'easy',
       'claude CLI get_usage control request (CLAUDE_CONFIG_DIR=~/.claude-enterprise)',
       'Claude Enterprise all-models weekly cap.', 300
  from tool_catalog where slug = 'claude-enterprise'
union all
select id, 'weekly cap · Fable', 'renewing_allotment', 'rolling',
       'maximize', 'snapshot', 'percent',
       null, null, interval '7 days',
       'api_endpoint', 'easy',
       'claude CLI get_usage control request (CLAUDE_CONFIG_DIR=~/.claude-enterprise)',
       'Claude Enterprise Fable weekly cap.', 300
  from tool_catalog where slug = 'claude-enterprise'
union all
select id, 'extra allowance', 'prepaid_balance', 'none',
       'maximize', 'snapshot', 'usd',
       null, null, null,
       'api_endpoint', 'easy',
       'claude CLI get_usage -> rate_limits.harbor_lantern (dollar-capped promotional/allowance pool)',
       'Promotional or extra dollar-denominated allowance pool returned by get_usage.', 300
  from tool_catalog where slug = 'claude-enterprise'
union all
select id, 'reset credits', 'prepaid_balance', 'none',
       'maximize', 'snapshot', 'credits',
       null, null, null,
       'api_endpoint', 'easy',
       'claude.ai/settings/usage (Settings > Usage; CLI get_usage when exposed)',
       'Available usage reset credits shown in Claude settings.', 300
  from tool_catalog where slug = 'claude-enterprise'
on conflict (catalog_id, label) do nothing;

-- -----------------------------------------------------------------------------
-- 2. Claude Code: extra allowance + reset credits templates
-- -----------------------------------------------------------------------------
insert into catalog_bucket_templates
  (catalog_id, label, kind, reset_kind, intent, feed_style, unit,
   default_allotment, default_low_balance_threshold, reset_interval,
   method, feasibility, source_locator, notes, cadence_seconds)
select id, 'extra allowance', 'prepaid_balance'::bucket_kind, 'none'::reset_kind,
       'maximize'::bucket_intent, 'snapshot'::feed_style, 'usd'::usage_unit,
       null::numeric, null::numeric, null::interval,
       'api_endpoint'::ingest_method, 'easy'::feasibility,
       'claude CLI get_usage -> rate_limits.harbor_lantern (dollar-capped promotional/allowance pool)',
       'Dollar-denominated extra allowance pool (e.g., $100 harbor_lantern pool) with exact reset time.', 300
  from tool_catalog where slug = 'claude-code'
union all
select id, 'reset credits', 'prepaid_balance', 'none',
       'maximize', 'snapshot', 'credits',
       null, null, null,
       'api_endpoint', 'easy',
       'claude.ai/settings/usage (Settings > Usage; CLI get_usage when exposed)',
       'Available usage reset credits shown in Claude settings.', 300
  from tool_catalog where slug = 'claude-code'
on conflict (catalog_id, label) do nothing;

-- -----------------------------------------------------------------------------
-- 3. ChatGPT / Codex: codex credits balance + live rate-limit reset credits
-- -----------------------------------------------------------------------------
insert into catalog_bucket_templates
  (catalog_id, label, kind, reset_kind, intent, feed_style, unit,
   default_allotment, default_low_balance_threshold, reset_interval,
   method, feasibility, source_locator, notes, cadence_seconds)
select id, 'codex credits', 'prepaid_balance'::bucket_kind, 'none'::reset_kind,
       'conserve'::bucket_intent, 'snapshot'::feed_style, 'credits'::usage_unit,
       null::numeric, null::numeric, null::interval,
       'api_endpoint'::ingest_method, 'easy'::feasibility,
       'codex app-server account/rateLimits/read -> rateLimits.credits.balance',
       'Available Codex credit balance returned live from OpenAI account/rateLimits/read.', 300
  from tool_catalog where slug = 'chatgpt'
union all
select id, 'reset credits', 'prepaid_balance', 'none',
       'maximize', 'snapshot', 'credits',
       null, null, null,
       'api_endpoint', 'easy',
       'codex app-server account/rateLimits/read -> rateLimitResetCredits',
       'Available Full Reset credits and earliest expiration timestamp from OpenAI account/rateLimits/read.', 300
  from tool_catalog where slug = 'chatgpt'
on conflict (catalog_id, label) do nothing;

-- -----------------------------------------------------------------------------
-- 4. Backfill existing tools so already-tracked ChatGPT and Claude Code pick up
--    the new buckets without requiring re-onboarding
-- -----------------------------------------------------------------------------
with target_templates as (
  select c.id as catalog_id, t.label, t.kind, t.reset_kind, t.intent, t.feed_style, t.unit,
         t.default_allotment, t.default_low_balance_threshold, t.reset_interval,
         coalesce(t.purchasable, false) as purchasable,
         t.method, t.feasibility, t.source_locator, t.cadence_seconds
    from catalog_bucket_templates t
    join tool_catalog c on c.id = t.catalog_id
   where (c.slug = 'chatgpt' and t.label in ('codex credits', 'reset credits'))
      or (c.slug = 'claude-code' and t.label in ('extra allowance', 'reset credits'))
),
inserted_buckets as (
  insert into limit_buckets
    (user_id, tool_id, label, kind, reset_kind, intent, feed_style, unit,
     allotment, reset_interval, anchor_at, low_balance_threshold, purchasable)
  select tl.user_id, tl.id, tt.label, tt.kind, tt.reset_kind, tt.intent, tt.feed_style, tt.unit,
         tt.default_allotment, tt.reset_interval, null, tt.default_low_balance_threshold, tt.purchasable
    from tools tl
    join target_templates tt on tt.catalog_id = tl.catalog_id
   where not exists (
     select 1 from limit_buckets existing
      where existing.tool_id = tl.id and existing.label = tt.label
   )
  returning id, tool_id, label, user_id
)
insert into ingestion_sources (user_id, bucket_id, method, feasibility, locator, cadence_seconds)
select ib.user_id, ib.id, tt.method, tt.feasibility, tt.source_locator,
       public.source_cadence_seconds(tt.cadence_seconds, tt.method)
  from inserted_buckets ib
  join tools tl on tl.id = ib.tool_id
  join target_templates tt on tt.catalog_id = tl.catalog_id and tt.label = ib.label;
