-- =============================================================================
-- Tokenburn — Migration 19: Gemini + Flow staleness horizon matches the wake (TT-035)
-- =============================================================================
-- Migration 15 fixed this for Claude and flagged the follow-up: "Gemini/Flow are
-- also visit-fed but have no wake yet." They now DO — TT-034 added both to the
-- scheduled background wake (WAKE_TARGETS), which fires HOURLY
-- (WAKE_INTERVAL_MINUTES = 60). But their browser_extension ingestion_sources
-- still carry cadence_seconds = 300 (the table default stamped by
-- instantiate_tool), so is_stale trips at 3x300 = 900s = 15 MINUTES.
--
-- Result: a wake feeds Gemini/Flow fresh at :00, then the dial reads is_stale by
-- :15 and stays stale until the next wake at :00 — stale ~45 min of every hour,
-- even though the data is perfectly good (a 5-hour / weekly / monthly window
-- barely moves in an hour). Every surface then shows "stale / wake the feed" and
-- the owner reaches for a manual refresh the automation was supposed to retire.
--
-- Fix: mirror migration 15 — set the browser_extension cadence to the wake
-- interval (3600s), so the horizon becomes 3x3600 = 3h. A wake (or any tab
-- visit) keeps the dial "checked recently" well past the next hourly wake,
-- surviving two missed wakes before it honestly reads stale. Short windows still
-- self-null the instant their own resets_at passes (reading_expired in
-- bucket_status, migration 12), so this never shows an expired percent as
-- current — it only stops a fresh reading from being blanked as "dead pipeline"
-- between hourly wakes.
--
-- Scope: browser_extension sources on gemini-app and google-flow only. Every
-- other tool is untouched. Idempotent: the cadence_seconds < 3600 guard makes a
-- re-run touch zero rows.
-- =============================================================================

update public.ingestion_sources s
set cadence_seconds = 3600
from public.limit_buckets b
join public.tools t on t.id = b.tool_id
join public.tool_catalog c on c.id = t.catalog_id
where s.bucket_id = b.id
  and c.slug in ('gemini-app', 'google-flow')
  and s.method = 'browser_extension'
  and s.cadence_seconds < 3600;
