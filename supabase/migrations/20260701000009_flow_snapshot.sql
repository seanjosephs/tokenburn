-- =============================================================================
-- token tool — Tier 2 support: Flow flips to snapshot feed
-- Migration 9: google-flow 'monthly credits' feed_style event -> snapshot
--              (catalog template + already-instantiated buckets + the stale
--              source locator that described click-tracking)
-- =============================================================================
-- The browser extension scrapes Flow's remaining-credits COUNTER and writes
-- remaining_amount snapshot readings, but the seeded bucket was 'event'-fed
-- (dial = allotment - sum(transactions)), so bucket_status ignored those
-- snapshots and the dial never moved — the "Flow caveat" the README carried
-- as an open decision.
--
-- Decision (2026-07-02): the counter is ground truth — flip the bucket to
-- 'snapshot'. Click-event tracking via `transactions` remains a possible
-- SUPPLEMENT later (per-project attribution), but the scraped counter drives
-- the dial. No view changes: bucket_status already renders snapshot-remaining
-- buckets (remaining_amount branch), and reading_deltas/daily_burn pick up
-- the burn history from the snapshot differences for free.
--
-- Idempotent: every UPDATE filters on the old value, so a re-run touches zero
-- rows (and never re-fires limit_buckets' updated_at trigger). seed.sql is
-- updated in the same commit so FRESH installs get the snapshot template;
-- this migration is what flips databases seeded before it.
-- =============================================================================

-- 1. The catalog template — future instantiate_tool('google-flow') calls get a
--    snapshot bucket, and the copied source locator names the counter, not the
--    never-shipped click tracker.
update catalog_bucket_templates t
set feed_style     = 'snapshot',
    source_locator = 'flow page remaining-credits counter (DOM text)',
    notes          = 'counter is ground truth (extension snapshot); click-events via transactions remain a possible supplement'
from tool_catalog c
where c.id = t.catalog_id
  and c.slug = 'google-flow'
  and t.label = 'monthly credits'
  and t.feed_style = 'event';

-- 2. Already-instantiated buckets — every user bucket spawned from that
--    template flips too, so the extension's existing snapshot readings start
--    driving the dial immediately. Runs as the migration role (bypasses RLS
--    by design: this is a schema-owner data fix, scoped by the natural key).
update limit_buckets b
set feed_style = 'snapshot'
from tools tl
join tool_catalog c on c.id = tl.catalog_id
where tl.id = b.tool_id
  and c.slug = 'google-flow'
  and b.label = 'monthly credits'
  and b.feed_style = 'event';

-- 3. Their ingestion sources — instantiate_tool copied the template's old
--    'flow generate clicks' locator; retext it so the per-bucket recipe
--    matches what actually feeds the dial. Only rows still carrying the old
--    text are touched (a user-customized locator is left alone).
update ingestion_sources s
set locator = 'flow page remaining-credits counter (DOM text)'
from limit_buckets b
join tools tl on tl.id = b.tool_id
join tool_catalog c on c.id = tl.catalog_id
where b.id = s.bucket_id
  and c.slug = 'google-flow'
  and b.label = 'monthly credits'
  and s.locator = 'flow generate clicks';
