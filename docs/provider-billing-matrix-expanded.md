# Provider billing matrix: expanded catalog

> Historical research snapshot from 2026-08-10. For current catalog prices, verification dates, and capture paths, see [dashboard/src/catalog.js](../dashboard/src/catalog.js), [docs/PROVENANCE.md](PROVENANCE.md), and [docs/CAPTURE-PATHS.md](CAPTURE-PATHS.md).

**As of: 2026-08-10.** Companion to [provider-billing-matrix.md](provider-billing-matrix.md),
which covers the six services Sean actually uses. This one covers the other eleven providers
carried in `dashboard/src/catalog.js`: the ones offered in the Settings dropdown but not
currently feeding a dial.

Same rule as the first matrix: nothing invented. But the provenance is weaker here and the
difference matters, so it is marked per provider:

- **Read**: fetched off the provider's own page today.
- **Indexed**: sourced from the provider's own domain via search index, not read off the
  live page. Several vendors (Midjourney, Perplexity, x.ai/Grok) block automated access
  entirely, both server-side fetch and browser navigation. Treat as good but not
  page-verified.
- **Supplied**: provided by Sean on 2026-08-10. Filled every remaining gap in this
  document. Where it agrees with a *Read* cell it is treated as confirmation; where it
  disagrees, **both readings are shown and neither is silently dropped**: see §10.
- **UNVERIFIED**: not established today at all.

The eleven are grouped by **allowance archetype**, not alphabetically, because the point of
the exercise is to find out how many distinct shapes the schema has to hold. The answer is
five, and two of them do not appear anywhere in the first matrix.

---

## 1. Archetype summary

| Archetype | Providers | Does Tokenburn's use-it-or-lose-it thesis apply? |
|---|---|---|
| **A. Dollar-denominated allowance** | Cursor, GitHub Copilot | Yes: and it is the cleanest case in the whole catalog |
| **B. Credit / time pool with expiry** | Runway, Midjourney | Yes: same shape as Flow / Agent Opus / HeyGen |
| **C. Opaque subscription usage** | Perplexity, Mistral, Grok | Partially: no published denominator |
| **D. Pure prepaid, no subscription** | DeepSeek, fal.ai | No: balance does not expire; nothing to lose |
| **E. Flat fee + metered overage** | Supabase, Cloudflare | Mostly no: see §6 |

Archetypes **A** and **E** are new. Neither exists among the six tracked services, and
neither fits the current dial model.

---

## 2. Archetype A: dollar-denominated allowance

**The novel one.** Here the included allowance is *literally denominated in dollars of model
usage*, not in credits or messages. Overage continues at the same rates and is billed in
arrears. This makes it the only archetype where "am I getting my money's worth" is directly
computable with no conversion at all.

### Cursor: *Read* ([cursor.com/pricing](https://cursor.com/pricing), [pricing docs](https://cursor.com/docs/account/pricing))

| Plan | Monthly | Included third-party model usage | Multiple of price |
|---|---|---|---|
| Hobby | $0 | "Limited Agent requests" | — |
| Pro | $20/mo | $20 | 1.00× |
| Pro+ | $60/mo *(Indexed)* | $70 *(Indexed)* | 1.17× |
| Ultra | $200/mo *(Indexed)* | $400 *(Indexed)* | 2.00× |
| Teams Standard | $40/user/mo | Inherits individual limits | — |
| Teams Premium | UNVERIFIED | "5x Standard limits on Agent" | — |

Verbatim: *"Every plan includes a set amount of model usage. On-demand usage allows you to
continue using models after your included amount is consumed, billed in arrears."* And:
*"Pro, Pro Plus, and Ultra include at least $20 of third-party model usage each month (more
on higher tiers)."*

- **Reset:** monthly, with the billing cycle.
- **Rollover: none.** *(Supplied)* Unused included allowance is forfeited at cycle end.
- **Overage:** *"Continue at the same API rates with pay-as-you-go billing"*, billed monthly.
  Settled **in arrears**: you are never charged more than you actually consumed, and the
  full monthly allowance returns at reset. See §8.15: this is a fundamentally different
  top-up shape from a prepaid pack and does not create a balance.
