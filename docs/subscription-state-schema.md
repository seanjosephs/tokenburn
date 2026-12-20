# Canonical subscription-state schema: design

> Historical design proposal from August 2026, written before migration 21. The shipped schema is documented in [db/README.md](../db/README.md) and lives in `db/migrations/*.sql`.

**Status: proposal, not applied.** No migration has been written and nothing has been
applied to a store. This is the design the two billing matrices were gathered to justify,
and it is the thing Settings was blocked on.

Inputs: [provider-billing-matrix.md](provider-billing-matrix.md) (the six tracked services),
[provider-billing-matrix-expanded.md](provider-billing-matrix-expanded.md) (the eleven
catalog remainder), and the live schema in `db/migrations/`.

---

## 1. The finding that shapes everything: most of this already exists

The Tier 1 foundation already got the hard part right. Before proposing anything, what is
already true and must not be redesigned:

| Already built | Where | Why it survives the research |
|---|---|---|
| A tool has **many** buckets | `limit_buckets` | Matches Claude's 5h + 2 weekly meters, Codex's 5h + weekly |
| Buckets are **declared by catalog**, then instantiated | `catalog_bucket_templates` → `instantiate_tool()` | This is the agility mechanism, already proven across migrations 14 / 20 |
| Feed method is **first-class metadata** | `ingestion_sources.method` / `.feasibility` | A field can move from manual to scraped with no UI change |
| Allowance can be **USD-denominated** | `usage_unit` includes `usd` | Cursor and Copilot need exactly this: it is already there |
| **maximize vs conserve** | `bucket_intent` | This *is* the use-it-or-lose-it distinction, encoded a year before the research confirmed it |
| Reset can be rolling / fixed / none | `reset_kind` + `anchor_at` | Window **phase** is already derivable without any usage data: see §4 |
| Readings carry **provenance** | `readings.confidence` (measured / reconstructed / scraped / manual) | The honesty layer for live data already exists |

**Constraint #7 from the first matrix (phase and quantity are separable) is already
satisfied structurally.** `reset_kind='rolling'` + `reset_interval` + the latest reading's
`resets_at` give an exact clock position with no usage figure at all. The gap is in the
render layer, not the schema.

**Constraint #13 (cost-only tools) is also already satisfied.** A tool with a subscription
and *zero* buckets is a valid row today. Cloudflare needs no new enum, just no buckets.

### What does not exist

The entire economics layer. Today it is **one column**:

```sql
tool_settings.monthly_cost  numeric(12,2)  -- what you pay for this tool / month
```

One scalar, per tool, per month. It cannot express cadence, a billing date, a plan identity,
a dated purchase, a cost shared across tools, cancellation, or a contract that differs from
the public price. Every locked Settings rule needs something that column cannot hold. That
is the honest reason Settings could not be built.

Price and plan data currently live in `dashboard/src/catalog.js`: a frontend ESM module
with a single global `CATALOG_AS_OF` stamp, never in the database.

---

## 2. Design stance

Four rules for the proposal:

1. **Extend, don't redesign.** `limit_buckets` / `ingestion_sources` / `readings` stay as-is.
2. **The charge is the entity, not the tool.** One Google AI Ultra payment funds Gemini
   *and* Flow *and* storage *and* YouTube. Cost belongs to the subscription; resources belong
   to buckets; the two are joined, never conflated.
3. **Expiry is a property of a batch of units, not a provider or a plan.** Runway proves it
   inside one vendor.
4. **Settings renders what the tool declares, and nothing else.** Per Sean, 2026-08-10: the
   page does not have to be one size fits all: it has to be accurate for the tool it is
   capturing, and Tokenburn keeps agility over what gets captured. §5 is the mechanism.

---

## 3. Proposed tables

### 3.1 `subscriptions`: the charge

