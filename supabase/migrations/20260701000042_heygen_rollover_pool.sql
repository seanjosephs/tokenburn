-- -----------------------------------------------------------------------------
-- Migration 42: HeyGen exposes TWO credit pools, not one.
--
-- HeyGen's own Usage & History panel shows them separately:
--
--     Monthly credits   587   "Resets on Jan 8"
--     Rollover credits  1,119
--     Credits           13 used · 1,706 remaining   [Monthly] [Rollover]
--
-- The catalog modelled only the monthly allotment, so the rollover pool had
-- nowhere to land and both had to be crammed into one bucket. That is what made
-- the balance exceed its own allotment and read as negative usage (migration 41
-- stopped the nonsense; this fixes the cause).
--
-- The two behave differently and that difference is the product's whole point:
-- the monthly grant resets and its unused portion moves to rollover, while the
-- rollover pool persists. They need separate dials.
-- -----------------------------------------------------------------------------

insert into catalog_bucket_templates
  (catalog_id, label, kind, reset_kind, intent, feed_style, unit,
   default_allotment, reset_interval, method, feasibility, notes)
select c.id, 'rollover credits', 'prepaid_balance', 'none', 'conserve', 'snapshot', 'credits',
       null, null, 'manual', 'manual',
       'Unused monthly credits accumulate here. Shown by HeyGen as its own "Rollover credits" figure, separate from the monthly grant; the two sum to the headline remaining balance.'
from tool_catalog c
where c.slug = 'heygen'
  and not exists (
    select 1 from catalog_bucket_templates t
     where t.catalog_id = c.id and t.label = 'rollover credits');
