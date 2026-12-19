-- =============================================================================
-- Migration 62: a pool declares the clock and the feed it really has.
--
-- Two declarations disagreed with the readers that feed them.
--
-- 1. Antigravity's `Partner models` was declared a rolling 5-hour window.
--    `agy usage` reports two partner buckets, `3p-5h` and `3p-weekly`, and the
--    reader writes the weekly one into this pool, with the weekly reset time
--    (helper/src/readers/antigravity.mjs). The dashboard works out how far
--    through a window you are from reset_interval, so a weekly figure was paced
--    against a 5-hour clock: it read as barely started until the last five hours
--    of the week. The pool is a 7-day window.
--
-- 2. Claude Code and Claude Enterprise each declared `reset credits` as
--    api_endpoint. No reader writes it. The claude CLI's get_usage reply, which
--    feeds every other Claude pool, carries no reset-credit field; the count is
--    shown on claude.ai's usage page and nowhere the helper reads. A pool that
--    claims an automatic feed it does not have is waited on forever, so it is
--    declared manual: typed in Settings, like every other hand-fed balance.
--    ChatGPT's `reset credits` is untouched, because `codex app-server` does
--    report it.
--
-- Only shipped defaults are corrected. A Partner models pool whose clock someone
-- changed by hand to anything other than five hours is left as they set it.
--
-- Idempotent. seed.sql carries the same values for a fresh store, where the
-- Claude Code templates are created by the seed and never seen by this file.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Antigravity: Partner models is a weekly window
-- -----------------------------------------------------------------------------
update catalog_bucket_templates t
   set reset_interval = interval '7 days',
       notes = 'Weekly rate-limit pool for Claude and GPT models hosted inside Antigravity (does not draw from direct Anthropic or OpenAI plans). agy also reports a 5-hour partner bucket; this pool holds the weekly one.'
  from tool_catalog c
 where t.catalog_id = c.id
   and c.slug = 'antigravity'
   and t.label = 'Partner models'
   and t.reset_interval = interval '5 hours';

update limit_buckets b
   set reset_interval = interval '7 days'
  from tools tl
  join tool_catalog c on c.id = tl.catalog_id
 where b.tool_id = tl.id
   and c.slug = 'antigravity'
   and b.label = 'Partner models'
   and b.reset_interval = interval '5 hours';

-- -----------------------------------------------------------------------------
-- 2. Claude: reset credits are typed in until a reader exists
-- -----------------------------------------------------------------------------
update catalog_bucket_templates t
   set method = 'manual'::ingest_method,
       feasibility = 'manual'::feasibility,
       source_locator = 'Settings > Edit > Credits (the count is shown at claude.ai/settings/usage; the claude CLI does not report it)'
  from tool_catalog c
 where t.catalog_id = c.id
   and c.slug in ('claude-code', 'claude-enterprise')
   and t.label = 'reset credits'
   and t.method is distinct from 'manual'::ingest_method;

update ingestion_sources s
   set method = 'manual'::ingest_method,
       feasibility = 'manual'::feasibility,
       locator = 'Settings > Edit > Credits (the count is shown at claude.ai/settings/usage; the claude CLI does not report it)'
  from limit_buckets b
  join tools tl on tl.id = b.tool_id
  join tool_catalog c on c.id = tl.catalog_id
 where s.bucket_id = b.id
   and c.slug in ('claude-code', 'claude-enterprise')
   and b.label = 'reset credits'
   and s.method is distinct from 'manual'::ingest_method;