```sql
create type billing_cadence     as enum ('monthly', 'annual', 'none');
create type subscription_status as enum ('active', 'canceled', 'lapsed');

create table subscriptions (
  id                uuid primary key default gen_random_uuid(),
  label             text not null,             -- 'Google AI Ultra', 'Claude Max 20x'
  provider          text not null,             -- 'Google', 'Anthropic'
  catalog_plan_id   text,                      -- 'ultra20' — the snapshot row this came from
  catalog_as_of     date,                      -- WHICH snapshot; per-subscription, not global
  cadence           billing_cadence not null,
  price             numeric(12,2),             -- what is ACTUALLY charged per period
  currency          text not null default 'USD',
  seats             integer not null default 1,
  seat_price        numeric(12,2),             -- HeyGen Business's +$20/seat/mo rider
  billing_anchor    date,                      -- renewal day; null when cadence = 'none'
  status            subscription_status not null default 'active',
  canceled_at       timestamptz,
  paid_through      date,                      -- access end after cancellation
  is_override       boolean not null default false,  -- true = Sean's contract, not the public price
  notes             text,
  user_id           uuid references auth.users(id) default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint subscription_cadence_shape check (
    (cadence = 'none' and billing_anchor is null) or
    (cadence <> 'none' and billing_anchor is not null)
  )
);
```

`price` + `is_override` together implement the locked rule directly: the public catalog is a
dated snapshot, and the user overrides it with their actual contract. `catalog_plan_id` +
`catalog_as_of` preserve *what the snapshot claimed* even after an override, so a later
catalog refresh can tell the difference between "stale" and "deliberately different."

`status` is **user-asserted**. Tokenburn never sets `canceled` on its own and never claims
to have canceled anything: it records what Sean tells it.

### 3.2 `subscription_tools`: shared cost counted once

```sql
create table subscription_tools (
  subscription_id uuid not null references subscriptions(id) on delete cascade,
  tool_id         uuid not null references tools(id) on delete cascade,
  is_primary      boolean not null default false,  -- which tool the cost displays against
  primary key (subscription_id, tool_id)
);
```

Cost lives on `subscriptions` and is **never** copied onto the tool rows. Any total is a sum
over `subscriptions`, so the shared-cost rule holds by construction: you cannot
double-count, because there is only one number.

`is_primary` is a display hint only: Google AI Ultra shows its cost against Gemini, while
Flow stays a separate dial with its own distinct credit resource and no cost of its own.
That is the locked pair of rules (shared costs count once, Flow stays separate) satisfied
without contradiction, because **cost attribution and resource attribution are different
joins.**

### 3.3 `credit_grants`: dated batches, per-batch expiry

The mechanism for constraints #2, #8 and #11.

```sql
create type grant_origin as enum ('plan_grant', 'purchase', 'promo');
create type rate_basis   as enum ('plan_rate', 'api_rate', 'pack_price');

create table credit_grants (
  id              uuid primary key default gen_random_uuid(),
  bucket_id       uuid not null references limit_buckets(id) on delete cascade,
  subscription_id uuid references subscriptions(id) on delete set null,
  origin          grant_origin not null,
  granted_on      date not null,               -- the dated entry
  amount          numeric(16,4) not null,      -- units added
  unit            usage_unit not null,
  cost            numeric(12,2),               -- null for plan_grant (already in the sub price)
  rate_basis      rate_basis,                  -- Claude top-ups are api_rate, NOT plan_rate
  expires_at      timestamptz,                 -- null = never expires
  notes           text,
  user_id         uuid references auth.users(id) default auth.uid(),
  created_at      timestamptz not null default now()
);
create index credit_grants_bucket_idx  on credit_grants (bucket_id, granted_on desc);
create index credit_grants_expiry_idx  on credit_grants (expires_at) where expires_at is not null;
```

`expires_at` is **computed once at grant time and then immutable.** That single decision
buys three observed behaviours for free:

- *Agent Opus:* `"any remaining credits will expire at their original expiration date, even
  if that is after your billing cycle ends"`: cancellation simply does not touch the row.
- *Midjourney:* purchased Fast time expires 60 days out while subscription time dies at
  month end: two grants, two dates, same bucket.
- *Runway:* Free's one-time 125 credits never expire, Standard's monthly grant expires at
  cycle end, Max's rolls one month, purchased never expires: four rules, one table, no
  provider-level flag.

`rate_basis` exists solely because Claude's top-up is billed at **API rates, not plan
rates**. Effective-cost-per-active-hour must never blend `plan_rate` and `api_rate` spend,
and this is the field that makes that enforceable rather than remembered.

### 3.4 `renewal_reviews`: the decision queue