- **Hidden markup:** Teams and Enterprise pay a *"Cursor Token Rate of $0.25 per million
  tokens"* on third-party model requests, on top of the model's own API price.
- **Caveat worth carrying:** Cursor's own models are quoted only as *"Generous included
  usage"*: no number. So a Cursor plan is half-measurable: the third-party pool is exact,
  the first-party pool is opaque.

### GitHub Copilot: *Read* ([github.com/features/copilot/plans](https://github.com/features/copilot/plans))

| Plan | Monthly | Included credits | Multiple of price |
|---|---|---|---|
| Free | $0 | "Limited chat and agent usage" | — |
| Pro | $10/mo | $15 | 1.50× |
| Pro+ | $39/mo | $70 | 1.79× |
| Max | $100/mo | $200 | 2.00× |

Verbatim: *"Your included allowance resets every month"* and *"Set a dollar budget for
additional usage and Copilot continues without interruption. Credits draw down at $0.01
each."*

- **Credit unit is fixed:** $0.01. So "credits" here are just cents with extra steps: a
  $15 allowance is 1,500 credits.
- **Rollover: none.** *(Supplied)* Same shape as Cursor: forfeited at cycle end, on-demand
  usage settles in arrears, full allowance returns at reset.
- **Annual:** not shown on the plans page → **UNVERIFIED** (the catalog claims $100/yr for
  Pro; see §7).

> **Why archetype A matters to the Value tab.** For these two, effective value is a pure
> ratio, no estimation: Copilot Max returns $200 of usage for $100, Cursor Ultra returns
> $400 for $200: both exactly 2.00×. Cursor Pro returns 1.00×, meaning it is priced at par
> and its entire value proposition is the editor, not the tokens. That is a genuinely
> different verdict from "you used 40% of your credits", and the Value tab can state it
> with certainty rather than inference.

---

## 3. Archetype B: credit / time pool with expiry

Same shape as Google Flow, Agent Opus and HeyGen. Both providers here confirm the pattern
already established: **subscription allowance dies, purchased allowance lives longer.**

### Runway: *Read* ([runway.com/pricing](https://runway.com/pricing))

| Plan | Monthly | Annual (per mo) | Billed yearly | Credits/mo | Note |
|---|---|---|---|---|---|
| Free | $0 | — | — | 125, one-time | text-to-image and audio only |
| Standard | $15/mo | $12/mo | $144 | 625 | full model library, 100 GB |
| Pro | $35/mo | $28/mo | $336 | 2,250 | custom lip-sync/TTS, 500 GB |
| Max | $95/mo | $76/mo | $912 | 9,500 | the only tier with rollover |
| Unlimited | $95/mo | $76/mo | $912 | 2,250 + Explore Mode | **legacy: retiring, see below** |
| Enterprise | Custom | Custom | — | Custom | — |

**Unlimited is being retired.** As of 2026-06-01 it is closed to new subscribers; Max is the
current high-volume tier. Existing Unlimited subscribers are on legacy status and will be
**automatically migrated to Max on 2026-09-01**. The swap trades Explore Mode's unlimited
slow generations for a higher fixed allowance (9,500 credits) plus one month of rollover.

> This resolves the earlier discrepancy: the live page and the supplied data were *both*
> right, three weeks apart in the lifecycle. It also exposes a gap: see §8.16. The catalog
> has no way to say "this plan still exists for you but not for new subscribers, and it
> changes shape on a known date." That migration is **22 days out** as of this writing.

**Burn rate:** 2 credits/sec for draft models up to 25 credits/sec for flagship video
(Gen-4.5) *(Supplied)*.

**Consumption order** *(Supplied)*: subscription credits burn **first**; the non-expiring
purchased wallet is only tapped once the monthly allocation hits zero. This is a real
drawdown rule, not an implementation detail: it means the expiring pool is always spent
before the permanent one, which is the behaviour a burn-rate instrument should assume by
default.

**Expiry: three different rules inside one vendor:**
- Free: *"a one-time deposit of 125 credits that doesn't expire."*
- Standard / Pro: *"monthly credits don't roll over: they reset within 24 hours of your billing date each cycle."*
- Max: *"up to one month of unused credits rolls over to the following month."*
- Purchased: *"Any additional credits you purchase never expire."* Minimum purchase 1,000
  credits at **$0.01/credit: $10 per 1,000** *(Supplied)*. This resolves an earlier
  caution: the $0.01 rate found on the API developer portal turns out to match the web-app
  rate, so the two are the same price after all.

