-- =============================================================================
-- Tokenburn — Migration 14: Fable weekly cap (TT-023)
-- Adds a 'weekly cap · Fable' bucket to claude-code. The extension's usage-
-- panel scraper (extension/src/lib/claude-usage.js) already emits a reading
-- labeled 'weekly cap · Fable' — claude.ai reports Fable's weekly pool
-- separately from the all-models weekly pool — but no bucket existed to
-- receive it, so the service worker silently dropped it as "no bucket".
-- =============================================================================
-- Same three-part shape as migration 9 (INSERT instead of UPDATE): the
-- catalog template (future instantiate_tool('claude-code') calls get it for
-- free), already-instantiated claude-code tools (backfilled here), and their
-- ingestion_sources. cadence_seconds/is_enabled take their table defaults
-- (300s/true) — the same horizon claude_wk already carries per Decision #21's
-- correction (instantiate_tool stamps this on every bucket at creation time).
--
-- Idempotent: every INSERT is guarded by a NOT EXISTS on the natural key, so
-- a re-run touches zero rows. No view changes needed — bucket_status already
-- renders any renewing_allotment/percent bucket generically by label, the
-- same reason migration 9 needed none.
-- =============================================================================

-- 1. Catalog template — future instantiate_tool('claude-code') calls get the
--    Fable bucket alongside the 5-hour + all-models weekly buckets.
insert into catalog_bucket_templates
  (catalog_id, label, kind, reset_kind, intent, feed_style, unit,
   default_allotment, reset_interval, method, feasibility, source_locator, notes)
select
  c.id, 'weekly cap · Fable', 'renewing_allotment', 'rolling', 'maximize', 'snapshot', 'percent',
  null, interval '7 days', 'browser_extension', 'easy',
  'claude.ai usage panel (DOM text, Fable card)',
  'Fable model weekly cap, distinct from the all-models weekly pool; scraper already emits this label'
from tool_catalog c
where c.slug = 'claude-code'
  and not exists (
    select 1 from catalog_bucket_templates t
    where t.catalog_id = c.id and t.label = 'weekly cap · Fable'
  );

-- 2. Backfill already-instantiated claude-code tools so the extension's
--    existing Fable readings have somewhere to land immediately.
--    user_id is set explicitly from the owning tool, not left to its
--    `default auth.uid()` — this INSERT runs as the migration role (no JWT
--    claim), so the default would resolve to null and violate the not-null
--    constraint (caught by a local dry run against a real instantiated tool).
insert into limit_buckets
  (tool_id, label, kind, reset_kind, intent, feed_style, unit, allotment, reset_interval, anchor_at, user_id)
select
  tl.id, 'weekly cap · Fable', 'renewing_allotment', 'rolling', 'maximize', 'snapshot', 'percent',
  null, interval '7 days', null, tl.user_id
from tools tl
join tool_catalog c on c.id = tl.catalog_id
where c.slug = 'claude-code'
  and not exists (
    select 1 from limit_buckets b where b.tool_id = tl.id and b.label = 'weekly cap · Fable'
  );

-- 3. Ingestion source per new bucket — mirrors instantiate_tool's own insert.
--    Same user_id fix as step 2 (ingestion_sources.user_id also defaults to
--    auth.uid(), also null under the migration role).
insert into ingestion_sources (bucket_id, method, feasibility, locator, user_id)
select
  b.id, 'browser_extension', 'easy', 'claude.ai usage panel (DOM text, Fable card)', b.user_id
from limit_buckets b
join tools tl on tl.id = b.tool_id
join tool_catalog c on c.id = tl.catalog_id
where c.slug = 'claude-code'
  and b.label = 'weekly cap · Fable'
  and not exists (
    select 1 from ingestion_sources s where s.bucket_id = b.id
  );