```sql
create type review_kind     as enum ('t_minus_7', 't_minus_1', 'plan_migration');
create type review_status   as enum ('pending', 'acknowledged', 'dismissed');
create type renewal_decision as enum ('keep', 'downgrade', 'cancel', 'undecided');

create table renewal_reviews (
  id              uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references subscriptions(id) on delete cascade,
  kind            review_kind not null,
  due_at          timestamptz not null,
  status          review_status not null default 'pending',
  decision        renewal_decision,
  decided_at      timestamptz,
  notes           text,
  user_id         uuid references auth.users(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  unique (subscription_id, kind, due_at)
);
```

Generated from `billing_anchor` at 7 days and 1 day out, per the locked rule. `decision`
records what Sean decided; it never triggers an action. A `cancel` decision sets nothing on
the provider and does not by itself change `subscriptions.status`: Sean does that when he
has actually canceled.

**`plan_migration` is the third kind**, added after the Runway finding. When a provider
retires a plan and force-migrates its holders, that is a decision point that fires on the
*provider's* calendar rather than the billing anchor, and the allowance **shape** changes
rather than the price. Runway Unlimited → Max on 2026-09-01 swaps uncapped slow generations
for 9,500 hard credits with one month of rollover: better or worse depending entirely on
how the plan was actually being used, which is exactly the judgement Tokenburn holds the
data to inform. `due_at` comes from the catalog's `migrates_on`, not from `billing_anchor`.

### 3.5 `overage_charges`: arrears spend, which is *not* a grant

Added after Sean's 2026-08-10 input. Top-ups settle in one of two ways, and only one of
them creates something to burn:

| Settlement | Mechanic | Creates a balance? | Providers |
|---|---|---|---|
| **Prepaid** | Buy units up front, draw them down | **Yes** → `credit_grants` | Claude, Runway, HeyGen Business, Agent Opus, Midjourney |
| **Arrears** | Keep working past the limit, pay for exactly what you used at cycle close | **No** → this table | Cursor, GitHub Copilot, Supabase |

```sql
create table overage_charges (
  id              uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references subscriptions(id) on delete cascade,
  bucket_id       uuid references limit_buckets(id) on delete set null,
  period_start    date not null,
  period_end      date not null,
  amount_usd      numeric(12,2) not null,
  is_estimate     boolean not null default false,  -- accruing mid-cycle vs settled at close
  notes           text,
  user_id         uuid references auth.users(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  unique (subscription_id, period_start, period_end)
);
```

Modelling arrears overage as a `credit_grants` row would **invent a balance that does not
exist**. There is no pool, no expiry, nothing to strand: only money already committed. It
belongs to cost, and therefore to the Value tab, never to a dial.

The behavioural consequence is worth stating because it inverts the product's usual advice:
for Cursor and Copilot, *"you have run out"* is not an alarm. Work continues seamlessly and
the meter simply starts charging. The honest signal there is **rate of spend**, not
**remaining**: which is `bucket_intent = 'conserve'` doing exactly the job it was built for.

### 3.6 Changes to existing objects

```sql
-- Midjourney meters Fast GPU time; OpusClip meters processing minutes.
alter type usage_unit add value 'minutes';

-- Replace the boolean with the rule that GENERATES each grant's expires_at.
-- 0 = forfeit at cycle end · 1 = survives one extra cycle · null = never expires
alter table limit_buckets add column rollover_periods integer;
```

`limit_buckets.rollover boolean` cannot express Runway (varies by tier), HeyGen annual
(accumulates to the anchor), or Agent Opus yearly (12-month fuse from a single grant).
`rollover_periods` is not the expiry itself: it is the **rule used to stamp `expires_at`
on each grant**, after which the grant is the source of truth.

---

## 4. Window phase: a render change, not a schema change

Constraint #7 needs no new columns. Phase is derivable today:

| Signal | Source | Reliability |
|---|---|---|
| **Phase**: position between resets | `reset_kind`, `reset_interval`, `anchor_at`, `readings.resets_at` | Clock-derived: exact, never stale |
| **Quantity**: allowance consumed | `readings.used_amount` / `used_percent` | Feed-dependent: goes stale, sometimes absent entirely |

The change is that a dial must render **phase at full confidence while quantity is stale or
missing**, instead of degrading to "no data". Late in a window with allowance unspent, the
unspent portion is about to vanish and a fresh window is minutes away: that is a burn
signal, and it holds without any usage number.