> Runway is the sharpest single argument against a per-provider rollover flag: **rollover
> varies by tier within the same vendor.** Standard forfeits, Max rolls one month, Free
> never expires, purchased never expires. The expiry rule has to hang off the plan and the
> credit *batch*, not off the provider.

### Midjourney: *Indexed + Supplied*

Allowance is denominated in **Fast GPU time**, not credits: hours of compute, not units of
output. No free tier and no free trial.

| Plan | Monthly | Annual (per mo) | Billed yearly | Fast GPU time/mo | Relax | Stealth |
|---|---|---|---|---|---|---|
| Basic | $10/mo | $8/mo | $96 | 3.3 hr (~200 min) | no | no |
| Standard | $30/mo | $24/mo | $288 | 15 hr | unlimited | no |
| Pro | $60/mo | $48/mo | $576 | 30 hr | unlimited | yes |
| Mega | $120/mo | $96/mo | $1,152 | 60 hr | unlimited | yes |

Prices and Fast-hour allocations *(Supplied)*. They agree exactly with the catalog's
existing figures **and** with the officially-confirmed *"20% discount … by committing to an
annual plan"*, so all three sources now corroborate. Treat as confirmed.

**Relax Mode changes what running out means.** On Standard/Pro/Mega, exhausting Fast time
degrades to unlimited slow generation: the work continues, just slower. On **Basic there is
no Relax Mode at all**, so hitting zero is a hard stop until hours are bought. Basic is
therefore the only tier in the entire catalog where an exhausted allowance blocks work
outright, which makes it the one that most warrants a critical alert.

**Expiry: two clocks, and the difference is actionable:**
- Subscription Fast time: *"whether you're on a monthly or yearly plan, unused Fast time
  vanishes at the end of each month."* The annual plan does **not** buy a longer fuse.
- Purchased Fast time: **$4/hr, expiring 60 days from the date of purchase**: not at cycle
  end. Confirmed 2026-08-10.
- Video: HD generation starts at Standard; unlimited SD via Relax is Pro/Mega only.
- All paid tiers grant full general commercial rights.

> **The 60-day fuse changes when it is rational to buy.** Because purchased hours run on
> their own clock from the purchase date, buying a top-up *at the very end of a billing
> cycle* is safe: those hours bridge straight into the next month, while the base
> subscription hours sitting beside them vanish at reset.
>
> That inverts the intuition. Normally, late in a cycle is the worst time to buy more of
> something. Here it is the best time, because the purchase survives the reset that kills
> everything else. This is a concrete, dated recommendation Tokenburn can make: not a
> generic "you're running low" nudge: and it exists only because the two pools in the same
> bucket run on different clocks.

> Midjourney is the clearest pure use-it-or-lose-it case in the whole catalog: a hard
> monthly cliff that an annual commitment does not soften. It is also the only provider so
> far whose allowance is denominated in *time*, which means burn rate is literally measured
> in the same unit as the allowance.

---

## 4. Archetype C: opaque subscription usage

Priced subscriptions with no published denominator. Same problem as Gemini in the first
matrix, and the same answer: relative dial, or nothing.

### Perplexity: *Indexed*

| Plan | Monthly | Annual |
|---|---|---|
| Free | $0 | — |
| Pro | $20/mo | $200/yr |
| Max | $200/mo | $2,000/yr |

Max annual is *web-app only*. Limits are described only as *"high usage limits"* and
*"generous usage limits"*: no number for searches per day, Deep Research runs, or model
calls. **No window, no denominator, no top-up path found.** Relative dial only.

### Mistral: *Read* ([mistral.ai/pricing](https://mistral.ai/pricing))

| Plan | Monthly | Notes |
|---|---|---|
| Free | $0 | "Limited messages, web searches, coding sessions, and image generations" |
| Pro | $14.99/mo | "More messages and web searches"; no annual price listed |
| Team | $24.99/user/mo | minimum $50/mo; up to 30 GB storage/user |
| Education | $5.99/mo | verified students, max 12 months |
| Enterprise | Custom | — |

