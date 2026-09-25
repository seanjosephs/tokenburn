-- =============================================================================
-- Tokenburn — Migration 30: a visit-fed source cannot promise a 5-minute clock
-- =============================================================================
-- Sean: "claude went stale at 32min and didn't show anything again ... Why is
-- this so hard?"
--
-- It was this. Staleness fires at 3x the bucket's declared cadence:
--
--     now() - tool_checked_at > (cadence_seconds * 3)
--
-- and two of Claude Code's four buckets ('usage credits', 'weekly cap - Fable')
-- declared cadence_seconds = 300 while their ingest method is
-- browser_extension. A browser_extension source only delivers while Sean has
-- the site open. Declaring a 300-second cadence for it is a promise the source
-- structurally cannot keep, so the dial marked itself stale FIFTEEN MINUTES
-- after he closed the tab -- every time, forever. One stale bucket is enough to
-- grey the whole gauge (rollups flag on any stale bucket with headroom), so
-- Claude read as a dead feed while being the tool he had used most recently.
--
-- The same two buckets' siblings ('5-hour window', 'weekly cap') were already
-- 3600 on the identical method. The 300s values were simply inconsistent seed
-- data, not a considered choice -- nothing polls Claude every five minutes and
-- nothing ever could.
--
-- WHAT THIS CHANGES. Every ENABLED browser_extension source is normalised to
-- 3600s, so a visit-fed dial tolerates three hours between visits before it
-- claims the feed stopped. That is the honest reading of "nobody has checked
-- this tool lately" for a source that only runs when you are looking at the
-- page. Other methods are untouched: local_file (the helper, which really does
-- tick on a timer) and api_endpoint keep their own cadences, because for them a
-- short cadence is a promise the source CAN keep.
--
-- WHAT THIS DOES NOT DO. It does not make a dial refresh itself. Nothing can:
-- there is no Anthropic usage API and no server-side poller, so the extension
-- visiting the page is the only thing that can produce a Claude reading. This
-- migration only stops the dashboard from declaring the feed broken in the
-- ordinary gap between two visits.
--
-- Idempotent: the update is gated on the current value, so a re-run touches
-- zero rows.
-- =============================================================================

update ingestion_sources
   set cadence_seconds = 3600
 where is_enabled
   and method = 'browser_extension'
   and cadence_seconds < 3600;

-- Keep the catalog defaults in step, so a tool instantiated tomorrow does not
-- reintroduce the same false promise. Guarded to the same condition.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_name = 'ingestion_source_presets' and column_name = 'cadence_seconds'
  ) then
    update ingestion_source_presets
       set cadence_seconds = 3600
     where method = 'browser_extension'
       and cadence_seconds < 3600;
  end if;
end $$;
