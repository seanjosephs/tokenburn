-- =============================================================================
-- Tokenburn — Migration 27: Sean's Claude credit purchases  [closes TT-036]
-- =============================================================================
-- Real money the server has never seen. Read verbatim from `tokentool.ledger`
-- in the menu bar app's WebKit localStorage (the Jul 16 build, which predates
-- the whole cost layer and can only write to its own storage):
--
--   "Anthropic·Max": [
--     { add: "money", paidUSD: "213.20", date: "2026-07-05", rollover: true },
--     { add: "money", paidUSD: "213.20", date: "2026-07-07", rollover: true }
--   ]
--
-- $426.40 of Claude usage credits, bought on top of the Max 20x plan. This is
-- the case TT-036 exists for: one tool holding BOTH a plan rate and a purchased
-- wallet priced differently.
--
-- rate_basis = 'api_rate' — the decisive field. Claude's top-ups bill at
-- standard API rates, NOT the Max plan's effective rate. Blending them corrupts
-- every $/hour figure downstream, which is exactly why migration 22 made this a
-- column rather than a note.
--
-- expires_at = null (never expires), matching the ledger's rollover:true. The
-- panel's "Resets Sep 1" is the SPEND counter resetting, not the purchased
-- balance expiring — a distinction worth stating, because reading it the other
-- way would strand $39.42 of real money on Sep 1 that is not actually going
-- anywhere.
--
-- WHAT IS DELIBERATELY NOT IMPORTED: the ledger's third entry,
--
--   "HeyGen·HeyGen": [ { add: "credits", qty: "600", paidUSD: null, date: null } ]
--
-- It has no date and no cost. credit_grants is a table of DATED batches, each
-- carrying its own expiry — `granted_on` would have to be invented, and the
-- expiry stamped from a grant date that does not exist. It is also not a
-- purchase (paidUSD null): 600/month is simply what the Creator plan grants, so
-- it is plan allowance rather than money spent, and outside what TT-036 asks
-- for. HeyGen's actual balance is carried by readings — 1,719 as of 2026-08-11,
-- entered manually now that the poller is gone — and inventing a grant beside
-- that risks double-counting the same credits. If the grant is ever wanted, it
-- needs a real date from Sean first.
--
-- Grants do NOT drive the dial. The 'usage credits' bucket reads its balance
-- from scraped readings ($39.42 remaining at import time); these rows are the
-- COST history that tells you what that balance cost to acquire. Two different
-- questions, two different sources, neither guessing at the other.
--
-- Idempotent: guarded on (bucket, origin, granted_on, amount), so a re-run
-- inserts nothing.
-- =============================================================================

insert into credit_grants
  (bucket_id, subscription_id, origin, granted_on, amount, unit, cost, rate_basis, expires_at, notes, user_id)
select
  b.id,
  s.id,
  'purchase',
  g.granted_on::date,
  213.20,
  'usd',
  213.20,
  'api_rate',
  null,                                  -- rollover:true in the ledger — never expires
  'Imported from tokentool.ledger (menu bar app localStorage) by migration 27. Billed at standard API rates, not the Max plan rate.',
  b.user_id
from limit_buckets b
join tools tl        on tl.id = b.tool_id
join tool_catalog c  on c.id = tl.catalog_id
-- The Claude subscription that funds this tool, if it is linked. LEFT so a
-- missing link cannot silently drop the grant — the money was spent either way.
left join subscription_tools st on st.tool_id = tl.id
left join subscriptions s       on s.id = st.subscription_id and s.provider = 'Anthropic'
cross join (values ('2026-07-05'), ('2026-07-07')) as g(granted_on)
where c.slug = 'claude-code'
  and b.label = 'usage credits'
  and not exists (
    select 1 from credit_grants x
    where x.bucket_id = b.id
      and x.origin = 'purchase'
      and x.granted_on = g.granted_on::date
      and x.amount = 213.20
  );
