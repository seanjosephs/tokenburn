-- =============================================================================
-- Tokenburn — Migration 23: two data corrections  [TT-042, TT-041 step 4]
-- =============================================================================
-- Migrations 21 and 22 built the economics layer. Both backfills were faithful
-- to the data they found, which means both faithfully carried forward two values
-- that were already wrong. Sean answered the questions on 2026-08-11; this
-- migration writes the answers through the ledger rather than out of band, so
-- the correction is reviewable and a rebuilt database lands in the same state.
--
--   1. Agent Opus rollover  — the plan bills MONTHLY, so credits expire 60 days
--                             from grant: one cycle of rollover, not zero.
--   2. ChatGPT plan text    — the label said Plus while the cost said $100,
--                             which is Pro 5x pricing. The cost was right.
--
-- Both are gated on the exact wrong value. A re-run is a no-op, and any value
-- Sean hand-tunes later is preserved rather than stomped.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Agent Opus — rollover_periods 0 -> 1  [TT-042]
-- -----------------------------------------------------------------------------
-- opus.pro/agent/pricing, read 2026-08-10: annual and monthly cost the same
-- ($29x12 = $348, $129x12 = $1,548). What the annual choice buys is a different
-- EXPIRY, not a discount — yearly credits arrive up front on a 12-month fuse,
-- monthly credits expire 60 days from grant. Sean is on Max, billed monthly.
--
-- 60 days from grant on a monthly cycle is exactly one extra cycle, which is
-- rollover_periods = 1 (migration 22's scale: 0 forfeit, 1 one extra cycle,
-- null never expires / not published).
--
-- Migration 22 backfilled `case when rollover then 1 else 0 end`. The boolean
-- was false, so it produced 0 — a faithful translation of a value that was
-- already wrong before it. The other two credit pools were translated correctly
-- and are NOT touched here: Google Flow forfeits monthly (0), HeyGen rolls one
-- month (1).
--
-- The boolean moves with it. It is still read by the Value tab's balance editor
-- (dashboard/src/app.js — the bucket `rollover` checkbox), so leaving it false
-- beside rollover_periods = 1 would render a visible contradiction. The two must
-- agree for as long as both exist; dropping the boolean belongs with the
-- Settings UI work, once nothing reads it.
update limit_buckets b
   set rollover_periods = 1,
       rollover         = true,
       updated_at       = now()
  from tools t
 where t.id = b.tool_id
   and t.provider = 'Opus'
   and t.name     = 'Agent Opus'
   and b.rollover_periods = 0;   -- gate: skips a re-run and any later hand-tune

-- -----------------------------------------------------------------------------
-- 2. ChatGPT — the plan text was stale, not the price  [TT-041]
-- -----------------------------------------------------------------------------
-- Migration 21's open question was whether "ChatGPT Plus" at $100/mo meant a
-- stale label or a cost that belonged to something else. Answered: it is Pro on
-- the $100/mo tier — catalog id 'pro5', "Pro — $100/mo · 5x Plus"
-- (chatgpt.com/pricing, read 2026-08-10). The $100 was right all along; only the
-- tier name was stale, so `price` is deliberately left alone.
--
-- OpenAI sells no "Max" tier. That string must never be written here.
--
-- Why the new text still begins with "ChatGPT": migration 18 made ChatGPT the
-- one user-facing OpenAI display name, and two live consumers enforce it by
-- prefix rather than by exact match —
--
--   dashboard/src/derive.js  subscriptionPlan() folds /^chatgpt\b/i to "ChatGPT"
--                            for the Value tab's subscription label.
--   dashboard/src/app.js     hasOpenAiChatGpt gates the add-tool picker; lose the
--                            prefix and the picker offers a SECOND ChatGPT.
--
-- So the correction keeps the prefix and replaces the tier: the stale claim is
-- gone, the display name is unchanged, and Ultra sees no difference at all.
update tools
   set plan       = 'ChatGPT Pro (5× Plus)',
       updated_at = now()
 where provider = 'OpenAI'
   and plan     = 'ChatGPT Plus';

-- The subscription label has to move with it. Migration 21 grouped
-- (user_id, provider, plan) and used the plan text verbatim as the label, and
-- its backfill re-joins on that label — leaving them divergent would make a
-- re-run of 21 mint a duplicate subscription rather than recognise this one.
--
-- catalog_plan_id + catalog_as_of are set here because this is the first row we
-- can key to the catalog honestly: 21 left every id null on purpose, since free
-- text ('Max', 'ChatGPT Plus') cannot be mapped to catalog ids in SQL. Sean named
-- this one, so it is an answer, not an inference. The rest stay null for the
-- Settings picker to fill.
--
-- is_override flips to false: it means "Sean's contract, not the public price",
-- and $100 IS the public price for pro5 as of the 2026-08-10 snapshot. Nothing
-- reads this column yet — the Settings UI will be its first consumer, and it
-- should find the truthful value already there.
update subscriptions
   set label           = 'ChatGPT Pro (5× Plus)',
       catalog_plan_id = 'pro5',
       catalog_as_of   = date '2026-08-10',
       is_override     = false,
       notes           = 'Plan corrected by migration 23: stored text said Plus, actual plan is Pro 5x at $100/mo (catalog pro5, chatgpt.com/pricing 2026-08-10). Price was already correct. Billing anchor still not set.',
       updated_at      = now()
 where provider = 'OpenAI'
   and label    = 'ChatGPT Plus';

-- Deliberately NOT done here: billing_anchor stays null on every subscription.
-- No anchor is known, and inventing one to fill a column is the fabrication this
-- project forbids. Capturing it is the whole point of the Settings UI, and it is
-- what unblocks step 5's renewal reviews.
