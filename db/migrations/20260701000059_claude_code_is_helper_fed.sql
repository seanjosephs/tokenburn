-- =============================================================================
-- Migration 59: Claude Code says what actually feeds it. [TT-090]
--
-- Its templates have declared 'browser_extension' since the extension scraped
-- claude.ai. It does not any more: the extension's manifest grants four sites
-- (gemini.google.com, labs.google/one.google.com, app.heygen.com,
-- clip.opus.pro) and ships four readers. There is no claude.ai permission and
-- no Claude reader. The helper feeds these pools, through the claude-agent-sdk
-- `get_usage` control request (helper/src/readers/claude-sdk.mjs), which asks
-- the CLI for the plan's rate-limit windows and its usage-credits spend.
--
-- Left alone this is not cosmetic. The dashboard decides who is being asked to
-- install the extension from ingestion_sources.method, so a store tracking only
-- ChatGPT and Claude Code -- neither of which the extension can read -- was
-- shown a card headed "Paying for Gemini, Google Flow, HeyGen or Agent Opus?",
-- naming four tools it does not have. And the card could never clear: the
-- helper writes api_endpoint, so no Claude Code pool would ever receive the
-- browser_extension reading the card waits for.
--
-- Cadence is deliberately untouched. Migration 57 has these templates stating
-- cadence_seconds = 300 explicitly, and a stated cadence wins over the
-- method-derived default, so the 15-minute staleness horizon stays.
--
-- Idempotent. seed.sql carries the same values for a fresh store.
-- =============================================================================

update catalog_bucket_templates t
   set method = 'api_endpoint'::ingest_method,
       source_locator = 'claude-agent-sdk get_usage control request, via the Tokenburn helper'
  from tool_catalog c
 where t.catalog_id = c.id
   and c.slug = 'claude-code'
   and t.method is distinct from 'api_endpoint'::ingest_method;

update tool_catalog
   set default_method = 'api_endpoint'::ingest_method
 where slug = 'claude-code'
   and default_method is distinct from 'api_endpoint'::ingest_method;

-- Stores that already instantiated Claude Code carry the old declaration.
update ingestion_sources s
   set method = 'api_endpoint'::ingest_method,
       locator = 'claude-agent-sdk get_usage control request, via the Tokenburn helper'
  from limit_buckets b
  join tools tl on tl.id = b.tool_id
  join tool_catalog c on c.id = tl.catalog_id
 where s.bucket_id = b.id
   and c.slug = 'claude-code'
   and s.method is distinct from 'api_endpoint'::ingest_method;
