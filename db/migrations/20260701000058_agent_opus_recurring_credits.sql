-- =============================================================================
-- Migration 58: Agent Opus is one number, "recurring credits". [TT-090]
--
-- The catalog gave Agent Opus two pools, 'daily credits' (200) and 'annual
-- credits' (3600). Opus's own dashboard shows one figure, labelled "Recurring
-- credits", and that is the only thing the extension's reader can take off the
-- page. The reader wrote it to a third name, 'monthly credits', that no install
-- has, so every reading was dropped.
--
-- Same shape as HeyGen after migration 45: one running balance, no invented
-- allotment (the grant depends on the plan; set it in Settings → Credits along
-- with the date it renews). The reader now writes 'recurring credits'.
--
-- An install that already instantiated the old pair keeps its history: 'daily
-- credits' becomes the one pool, 'annual credits' is switched off, not deleted.
-- A tool made with Add anything is not a catalog tool and is untouched.
-- Idempotent. seed.sql carries the same template for a fresh store.
-- =============================================================================

delete from catalog_bucket_templates t
using tool_catalog c
where t.catalog_id = c.id
  and c.slug = 'agent-opus'
  and t.label = 'annual credits';

update catalog_bucket_templates t
   set label             = 'recurring credits',
       kind              = 'prepaid_balance',
       reset_kind        = 'none',
       intent            = 'conserve',
       reset_interval    = null,
       default_allotment = null,
       source_locator    = 'clip.opus.pro dashboard (DOM text: "Recurring credits N")',
       notes             = 'One running balance, the figure Opus labels "Recurring credits". '
                        || 'The grant and its renewal date depend on the plan; set them in Settings.'
  from tool_catalog c
 where t.catalog_id = c.id
   and c.slug = 'agent-opus'
   and t.label = 'daily credits';

update tool_catalog
   set description = 'One running credit balance ("Recurring credits"); scrape-only'
 where slug = 'agent-opus'
   and description is distinct from 'One running credit balance ("Recurring credits"); scrape-only';

update limit_buckets b
   set label = 'recurring credits', kind = 'prepaid_balance', reset_kind = 'none',
       intent = 'conserve', reset_interval = null, anchor_at = null, allotment = null
  from tools t join tool_catalog c on c.id = t.catalog_id
 where b.tool_id = t.id and c.slug = 'agent-opus' and b.label = 'daily credits'
   and not exists (select 1 from limit_buckets x where x.tool_id = t.id and x.label = 'recurring credits');

update limit_buckets b
   set is_active = false
  from tools t join tool_catalog c on c.id = t.catalog_id
 where b.tool_id = t.id and c.slug = 'agent-opus' and b.label = 'annual credits' and b.is_active;