Applies today to Claude (5-hour session) and ChatGPT (5-hour rolling), both official. It does
**not** apply to Gemini: Google publishes no window, so there is no boundary to locate.
Gemini ships as a relative dial. Building phase as a first-class render state is what lets
Gemini adopt it the day Google exposes a window, with no schema change.

---

## 5. Settings capture: declared, not hardcoded

Sean's constraint, made mechanical. **No universal form.** Settings composes each tool's
form from what that tool actually declares, so a field never appears greyed out or "N/A".

Every capture field carries a **source**, and the source is what gives Tokenburn its agility:

| Source | Meaning | Who fills it |
|---|---|---|
| `catalog` | Known from public terms | Prefilled, editable (the override rule) |
| `user` | Only the account holder knows it | Asked |
| `feed` | An `ingestion_source` supplies it | Never asked |
| `derived` | Computed from other fields | Never asked, never stored |

A field moves from `user` to `feed` the day a scraper lands: **one `ingestion_sources` row,
zero UI changes.** That is the same mechanism migrations 14 and 20 already used to add
buckets without touching the dashboard, now applied to Settings.

### Field visibility rules

| Field | Appears when |
|---|---|
| Plan picker | the catalog has plans for this provider |
| Cadence toggle | the selected plan declares **both** `price` and `priceYr` |
| Price override | always: prefilled from catalog, editable |
| Billing anchor | `cadence <> 'none'` |
| Seats + seat price | the plan declares a per-seat rider |
| Manual balance entry | a bucket's `ingestion_sources.method = 'manual'` |
| Purchase entry | the catalog declares a top-up path for this provider |
| Top-up rate basis | the provider's top-up uses a different rate card (Claude only) |
| Window anchor | a bucket has `reset_kind = 'fixed'` |
| *nothing but cost* | the tool has zero buckets (Cloudflare) |

**The cadence rule alone fixes a live bug:** OpenAI individual plans and Claude Max have no
annual option. A global monthly/annual toggle currently offers a plan that cannot be bought.

### The five forms this actually produces

Not seventeen bespoke screens: five, from the archetypes:

1. **Window tool** (Claude, ChatGPT); plan, price, cadence, billing anchor. No balance
   field: quantity is fed or absent, never typed.
2. **Credit pool** (Flow, Agent Opus, HeyGen, Runway, Midjourney); plan, price, cadence,
   anchor, **plus** a dated purchase ledger and a manual balance field where no feed exists.
3. **Dollar-denominated** (Cursor, Copilot); plan and price only. The allowance is a catalog
   fact, so asking for it would be asking the user to retype something already known.
4. **Opaque** (Gemini, Perplexity, Mistral, Grok); plan, price, cadence, anchor, and an
   explicit *"no denominator published"* state. Never a fabricated gauge.
5. **Cost-only** (Cloudflare, mostly Supabase); price and cadence. No gauge, no burn rate.

---

## 6. Provider mapping

All seventeen, against the proposal. `sub` = subscriptions row; `grants` = credit_grants.

| Provider | Form | Buckets | Grants | Notable |
|---|---|---|---|---|
| Claude | 1 | 5h + weekly + Opus-weekly + usd credits | purchases, `rate_basis='api_rate'` | Top-up on a different rate card |
| ChatGPT | 1 | 5h rolling (+ weekly) | purchases, price unknown | Top-up confirmed in-account only |
| Gemini | 4 | none (relative only) | — | Shares one `sub` with Flow |
| Google Flow | 2 | monthly credits, `rollover_periods=0` | plan_grant monthly | Hard cliff; free tier is a *daily* use-triggered clock |
| Agent Opus | 2 | credits | monthly → 60d expiry · yearly → 12mo up front | Grants outlive cancellation |
| HeyGen | 2 | credits, `rollover_periods=1` | Business-only purchases @ $0.05/cr | Annual accumulates to anchor |
| Cursor | 3 | usd allowance, `rollover_periods=0` | **none**: arrears overage | Value = price ÷ allowance, exact |
| GitHub Copilot | 3 | usd allowance ($0.01/credit), `rollover_periods=0` | **none**: arrears overage | Pro $10 → $15 = 1.50× |
| Runway | 2 | credits, `rollover_periods` **per tier** | purchased @ $0.01/cr, never expire | Unlimited is legacy → auto-migrates to Max 2026-09-01 |
| Midjourney | 2 | fast time, `unit='minutes'`, `rollover_periods=0` | purchased @ $4/hr, **60d from purchase** | Two clocks in one bucket; Basic has no Relax |
| Perplexity | 4 | none | — | No published denominator |
| Mistral | 4 | none | — | No published denominator |
| xAI / Grok | 4 | weekly shared pool | — | ⚠ catalog points at X Premium, wrong product |
| DeepSeek | 2 | prepaid balance (`reset_kind='none'`) | top-ups, never expire | Consumer chat is free; API is a separate product |
| fal.ai | 2 | prepaid balance | top-ups | Pure pay-as-you-go |
| Supabase | 5 **+ 2** | $10/mo compute credit, `rollover_periods=0` | plan_grant | Confirmed non-rolling: earns a dial |
| Cloudflare | 5 | **none** | — | Cost tracking only, by decision |