API is separately pay-as-you-go, per million tokens in and out, with a 50% batch discount.
No reset window or overage path published for the consumer plans → **UNVERIFIED**.

### xAI / Grok: *Indexed*

| Plan | Monthly | Notes |
|---|---|---|
| SuperGrok | $30/mo | "higher rate limits and access to frontier models" |
| SuperGrok Plus | $100/mo | "significantly higher usage, 1080p video creation, priority access" |
| SuperGrok Heavy | UNVERIFIED | everything in Plus, plus higher usage across Chat/Imagine/Voice/Build |

**Window: the notable finding.** As of June 2026, Grok replaced per-product daily caps with
**one shared weekly usage pool** spendable across any Grok product. That is architecturally
closer to Claude's weekly meter than to a credit pool, and it is the only provider in this
document with a published *weekly* window.

> ⚠ **The catalog has the wrong product here.** `catalog.js` lists xAI as `Premium $16` /
> `Premium+ $22`: those are **X Premium** social-platform tiers, not Grok subscriptions.
> Grok's own tiers are SuperGrok / Plus / Heavy at $30 / $100 / (unverified). See §7.

---

## 5. Archetype D: pure prepaid, no subscription

**These two do not belong on a burn-rate dial in the same sense as the rest.** There is no
recurring allowance, so there is nothing to lose by not using it. The balance simply sits
there.

### DeepSeek: *Read* ([api-docs.deepseek.com](https://api-docs.deepseek.com/quick_start/pricing/))

Pure token metering, no consumer subscription found.

| Model | Cache-hit input | Cache-miss input | Output |
|---|---|---|---|
| deepseek-v4-flash | $0.0028 /1M | $0.14 /1M | $0.28 /1M |
| deepseek-v4-pro | $0.003625 /1M | $0.435 /1M | $0.87 /1M |

**Consumer chat is free** *(Supplied)*: $0/mo on web and app, full access to the flagship
reasoning models, no paid tier to buy. Free users are subject to occasional fair-use
throttling at peak. There is no consumer subscription to track at all.

Two balances exist: *"The corresponding fees will be directly deducted from your topped-up
balance or granted balance, with a preference for using the granted balance first when both
balances are available."*

- **Topped-up balance never expires** *(Supplied)*: one-off wallet funding that persists
  until consumed by actual API requests.
- **Granted balance** is the historical ~5M free trial tokens for new accounts. Its expiry
  remains **UNVERIFIED**.
- **Context caching** cuts input price by over 98% on repeated prefixes, which materially
  slows drawdown. A DeepSeek burn rate that ignores cache-hit ratio will overstate spend by
  more than an order of magnitude on agent workloads.

> Confirms archetype D: nothing expires, so there is nothing to lose by not using it. The
> dial, if any, is a balance readout: never a pace ring.

### fal.ai: *Read* ([fal.ai/pricing](https://fal.ai/pricing))

Pay-as-you-go only, no subscription tier, no credit pool. Two metering modes:
- **Serverless compute:** GPU by the hour, $1.89/hr (H100) to $8.50/hr (B300) at list.
- **Model APIs:** output-based: video per second or per video, images per image or per
  megapixel.

Balance expiration: not stated → **UNVERIFIED**.

---

## 6. Archetype E: flat fee + metered overage

Infrastructure, not AI usage. Included quotas here are **thresholds you exceed and get
billed for**, not allowances that expire unused. Overspending costs money; underspending
costs nothing. That is the exact inverse of Tokenburn's thesis.

### Supabase: *Read* ([supabase.com/pricing](https://supabase.com/pricing))

| Plan | Monthly | Included |
|---|---|---|
| Free | $0 | 50,000 MAU · 500 MB db · 5 GB egress · 1 GB storage · 2 active projects |
| Pro | $25/mo | 100,000 MAU · 8 GB disk/project · 250 GB egress · 100 GB storage · **$10/mo compute credits** |
| Team | $599/mo | same quotas as Pro · $10/mo compute credits |
| Enterprise | Custom | Custom |

