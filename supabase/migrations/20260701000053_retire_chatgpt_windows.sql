-- =============================================================================
-- Tokenburn Migration 53: retire ChatGPT's 5-hour and 3-hour windows  [TT-062]
-- =============================================================================
-- Owner ruling (Sean 2026-09-14): retire the ChatGPT 5-hour dial and fence the
-- helper's fallback. OpenAI collapsed the Codex rate-limit payload to a single
-- weekly window in July 2026: `primary` is the 10080-minute cap and `secondary`
-- is null in every main-allowance line since. The 5-hour bucket has had no
-- honest source since 2026-07-12. The only 300-minute window that still
-- appears belongs to one sub-model quota (limit_id codex_bengalfox, about 1%
-- of lines), and the helper's file-level fallback routed it into the
-- whole-tool bucket twice, painting 0% for all of ChatGPT. That fallback is
-- removed in the helper in the same change.
--
-- The '3-hour window' bucket was seeded for a chatgpt.com scrape that was
-- never built and has never received a reading; it cycled through the popover
-- as "no reading" beside the dead 5-hour dial.
--
-- Soft removal, the migration 45 shape: is_active = false on both buckets.
-- Their readings stay (cost history, Bible #42) and nothing is deleted. The
-- two catalog templates go so bucket_template_gaps and a fresh install stop
-- expecting them; seed.sql drops the same two lines. ChatGPT is a one-ring
-- tool on its weekly cap, which is what the payload reports.
--
-- Hosted Supabase stays frozen at 36. Idempotent: an update on an already
-- retired bucket and a delete of an already absent template touch zero rows.
-- =============================================================================

update limit_buckets b
   set is_active = false
  from tools t
 where b.tool_id = t.id
   and t.name in ('ChatGPT', 'Codex', 'Codex CLI')
   and b.label in ('5-hour window', '3-hour window')
   and b.is_active;

delete from catalog_bucket_templates tpl
 using tool_catalog c
 where tpl.catalog_id = c.id
   and c.slug = 'chatgpt'
   and tpl.label in ('5-hour window', '3-hour window');
