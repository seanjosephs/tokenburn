-- =============================================================================
-- Tokenburn — Migration 48: bucket-template reconciliation (TT-045)
-- Flags any catalog bucket template that SHOULD have produced a limit_buckets
-- row for an instantiated, catalog-linked tool but did not.
-- =============================================================================
-- Migrations 14 (Fable weekly cap) and 20 (Claude usage credits) both add a
-- catalog_bucket_templates row (step 1) and then backfill limit_buckets for
-- already-instantiated tools (step 2) via
--   INSERT ... SELECT ... FROM tools JOIN tool_catalog WHERE slug = '…'
-- When no such tool is instantiated at migration time, step 2 matches ZERO rows
-- and says nothing: the template exists, but the tool the user later relies on
-- has no bucket to receive its readings. instantiate_tool (migration 6) copies
-- catalog_bucket_templates.label -> limit_buckets.label verbatim, so LABEL is
-- the natural key between a template and its instantiated bucket — the same key
-- both migrations' own NOT EXISTS idempotency guards use.
--
-- This is a reconciliation view, not a fix: one row per missing (tool, template)
-- pair. Modeled on bucket_slugs (migration 37): security_invoker keeps RLS
-- applied as the querying user, so tools/limit_buckets are owner-scoped and
-- catalog rows (readable to all authenticated) join cleanly. Additive only —
-- nothing is dropped and no existing query changes, so an already-installed app
-- that lacks this file still boots.
--
-- Scope note: only is_active tools are checked. retire_tool (migration 43) sets
-- is_active=false on a tool AND its buckets but keeps both rows, so a retired
-- tool cannot become a false positive; restricting to active tools also matches
-- the set the dashboard actually renders and periodChainFaults' active default.
-- =============================================================================

create or replace view bucket_template_gaps with (security_invoker = true) as
select
  c.slug        as slug,
  c.id          as catalog_id,
  t.id          as tool_id,
  t.name        as tool_name,
  t.is_active   as tool_is_active,
  tpl.id        as template_id,
  tpl.label     as missing_label,
  tpl.kind      as kind,
  tpl.unit      as unit
from tools t
join tool_catalog c
  on c.id = t.catalog_id                 -- instantiated + linked to a catalog entry
join catalog_bucket_templates tpl
  on tpl.catalog_id = c.id               -- every bucket that tool's catalog defines
left join limit_buckets b
  on b.tool_id = t.id
 and b.label   = tpl.label               -- the bucket instantiate_tool would have created
where b.id is null                       -- ... but no such bucket exists
  and t.is_active;                       -- only tools the dashboard actually renders

comment on view bucket_template_gaps is
  'Reconciliation: catalog bucket templates with an instantiated, linked tool but no matching limit_buckets row (by label). Catches migrations whose bucket backfill matched zero rows silently (e.g. 14 Fable, 20 usage-credits). Empty = healthy.';

grant select on bucket_template_gaps to authenticated;