Overage rates (Pro): $0.00325/MAU · $0.125/GB disk · $0.09/GB egress · $0.0213/GB storage,
charged **in arrears** at cycle close. *"Spend caps are on by default on the Pro Plan"* —
when on, the app rejects further traffic instead of billing extra; when off, scaling is
uncapped pay-as-you-go.

Free tier detail *(Supplied)*: projects **auto-pause after 7 days of inactivity**. Pro
removes the auto-pause. That is a use-it-or-lose-*access* mechanic rather than a credit one,
but it is the same shape of deadline and worth surfacing.

> **The $10/month compute credit does not roll over** *(Supplied)*: *"If you do not launch a
> project or stop running your instance, that $10 credit expires at the end of the month. It
> cannot be stocked up or saved."*
>
> That settles it: Supabase **does** get a dial, for that pool only. It is
> dollar-denominated, monthly, and forfeited unused: archetype A hiding inside archetype E,
> exactly as suspected. A Micro instance costs exactly $10/mo, so the credit precisely
> offsets the first project and the effective Pro floor is $25. A **second** project draws
> its own $10 in arrears, taking the bill to $35: the credit does not scale with project
> count, which is the trap worth showing on the Value tab.

### Cloudflare: *Read* ([cloudflare.com/plans](https://www.cloudflare.com/plans/))

| Plan | Annual billing | Monthly billing |
|---|---|---|
| Free | $0 | $0 |
| Pro | $20/mo | $25/mo |
| Business | $200/mo | $250/mo |
| Enterprise | Custom, billed annually | — |

Billing is **per-account**. Zero Trust/SASE is separate: Free up to 50 users, then
$7/user/mo pay-as-you-go.

> **Cloudflare has no consumable allowance at all.** It is a feature subscription. There is
> nothing to burn, nothing to strand, and no honest dial to draw.
>
> **Decision (Sean, 2026-08-10): stays in the catalog, no gauge: cost tracking only**, as
> part of the user's tool-stack spend. It is a Value-tab line item, the same treatment
> already given to the no-hours-data tools. This is what makes `cost_only` a first-class
> state rather than a reason to delete the row.

---

## 7. Catalog deltas: `dashboard/src/catalog.js`

Ordered by severity.

1. **xAI is the wrong product.** Catalog lists X Premium ($16 / $22); Grok sells SuperGrok
   ($30) / SuperGrok Plus ($100) / SuperGrok Heavy. A user picking "xAI" today gets social
   platform pricing attached to an AI dial. **Fix before anything else here.**
2. **GitHub Copilot is two generations stale.** Catalog has `copilot` $10/$100yr and
   `business` $19. Live plans are Free / Pro $10 / Pro+ $39 / Max $100, all with
   dollar-denominated monthly credits ($15 / $70 / $200) drawing down at $0.01 each. The
   $100/yr annual figure could not be confirmed → do not ship it.
3. **Cursor is missing two tiers.** Catalog has `pro` $20/$192yr and `business` $40/$468yr.
   Missing Pro+ ($60) and Ultra ($200); the $192/yr and $468/yr annual figures were not
   confirmed today.
4. **Runway needs Max added and Unlimited marked legacy.** Prices ($15/$144, $35/$336,
   $95/$912) all confirmed correct. Add `max` as the current $95 tier; keep `unlimited` with
   `availability: 'legacy'`, `migrates_to: 'max'`, `migrates_on: '2026-09-01'` (§8.16). Do
   **not** rename `unlimited` to Max: an earlier draft suggested that and it is withdrawn.
   Also add `rollover_periods`: 0 for Standard/Pro/Unlimited, 1 for Max, null for purchased.
5. **Cloudflare prices are the annual-billing rates.** Catalog's Pro $20 / Business $200 are
   correct only when billed annually; monthly billing is $25 / $250. As shipped, the catalog
   understates monthly cost by 25%.
6. **Perplexity `pro` $20/$200yr confirmed.** Missing the Max tier ($200/mo, $2,000/yr).
7. **Mistral is thinner than reality.** Catalog has only Free + API. Live: Free, Pro $14.99,
   Team $24.99/user (min $50), Education $5.99.
8. **Supabase and Cloudflare confirmed on price**, but both are archetype E and neither
   belongs on a burn dial as currently modelled (§6).
