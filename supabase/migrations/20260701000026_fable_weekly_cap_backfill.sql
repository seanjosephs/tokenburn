-- =============================================================================
-- Tokenburn — Migration 26: the Fable weekly cap, actually created  [TT-023]
-- =============================================================================
-- Migration 14 added the 'weekly cap · Fable' bucket for claude-code: catalog
-- template, backfill for already-instantiated tools, ingestion source. The
-- template landed. The bucket did not — the same failure migration 25 fixed for
-- Claude's usage-credits pool, from the same cause: the backfill ran before
-- Sean's Claude Code tool existed, matched zero rows, and migrations do not
-- re-run. Two features have now been lost this way; it is worth naming as a
-- pattern rather than a coincidence.
--
-- What makes this one urgent rather than tidy: THE READING IS ALREADY BEING
-- PRODUCED AND THROWN AWAY.
--
-- extension/src/lib/claude-usage.js parses claude.ai's usage panel in a single
-- pass and emits three labelled readings — '5-hour window', 'weekly cap', and
-- 'weekly cap · Fable' (line 44, matched on /\bfable\b/i). Live data confirms
-- the first two are arriving: as of 2026-08-11 the 5-hour bucket holds 1,325
-- browser_extension readings and the weekly bucket 1,145, both delivered that
-- day. (The helper's local_file feed for the same buckets went quiet on
-- 2026-08-05/06; the extension is the live source now.)
--
-- The Fable reading comes off the same parse, from the same page load, and has
-- had nowhere to land this entire time. Creating the bucket does not add a
-- capability — it stops discarding one.
--
-- Honest limit: whether claude.ai currently renders a Fable card in Sean's
-- panel cannot be determined from SQL. If it does not, this bucket simply stays
-- empty, which costs nothing — dashboard/src/derive.js:486 looks the bucket up
-- by label and app.js renders its ring only when present.
--
-- Steps 1 and 2 are migration 14's own inserts, re-run verbatim now that the
-- tool exists. anchor_at stays null, as it did there: a rolling window's phase
-- comes from the reading's resets_at, not from a stored anchor.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. The bucket — migration 14 step 2, re-run
-- -----------------------------------------------------------------------------
-- user_id is set explicitly from the owning tool rather than left to
-- `default auth.uid()`: this runs as the migration role with no JWT claim, so
-- the default would resolve to null and violate the not-null constraint.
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

-- -----------------------------------------------------------------------------
-- 2. Its ingestion source — migration 14 step 3, re-run
-- -----------------------------------------------------------------------------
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
