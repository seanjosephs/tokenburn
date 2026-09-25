-- =============================================================================
-- Tokenburn — Migration 15: Claude's staleness horizon matches how it's fed (TT-034)
-- =============================================================================
-- Claude is fed OPPORTUNISTICALLY, not on a scraper's clock. The browser
-- extension can only capture a reading when a completion streams inside the
-- claude.ai TAB (message_limit SSE) or the usage panel is open. Sean works in
-- Claude Code, so real captures are hours apart — and the scheduled background
-- wake (TT-027) fires only HOURLY (WAKE_INTERVAL_MINUTES = 60).
--
-- But every Claude ingestion_source carried cadence_seconds = 300 (the table
-- default, stamped by instantiate_tool), so is_stale trips at 3x300 = 900s =
-- 15 MINUTES. Result: the whole Claude tool flips to is_stale ~15 min after
-- each capture — i.e. most of the day — and every surface (menu-bar strip,
-- popover, full view) shows "wake the feed" instead of the last-known weekly
-- standing that is still perfectly good (a 7-day window barely moves in an
-- hour). Worse, it means TT-027's hourly wake could NEVER keep the dial live:
-- a wake at :00 goes stale by :15 until the next wake at :00.
--
-- Fix: set Claude's browser_extension cadence to the wake interval (3600s), so
-- the horizon becomes 3x3600 = 3h. A wake (or any tab visit) then keeps the
-- dial "checked recently" until well past the next hourly wake — surviving two
-- missed wakes before it honestly reads stale. The 5-hour window still
-- self-nulls the instant its own resets_at passes (reading_expired in
-- bucket_status, migration 12) — this only stops a slow weekly signal from
-- being blanked as "dead pipeline" between sparse captures; it never shows an
-- expired short-window percent as current.
--
-- Scope: browser_extension sources on claude-code only. The local_file
-- reconstructed-JSONL fallback (600s, being retired under TT-024) and every
-- other tool (Gemini/Flow are also visit-fed but have no wake yet — a possible
-- follow-up) are left untouched. Idempotent: the cadence_seconds < 3600 guard
-- makes a re-run touch zero rows.
-- =============================================================================

update public.ingestion_sources s
set cadence_seconds = 3600
from public.limit_buckets b
join public.tools t on t.id = b.tool_id
join public.tool_catalog c on c.id = t.catalog_id
where s.bucket_id = b.id
  and c.slug = 'claude-code'
  and s.method = 'browser_extension'
  and s.cadence_seconds < 3600;
