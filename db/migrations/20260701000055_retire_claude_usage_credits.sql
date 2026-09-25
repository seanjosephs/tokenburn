-- =============================================================================
-- Tokenburn Migration 55: retire Claude Code's usage-credits wallet  [TT-088]
-- =============================================================================
-- Owner ruling (Sean 2026-09-19): retire it. claude.ai's usage panel no longer
-- shows a balance: the "Usage credits" card now carries only month-to-date
-- spend ("$24.71 this month · No spend limit") and an auto-reload switch. The
-- extension has written nothing to this bucket since 2026-09-16, and nothing
-- honest since 2026-09-11 (TT-085).
--
-- What retiring it costs, stated so it is not rediscovered: this bucket was
-- Claude's usd OVERFLOW wallet (migration 50, TT-078). Its drawn spend entered
-- Claude's True Cost in place of the credit packs that funded it. A retired
-- bucket leaves the dashboard (mergeBucketRows), so Claude's True Cost no
-- longer includes any overflow spend, and the two July packs fall back to
-- counting on their purchase days, which are outside every 30-day window now.
-- Sean chose this knowing it.
--
-- Soft removal, the migration 45/53 shape: is_active = false. Its readings and
-- credit grants stay (cost history, Bible #42) and nothing is deleted. The
-- catalog template goes so bucket_template_gaps and a fresh install stop
-- expecting it; seed.sql drops the same line. ChatGPT's manual usage-credits
-- wallet (migration 50) is untouched.
--
-- Hosted Supabase stays frozen at 36. Idempotent: an update on an already
-- retired bucket and a delete of an already absent template touch zero rows.
-- =============================================================================

update limit_buckets b
   set is_active = false
  from tools t
 where b.tool_id = t.id
   and t.name = 'Claude Code'
   and b.label = 'usage credits'
   and b.is_active;

delete from catalog_bucket_templates tpl
 using tool_catalog c
 where tpl.catalog_id = c.id
   and c.slug = 'claude-code'
   and tpl.label = 'usage credits';
