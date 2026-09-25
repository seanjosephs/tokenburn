-- =============================================================================
-- Tokenburn — Migration 45: HeyGen is one credit number, not two  [TT-065]
-- =============================================================================
-- Migration 42 split HeyGen into `monthly credits` + `rollover credits` and put
-- BOTH into catalog_bucket_templates — shared preset data, so every user who
-- adds HeyGen from the picker inherits the split. It was modelled from one
-- account's annual arrangement (Sean, 2026-08-27: "a one off because of the
-- change in the plan and tool after i paid for a year"), and the template it
-- wrote says so in its own notes: "annual plan: refreshes on billing-day
-- anniversary, rolls over until annual renewal", with a 200/mo default that
-- matched nobody. A billing accident got read as how HeyGen works.
--
-- -----------------------------------------------------------------------------
-- WHY ONE BUCKET IS NOT A SIMPLIFICATION BUT A CORRECTION
-- -----------------------------------------------------------------------------
-- The split is unfillable. HeyGen's only automatic source is the content script
-- on app.heygen.com, and it captures ONE number:
--
--     extension/src/lib/heygen.js
--     const BUCKET_LABEL = 'monthly credits';
--     const m = text.match(/([\d,]+)\s+remaining\b/i);
--
-- HeyGen's panel reads `Credits  13 used · 1,706 remaining  [Monthly] [Rollover]`
-- — 1,706 is the COMBINED headline, and Monthly/Rollover are a breakdown beneath
-- it. So the scraper writes the total into the bucket that is supposed to hold
-- only the monthly grant, while the rollover bucket keeps its own 1,119 beside
-- it. Nobody had hit it yet only because the last write was manual; the next
-- visit to app.heygen.com would have shown 1,706 AND 1,119 on the rail — the
-- rollover counted twice, 2,825 for an account holding 1,706.
--
-- Two buckets can only ever be right if something can fill two buckets. Nothing
-- can. One bucket, fed by the one number that exists.
--
-- -----------------------------------------------------------------------------
-- WHAT THIS DOES
-- -----------------------------------------------------------------------------
--   catalog — `rollover credits` is deleted; `monthly credits` becomes `credits`,
--             a prepaid_balance with no reset. The label change is matched by
--             extension/src/lib/heygen.js in the same commit.
--   tools   — an existing HeyGen tool folds the two balances into one reading on
--             the surviving bucket, then RETIRES the rollover bucket rather than
--             deleting it (Bible #42: removal is soft for anything carrying
--             cost — its readings are history and stay queryable).
--   anchor  — the surviving bucket's anchor_at held 2027-01-08, a FUTURE date on
--             a "1 mon" interval, which is why a monthly bucket computed a reset
--             133 days out and drew a 3206-hour countdown. A prepaid_balance has
--             no cycle, so the anchor and interval are cleared outright.
--
-- Retiring a bucket only became meaningful in this same change: limit_buckets
-- has carried is_active since migration 1 and bucket_status has projected it,
-- but nothing on the dashboard read it, so a retired bucket rendered exactly
-- like a live one. dashboard/src/app.js now drops inactive buckets at the data
-- boundary.
-- =============================================================================

-- ---- 1. the catalog preset: one bucket ---------------------------------------

delete from catalog_bucket_templates t
using tool_catalog c
where t.catalog_id = c.id
  and c.slug = 'heygen'
  and t.label = 'rollover credits';

update catalog_bucket_templates t
   set label             = 'credits',
       kind              = 'prepaid_balance',
       reset_kind        = 'none',
       intent            = 'conserve',
       reset_interval    = null,
       default_allotment = null,
       method            = 'browser_extension',
       feasibility       = 'scrape',
       notes             = 'One running credit balance. HeyGen shows a monthly '
                        || 'grant and a rollover pool as a breakdown, but its '
                        || 'headline — and the only figure the content script '
                        || 'can read — is the combined remaining total, so '
                        || 'Tokenburn tracks that single number.'
  from tool_catalog c
 where t.catalog_id = c.id
   and c.slug = 'heygen'
   and t.label = 'monthly credits';

-- ---- 2. existing tools: fold, then retire ------------------------------------
-- Written to run against ANY store, including one that never had the split and
-- one where a previous run already collapsed it — every step is keyed on both
-- buckets still existing and active, so re-running changes nothing.

with hey as (
  select t.id as tool_id, t.user_id
    from tools t
    join tool_catalog c on c.id = t.catalog_id
   where c.slug = 'heygen'
),
pair as (
  select h.tool_id,
         h.user_id,
         (select b.id from limit_buckets b
           where b.tool_id = h.tool_id and b.label = 'monthly credits' and b.is_active) as keep_id,
         (select b.id from limit_buckets b
           where b.tool_id = h.tool_id and b.label = 'rollover credits' and b.is_active) as drop_id
    from hey h
),
folded as (
  select p.*,
         (select r.remaining_amount from readings r
           where r.bucket_id = p.keep_id order by r.measured_at desc limit 1) as keep_remaining,
         (select r.remaining_amount from readings r
           where r.bucket_id = p.drop_id order by r.measured_at desc limit 1) as drop_remaining
    from pair p
   where p.keep_id is not null and p.drop_id is not null
)
insert into readings (bucket_id, measured_at, remaining_amount, via, confidence, user_id, raw)
select f.keep_id,
       now(),
       coalesce(f.keep_remaining, 0) + coalesce(f.drop_remaining, 0),
       'manual',
       'manual',
       f.user_id,
       jsonb_build_object(
         'source', 'migration 45',
         'note',   'monthly grant + rollover pool folded into one balance',
         'monthly', f.keep_remaining,
         'rollover', f.drop_remaining)
  from folded f
 where f.keep_remaining is not null or f.drop_remaining is not null;

-- Soft removal: the rollover bucket keeps its rows and its history.
update limit_buckets b
   set is_active  = false,
       updated_at = now()
  from tools t
  join tool_catalog c on c.id = t.catalog_id
 where b.tool_id = t.id
   and c.slug = 'heygen'
   and b.label = 'rollover credits'
   and b.is_active;

-- The survivor becomes what it always was: a running balance with no cycle.
update limit_buckets b
   set label          = 'credits',
       kind           = 'prepaid_balance',
       reset_kind     = 'none',
       intent         = 'conserve',
       reset_interval = null,
       anchor_at      = null,
       allotment      = null,
       rollover       = true,
       updated_at     = now()
  from tools t
  join tool_catalog c on c.id = t.catalog_id
 where b.tool_id = t.id
   and c.slug = 'heygen'
   and b.label = 'monthly credits'
   and b.is_active;
