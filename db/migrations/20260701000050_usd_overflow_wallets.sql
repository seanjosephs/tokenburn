-- =============================================================================
-- Tokenburn — Migration 50: usd overflow wallets  [TT-078]
-- =============================================================================
-- Claude Code's `usage credits` bucket is an OVERFLOW wallet: pay-as-you-go
-- money that is drawn only once a plan cap is hit, and whose balance never
-- expires. Migration 20 modelled it as a renewing_allotment on a fixed monthly
-- reset because claude.ai's panel shows a monthly "Resets <date>" beside it —
-- but that date is the SPEND COUNTER resetting (migration 27 said as much:
-- "Resets Sep 1 is the SPEND counter resetting, not the purchased balance
-- expiring"). The live store proved it on 2026-09-01: used_amount fell back to
-- 0 and remaining_amount stayed exactly where it was.
--
-- Owner, 2026-09-02: "the amount of money for Claude or for Chat that is
-- captured and is about actual USD doesn't really need to factor into anything
-- until it's used". So:
--   * the balance is a non-expiring prepaid_balance with no cycle — the same
--     shape migration 45 gave HeyGen, for the same reason (a running balance
--     has no clock, and a stale anchor on a "1 mon" interval draws countdowns
--     that mean nothing);
--   * the balance renders nowhere as a number (dashboard/src/derive.js keeps
--     the one-tool-one-surface skip); what enters True Cost is the money
--     actually DRAWN from it, read off daily_burn (migration 7), in place of
--     the purchase that funded it — see walletAwareCashEntries in derive.js;
--   * ChatGPT gets the same wallet, because it has the same overflow
--     semantics. No chatgpt.com scrape exists, so it is manual-fed: the
--     balance is typed in Settings > Edit > Credits, top-ups via Add Credits.
--
-- Idempotent: the reshapes are keyed on reset_kind <> 'none', the inserts on
-- NOT EXISTS by natural key. Explicit user_id throughout — this runs as the
-- migration role, where auth.uid() is null (migration 20's lesson). Fresh
-- stores: seed.sql carries the same template shapes, since migrations apply
-- before seed and the catalog is empty when this runs.
-- =============================================================================

-- ---- 1. Claude Code: the template becomes a running balance -----------------
-- method / locator / label untouched: the claude.ai usage-panel scraper (since
-- retired by TT-073, and this wallet by migration 55) anchored on the label
-- 'usage credits'.

update catalog_bucket_templates t
   set kind              = 'prepaid_balance',
       reset_kind        = 'none',
       reset_interval    = null,
       default_allotment = null,
       notes             = 'Overflow wallet for the Max plan: pay-as-you-go money '
                        || 'drawn only once a plan cap is hit, never expiring. The '
                        || 'panel''s monthly "Resets" date is its spend counter, not '
                        || 'the balance. Allotment/remaining derived (spent / (pct/100)) '
                        || 'by the claude.ai usage-panel reader. The balance renders '
                        || 'nowhere; its spend enters True Cost (migration 50, TT-078).'
  from tool_catalog c
 where t.catalog_id = c.id
   and c.slug = 'claude-code'
   and t.label = 'usage credits'
   and t.reset_kind <> 'none';

-- ---- 2. Claude Code: existing wallets, same shape ----------------------------
-- rollover is left alone (creditsAtRisk reads rollover_periods, already null).

update limit_buckets b
   set kind           = 'prepaid_balance',
       reset_kind     = 'none',
       reset_interval = null,
       anchor_at      = null,
       allotment      = null,
       updated_at     = now()
  from tools t
  join tool_catalog c on c.id = t.catalog_id
 where b.tool_id = t.id
   and c.slug = 'claude-code'
   and b.label = 'usage credits'
   and b.unit = 'usd'
   and b.is_active
   and b.reset_kind <> 'none';

-- ---- 3. ChatGPT: the same wallet, manual-fed ---------------------------------

insert into catalog_bucket_templates
  (catalog_id, label, kind, reset_kind, intent, feed_style, unit,
   default_allotment, reset_interval, method, feasibility, source_locator, notes, purchasable)
select
  c.id, 'usage credits', 'prepaid_balance', 'none', 'conserve', 'snapshot', 'usd',
  null, null, 'manual', 'manual',
  'Settings > Edit > Credits (no chatgpt.com scrape exists)',
  'Overflow wallet: pay-as-you-go money drawn only once a plan cap is hit, never '
  || 'expiring. Manual-fed — the balance you type is the reading; top-ups via Add '
  || 'Credits. The balance renders nowhere; its spend enters True Cost (migration 50, TT-078).',
  true
from tool_catalog c
where c.slug = 'chatgpt'
  and not exists (
    select 1 from catalog_bucket_templates t
    where t.catalog_id = c.id and t.label = 'usage credits'
  );

-- ---- 4. ChatGPT: backfill already-instantiated tools -------------------------
-- Keeps bucket_template_gaps (migration 48) clean: a template with no bucket on
-- an active tool is exactly the orphan that view exists to catch.

insert into limit_buckets
  (tool_id, label, kind, reset_kind, intent, feed_style, unit,
   allotment, reset_interval, anchor_at, purchasable, user_id)
select
  tl.id, 'usage credits', 'prepaid_balance', 'none', 'conserve', 'snapshot', 'usd',
  null, null, null, true, tl.user_id
from tools tl
join tool_catalog c on c.id = tl.catalog_id
where c.slug = 'chatgpt'
  and tl.is_active
  and not exists (
    select 1 from limit_buckets b where b.tool_id = tl.id and b.label = 'usage credits'
  );

-- ---- 5. ingestion source per new ChatGPT wallet ------------------------------
-- Mirrors instantiate_tool's own insert; ('manual','manual') is what migration
-- 44 writes for a bucket nothing feeds.

insert into ingestion_sources (bucket_id, method, feasibility, locator, user_id)
select
  b.id, 'manual', 'manual', 'Settings > Edit > Credits (no chatgpt.com scrape exists)', b.user_id
from limit_buckets b
join tools tl on tl.id = b.tool_id
join tool_catalog c on c.id = tl.catalog_id
where c.slug = 'chatgpt'
  and b.label = 'usage credits'
  and not exists (
    select 1 from ingestion_sources s where s.bucket_id = b.id
  );