9. **Midjourney prices now corroborated** by three independent sources (catalog, the
   confirmed 20% annual rule, and Sean's figures). No price change needed: but the catalog
   carries no Fast-hour allocations (3.3 / 15 / 30 / 60 hr) and no Relax Mode flag, and
   Relax is what decides whether hitting zero slows you down or stops you.
10. **fal.ai is correctly modelled** as pay-as-you-go and needs no change.
11. **DeepSeek needs a correction of kind, not price.** The catalog lists a `free` plan and
    an `api` plan, which reads as a two-tier product. In reality the consumer chat is
    permanently free with no paid tier at all, and the API is a separate developer wallet.
    Those are two different products sharing a brand, not two tiers of one.

---

## 8. What this adds to the schema constraints

Extending §9 of the first matrix. These are additions, not replacements.

9. **Allowance can be denominated in dollars.** Cursor and Copilot express included usage as
   USD of model spend. The schema's allowance unit must permit `usd` alongside `credits`,
   `messages`, `minutes` and `gpu_hours`: and when the unit *is* USD, effective-value
   becomes a division rather than an estimate. This is the strongest Value-tab signal in the
   catalog and it currently has nowhere to live.

10. **Allowance can be denominated in time.** Midjourney meters Fast GPU *hours*. Burn rate
    and allowance share a unit, which no other provider does.

11. **Expiry belongs to the credit batch, not the provider: or even the plan.** Runway
    proves it inside a single vendor: Free never expires, Standard forfeits monthly, Max
    rolls one month, purchased never expires. Midjourney proves the other half: subscription
    time dies monthly while purchased time lives 60 days. A batch needs its own
    `granted_at` / `expires_at`, and a provider-level or plan-level flag cannot represent
    this.

12. **An annual plan does not imply a longer fuse.** Three different behaviours now
    observed: Midjourney annual still expires monthly; HeyGen annual accumulates to renewal;
    Agent Opus annual grants 12 months up front. Cadence and expiry are independent axes and
    must not be inferred from each other.

13. **Some catalog entries have no consumable allowance at all.** Cloudflare, and mostly
    Supabase. The schema needs a `cost_only` shape: tracked for spend, no gauge, no burn
    rate: rather than forcing a dial that would have to invent a denominator. This is the
    same treatment already given to no-hours-data tools on the Value tab, promoted to a
    first-class state.

14. **A single provider can hide a second archetype inside it.** Supabase's $10/mo compute
    credit is a dollar-denominated monthly pool sitting inside a metered-overage product,
    and it is **confirmed non-rolling**: so it earns a dial while the rest of Supabase does
    not. Archetype is a property of the *resource*, not the *vendor*: the same conclusion
    the Gemini/Flow split reached from the other direction.

15. **Top-ups settle in one of two ways, and only one of them creates a balance.** This is
    the sharpest new distinction from Sean's input, and the current model has no place for
    it:

    | Settlement | How it works | Creates a burnable balance? | Providers |
    |---|---|---|---|
    | **Prepaid** | Buy units up front, draw them down | **Yes**: a dated batch with its own expiry | Claude, Runway, HeyGen Business, Agent Opus, Midjourney |
    | **Arrears** | Keep working past the limit, pay for exactly what you used at cycle close | **No**: it is spend, not stock | Cursor, GitHub Copilot, Supabase |

    Arrears overage is **not a grant**. There is no pool, no expiry, and nothing to strand —
    just money already committed. Modelling it as a credit batch would invent a balance that
    does not exist. It belongs to cost (the Value tab), not to a dial.

    The practical consequence: for Cursor and Copilot, "you have run out" is not an alarm.
    Work continues seamlessly and the meter simply starts charging. The honest signal is
    *rate of spend*, not *remaining*.

16. **A plan has a lifecycle, and the catalog has no way to say so.** Runway Unlimited is
    simultaneously unbuyable and actively held: closed to new subscribers 2026-06-01,
    force-migrated to Max 2026-09-01. Today's catalog can only say a plan exists or does
    not, so it would either erase a plan Sean might be on or offer one he cannot buy.

    Minimum needed on a catalog plan row:

    | Field | Values | Purpose |
    |---|---|---|
    | `availability` | `open` · `legacy` · `retired` | `legacy` = holdable, not purchasable → hide from the picker, keep valid on existing subscriptions |
    | `migrates_to` | plan id | where holders land |
    | `migrates_on` | date | when |

    **A forced migration is a decision point, not a renewal.** The allowance *shape* changes
   : Unlimited's uncapped slow generations become 9,500 hard credits with one month of
    rollover: which can be better or worse depending entirely on how the plan was actually
    used. That is precisely the judgement Tokenburn holds the data to inform, and it fires
    on the provider's calendar rather than the billing anchor. It belongs in the review
    queue as its own kind.

17. **Two pools in one bucket can run on different clocks.** Midjourney's subscription hours
    die at cycle end while purchased hours run 60 days from purchase. This is already
    handled by per-grant `expires_at` (§3.3 of the schema doc); noted here because it is
    the case that proves the design earns its keep, and because it produces a *timing*
    recommendation rather than a *quantity* one: late in a cycle is normally the worst
    moment to buy more, and here it is the best.

---

## 9. Open questions: status

All six resolved 2026-08-10.

1. ~~**Cursor / Copilot rollover**~~: **RESOLVED: no rollover for either.** Allowance is
   forfeited at cycle end; on-demand usage settles in arrears; the full allowance returns at
   reset. Became §8.15.
2. ~~**Midjourney base prices**~~: **RESOLVED and corroborated** by three sources, with
   Fast-hour allocations and Relax/Stealth tiering added. See §3.
3. ~~**Runway web-app credit price**~~: **RESOLVED: $0.01/credit, $10 per 1,000 minimum** —
   the same rate as the developer portal, so the earlier caution was unnecessary.
4. ~~**DeepSeek balance expiry**~~: **RESOLVED for the paid wallet: never expires.** The
   granted trial balance (~5M tokens) remains unverified, but it is promotional and not
   worth blocking on.
5. ~~**Supabase compute-credit rollover**~~: **RESOLVED: does not roll over.** Supabase gets
   a dial for that pool only.
6. ~~**Should Cloudflare stay?**~~: **RESOLVED: yes, cost tracking only, no gauge.**

Two new items, both from source disagreements rather than gaps: see §10.

---

## 10. Source conflicts: both resolved

Two figures disagreed across sources on 2026-08-10. Both were run down rather than merged,
and both turned out to be informative rather than merely wrong.

### 10.1 Midjourney purchased-hour expiry: **RESOLVED: 60 days from purchase**

| Source | Claim | Verdict |
|---|---|---|
| docs.midjourney.com | Purchased hours carry a **60-day expiration** | ✅ correct |
| First supplied reading | Purchased hours expire at end of billing cycle | ❌ withdrawn |

Confirmed: subscription hours die at cycle end; purchased top-up hours run a **60-day clock
from the purchase date**. Two pools in one bucket on two different clocks.

The suspicion that flagged this held up: the withdrawn claim reasoned by analogy to Cursor
and Copilot, which settle in arrears and issue no units at all, while Midjourney sells a
prepaid block of hours. The analogy did not survive contact with the structure. See §3 for
the buying-window consequence, which is the most concretely actionable finding in either
matrix.

### 10.2 Runway "Unlimited": **RESOLVED: both sources were right**

| Source | Claim | Verdict |
|---|---|---|
| runway.com/pricing, read 2026-08-10 | Free / Standard / Pro / **Max** / Enterprise, no Unlimited | ✅ correct for *new* subscribers |
| Supplied | Both Max and Unlimited exist at $95 | ✅ correct for *existing* subscribers |

Runway began retiring Unlimited on **2026-06-01**. It is closed to new subscribers: hence
its absence from the live page: but existing subscribers hold it on legacy status until
**automatic migration to Max on 2026-09-01**.

Neither source was wrong; they were describing different populations. A pricing page shows
what you can *buy*, not what you can *hold*, and those diverge for exactly as long as a
retirement takes. Worth carrying as a research habit: a plan missing from a pricing page is
evidence about availability, never about existence.

**Catalog consequence:** the earlier advice to *rename* `unlimited` to Max is withdrawn
(§7.4). Add Max as the current tier; keep Unlimited flagged legacy with its migration date,
so a grandfathered subscriber is neither erased nor shown a plan they cannot buy.
