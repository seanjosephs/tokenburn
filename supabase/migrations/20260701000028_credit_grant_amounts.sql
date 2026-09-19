-- =============================================================================
-- Tokenburn — Migration 28: the top-ups bought MORE than they cost  [TT-036]
-- =============================================================================
-- Migration 27 recorded both Claude purchases as amount 213.20 / cost 213.20 —
-- a dollar bought a dollar. Sean's receipt says otherwise:
--
--   Usage credits                    $250.00
--   Discount        Save 20%        ($50.00)
--   Estimated tax                     $13.20
--   -------------------------------------------
--   Total due                        $213.20
--
-- $213.20 paid, $250.00 of credit received. Twice. So the real position is
-- $500.00 of usage credits acquired for $426.40 — not $426.40 for $426.40.
--
-- Why this is worth its own migration rather than a shrug: `amount` and `cost`
-- answer two different questions, and 27 collapsed them. `amount` is what you
-- can SPEND (250.00, the units that draw down as you burn). `cost` is what left
-- your bank (213.20, discount applied, tax included). Their ratio is the
-- effective rate — $0.8528 of cash per $1.00 of API usage — which is the whole
-- point of rate_basis existing. With them equal, Tokenburn was overstating the
-- cost of every credit-funded hour by about 17%, in the direction that makes a
-- subscription look worse than it is.
--
-- Tax stays INSIDE cost. $13.20 genuinely left the account, and true cost is
-- about money spent, not about the pre-tax line on an invoice.
--
-- The remaining balance is unaffected — it comes from scraped readings ($39.42
-- at the time of writing), never from arithmetic over grants. That separation is
-- what let this error sit in the cost history without corrupting the dial.
--
-- A TRAP THIS MIGRATION ALSO HAS TO CLOSE. Migration 27's insert is guarded on
-- `not exists (... and x.amount = 213.20)`. Once the correction below changes
-- that amount to 250.00, 27 can no longer recognise its own rows — so re-running
-- 27 after 28 inserts a duplicate pair, and again on every further run. Caught
-- by applying 25-28 three times against a production-shaped fixture: six grant
-- rows and $1,279.20 of imaginary spend.
--
-- The live database is not affected (27 ran once, the ledger will not re-run
-- it), and a clean replay in version order is also correct: 27 inserts, 28
-- fixes. Only an out-of-order or manual re-run duplicates. Rather than edit an
-- already-applied migration — the checksum hazard this repo has avoided
-- elsewhere — step 1 makes the pair self-healing: whatever the replay order,
-- the end state is exactly one grant per purchase date.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Collapse any duplicate purchase grants to one per bucket per date
-- -----------------------------------------------------------------------------
-- Keeps the earliest-created row (the original import) and drops later copies.
-- Scoped to the two known purchase dates and the api_rate purchases, so a
-- genuine second top-up on some other date is never touched.
delete from credit_grants dup
 using credit_grants keep
 where dup.bucket_id  = keep.bucket_id
   and dup.granted_on = keep.granted_on
   and dup.origin     = 'purchase'
   and keep.origin    = 'purchase'
   and dup.rate_basis = 'api_rate'
   and dup.granted_on in (date '2026-07-05', date '2026-07-07')
   and dup.cost = 213.20
   and keep.cost = 213.20
   and (keep.created_at, keep.id) < (dup.created_at, dup.id);

-- -----------------------------------------------------------------------------
-- 2. The correction itself
-- -----------------------------------------------------------------------------
-- Guarded on cost + date rather than on amount, so it converges whether the row
-- still says 213.20 or has already been fixed.
update credit_grants
   set amount = 250.00,
       notes  = 'Imported from tokentool.ledger by migration 27; amount corrected by migration 28. Receipt: $250.00 credits, 20% discount (-$50.00), $13.20 tax, $213.20 total due. Billed at standard API rates, not the Max plan rate.'
 where origin = 'purchase'
   and rate_basis = 'api_rate'
   and cost = 213.20
   and amount is distinct from 250.00
   and granted_on in (date '2026-07-05', date '2026-07-07');