---

## 7. What this does not solve

Stated plainly rather than left to be discovered:

1. **The catalog plan row needs four more fields.** `dashboard/src/catalog.js` carries one
   global `CATALOG_AS_OF`, but the research found ~6 of 17 entries drifted within a month
   while others stayed correct: a single stamp cannot say which. Keep the catalog local
   (the existing decision: deploy-controlled, staleness visible) and add per plan:

   | Field | Values | Purpose |
   |---|---|---|
   | `verified_on` | date | staleness is a property of the row, not the file |
   | `provenance` | `official` · `account` · `unverified` | how the value was established |
   | `availability` | `open` · `legacy` · `retired` | `legacy` = holdable but not purchasable |
   | `migrates_to` / `migrates_on` | plan id · date | where forced migrations land, and when |

   `availability` came out of Runway: Unlimited is closed to new subscribers but actively
   held until 2026-09-01. Without it the catalog must either erase a plan Sean may be on or
   offer one he cannot buy. It also reframes a research habit worth keeping: **a plan
   missing from a pricing page is evidence about availability, never about existence.**

   All four are a change to an existing module, not a new table, and ship without any
   migration.
2. ~~**Cursor and Copilot rollover is undocumented**~~: **RESOLVED** (Sean, 2026-08-10):
   neither rolls over. Both are `rollover_periods = 0`, and their overage is arrears, so
   both get an `overage_charges` path and **no** `credit_grants` rows at all.
3. **Consumption is still not modelled here**, but the rule is now known rather than
   presumed. Runway is explicit: subscription credits burn **first**, and the non-expiring
   purchased wallet is only tapped once the monthly allocation hits zero. DeepSeek matches
   the shape from the other direction: granted balance before topped-up. Both amount to
   *spend the perishable pool first*, which is also what a burn-rate instrument should
   assume by default. Ordering by `expires_at` ascending with nulls last implements it, and
   it stays out of scope for Settings, which only captures.
4. ~~**Two source conflicts remain open**~~: **both RESOLVED** 2026-08-10 (§10 of the
   expanded matrix). Midjourney purchased hours run **60 days from the purchase date**, not
   to cycle end; Runway Unlimited is real but legacy, migrating to Max on 2026-09-01. Both
   fed changes above rather than merely closing: per-grant `expires_at` now has its proving
   case, and `plan_migration` exists because of the second.
5. **Nothing has been applied.** No migration file, no `db push`. The tables above are a
   proposal for review.

---

## 8. Suggested build order

1. Add per-plan `verified_on` / `provenance` to `catalog.js` and correct the confirmed
   catalog bugs: xAI pointing at the wrong product first, then Copilot, then Cloudflare's
   monthly-vs-annual rates. **No schema needed; ships independently.**
2. Migration: `subscriptions` + `subscription_tools`. Backfill from
   `tool_settings.monthly_cost` as `cadence='monthly'`, `is_override=true`: Sean's existing
   numbers are contract truth, not catalog snapshots.
3. Migration: `credit_grants`, `overage_charges`, `usage_unit += 'minutes'`,
   `limit_buckets.rollover_periods`. Backfill the existing `rollover` boolean into
   `rollover_periods` (false → 0, true → 1).
4. Settings UI driven by §5's visibility rules: the five forms, not seventeen.
5. `renewal_reviews` + the 7-day/1-day generator, last. It depends on `billing_anchor`
   existing and on nothing else.

Steps 1 and 2 are independently useful. Step 1 fixes shipped inaccuracies today.
