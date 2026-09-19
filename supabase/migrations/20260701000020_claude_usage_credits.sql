-- =============================================================================
-- Tokenburn — Migration 20: Claude usage-credits pool (TT-036)
-- Adds a 'usage credits' bucket to claude-code: the overage-credit pool the
-- claude.ai usage panel's "Usage credits" section reports ($ spent + % used +
-- a monthly reset date) — previously scraped and deliberately discarded
-- (extension/src/lib/claude-usage.js carried a test asserting it was "never
-- claimed as a dial"), now a real auto-fed $-denominated credit pool
-- alongside the existing 5-hour/weekly/Fable buckets.
-- =============================================================================
-- Same three-part shape as migration 14 (Fable weekly cap): the catalog
-- template (future instantiate_tool('claude-code') calls get it for free),
-- already-instantiated claude-code tools (backfilled here), and their
-- ingestion_sources.
--
-- reset_kind is 'fixed' (a real monthly billing-cycle reset date) rather than
-- the 'rolling' rate-limit windows the other three Claude buckets use —
-- bucketKindGroup() (dashboard/src/derive.js) classifies any usd/credits
-- bucket with a non-rolling reset_kind as a pool, so this reads as a
-- credit-pool row (a BALANCE, not a pace ring) on the dashboard, the same
-- shape as Agent Opus / HeyGen / Google Flow. intent 'conserve' (owner's
-- call, 2026-07-09): real dollar overage spend against the Max plan, not a
-- use-it-or-lose-it grant like Flow's monthly credits.
--
-- default_allotment stays null on purpose: claude.ai never states the total
-- credit allotment directly, only what's been spent and the percent that
-- represents. The extension parser derives allotment = spent / (pct/100) —
-- real arithmetic on the two numbers the page actually shows, not a guess —
-- per reading, so readings carry used_amount/remaining_amount/used_percent
-- directly; bucket_status already renders a usd bucket's balance straight
-- off the latest reading, same as Flow/Opus/HeyGen.
--
-- Idempotent: every INSERT is guarded by a NOT EXISTS on the natural key, so
-- a re-run touches zero rows. No view changes needed — bucket_status already
-- renders any renewing_allotment/usd bucket generically by label, the same
-- reason migration 9 and migration 14 needed none.
-- =============================================================================

-- 1. Catalog template — future instantiate_tool('claude-code') calls get the
--    usage-credits bucket alongside the 5-hour + weekly + Fable buckets.
insert into catalog_bucket_templates
  (catalog_id, label, kind, reset_kind, intent, feed_style, unit,
   default_allotment, reset_interval, method, feasibility, source_locator, notes)
select
  c.id, 'usage credits', 'renewing_allotment', 'fixed', 'conserve', 'snapshot', 'usd',
  null, interval '1 mon', 'browser_extension', 'easy',
  'claude.ai usage panel (DOM text, "Usage credits" card)',
  'Overage-credit pool for the Max plan; allotment/remaining derived from spent + percent-used (the panel never states a total) — see extension/src/lib/claude-usage.js. Confirmed live 2026-07-09 (TT-036).'
from tool_catalog c
where c.slug = 'claude-code'
  and not exists (
    select 1 from catalog_bucket_templates t
    where t.catalog_id = c.id and t.label = 'usage credits'
  );

-- 2. Backfill already-instantiated claude-code tools so the extension's
--    usage-credits readings have somewhere to land immediately. anchor_at
--    mirrors instantiate_tool's own convention for a brand-new fixed-reset
--    bucket (today, truncated) — the real cycle boundary self-corrects once
--    a live reading's resets_at arrives. user_id is set explicitly from the
--    owning tool, not left to its `default auth.uid()` — this INSERT runs as
--    the migration role (no JWT claim), so the default would resolve to null
--    and violate the not-null constraint (same gotcha migration 14 hit,
--    caught there by a local dry run against a real instantiated tool).
insert into limit_buckets
  (tool_id, label, kind, reset_kind, intent, feed_style, unit, allotment, reset_interval, anchor_at, user_id)
select
  tl.id, 'usage credits', 'renewing_allotment', 'fixed', 'conserve', 'snapshot', 'usd',
  null, interval '1 mon', date_trunc('day', now()), tl.user_id
from tools tl
join tool_catalog c on c.id = tl.catalog_id
where c.slug = 'claude-code'
  and not exists (
    select 1 from limit_buckets b where b.tool_id = tl.id and b.label = 'usage credits'
  );

-- 3. Ingestion source per new bucket — mirrors instantiate_tool's own insert.
--    Same user_id fix as step 2 (ingestion_sources.user_id also defaults to
--    auth.uid(), also null under the migration role).
insert into ingestion_sources (bucket_id, method, feasibility, locator, user_id)
select
  b.id, 'browser_extension', 'easy', 'claude.ai usage panel (DOM text, "Usage credits" card)', b.user_id
from limit_buckets b
join tools tl on tl.id = b.tool_id
join tool_catalog c on c.id = tl.catalog_id
where c.slug = 'claude-code'
  and b.label = 'usage credits'
  and not exists (
    select 1 from ingestion_sources s where s.bucket_id = b.id
  );
