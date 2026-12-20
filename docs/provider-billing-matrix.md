# Provider billing matrix: official sources

> Historical research snapshot from 2026-08-10. For current catalog prices, verification dates, and capture paths, see [dashboard/src/catalog.js](../dashboard/src/catalog.js), [docs/PROVENANCE.md](PROVENANCE.md), and [docs/CAPTURE-PATHS.md](CAPTURE-PATHS.md).

**As of: 2026-08-10.** Every figure below was read off the provider's own pricing page
or help centre on this date. Nothing here is inferred, remembered, or carried over from
the previous catalog stamp. Cells that could not be confirmed on an official page today
are marked **UNVERIFIED** and must not be shipped as fact.

Three provenance tiers are used, and they are not interchangeable:

- **Official**: read off the provider's own page today.
- **Account-confirmed**: observed by Sean in his own logged-in account on 2026-08-10.
  True for him; not necessarily a published term, and may not generalise to other users
  or tiers. Marked inline.
- **UNVERIFIED**: not established. Must render as "not published", never as zero.

This is TT-041 deliverable #1. It exists to answer one question before Settings is built:
*what is actually being bought, and on what clock does it expire?* The answer is that the
five services use five materially different expiry models. Settings cannot flatten them.

Prior art: `dashboard/src/catalog.js`, stamped `CATALOG_AS_OF = "2026-07-09"`. Deltas
against it are listed in **§7 Catalog deltas**.

---

## 1. The shape of the problem

Sorted by what Tokenburn actually has to model, not by vendor:

| Service | Allowance unit | Refill clock | Unused allowance | Top-up on top of plan |
|---|---|---|---|---|
| Claude | Opaque "usage" | 5-hour session + weekly | Does not roll over | **Yes**: prepaid, API rates |
| ChatGPT | Messages per model | 5-hour rolling (+ weekly) | Does not roll over | **Yes**: Plus/Pro, account-confirmed |
| Gemini | Opaque "usage limits" | Not published | Not published | Not published |
| Google Flow | Credits | Monthly, at billing-cycle start | **Does not roll over** | Yes: "AI credits", price not published |
| Agent Opus | Credits | Monthly or annual grant | **Rolls over, then expires** (60d / 12mo) | Yes: stackable packs |
| HeyGen | Credits | Monthly | **Rolls over 1 cycle** (annual: to renewal) | Business tier only |

The three credit services are the only ones where a balance is a real, countable number.
Claude and ChatGPT expose a *rate*, not a *balance*: which is why the Ultra gauges for
those two are windows and the credit rail is a pool. That distinction is load-bearing and
should survive into the schema.

---

## 2. Anthropic: Claude

Source: [claude.com/pricing](https://claude.com/pricing) · [What is the Max plan?](https://support.claude.com/en/articles/11049741-what-is-the-max-plan) · [Manage usage credits](https://support.claude.com/en/articles/12429409-manage-extra-usage-for-paid-claude-plans) · [Use Claude Code with your Pro or Max plan](https://support.claude.com/en/articles/11145838-use-claude-code-with-your-pro-or-max-plan)

| Plan | Monthly | Annual | Stated allowance |
|---|---|---|---|
| Free | $0 | — | "50% of weekly limits" |
| Pro | $20/mo | $17/mo, $200 billed up front | "More usage" than Free |
| Max 5x | $100/mo | Not offered | "five times more usage per session than the Pro plan" |
| Max 20x | $200/mo | Not offered | "20 times more usage per session than the Pro plan" |
| Team (standard seat) | $25/seat/mo | $20/seat/mo | "More usage than Pro" |
| Team (premium seat) | $125/seat/mo | $100/seat/mo | "5x more usage than standard seats" |
| Enterprise | "Seat price + usage at API rates" | — | Custom |

**Windows.** Two meters run at once:
- Session: *"Your session-based usage limit will reset every five hours."*
- Weekly: *"a weekly usage limit that applies across all models. The weekly limit resets at a fixed time each week that is assigned to your account."* The assigned time *"stay[s] the same regardless of when you start using Claude or when your subscription begins, and you receive your full weekly allowance each cycle."*

**Opus is metered separately.** The help centre instructs users to *"Check when your plan's
weekly usage limit resets for Opus only and all other models."*: i.e. **two** weekly
meters, not one. Tokenburn already models this; the schema must keep it.

**Claude Code shares the pool.** *"all activity in both tools counts against the same usage limits."*

**Top-ups: this is the important one.** Extra usage is *not* a credit pack at a plan rate.
*"Usage credits are billed at standard API rates; see our pricing page for details."*
Mechanics: enable in Settings → Usage; prepay via "Add funds"; **$2,000/day** redemption
limit; optional monthly spending cap or unlimited; auto-reload below a threshold.

**Expiry:** credits *do not expire* in most jurisdictions. Exception: *"in certain
jurisdictions such as Japan, usage credits expire six months after purchase starting
September 10, 2026"*, with email notice seven days before expiration.

> This is the exact shape of TT-036 (credits bought on top of a plan, 2026-07-05). Claude
> is the one service where a top-up is priced on a **different rate card** than the
> subscription. Effective-cost-per-hour math must not blend the two.

**Rollover of plan allowance:** not stated on any page read today → **UNVERIFIED**. Do not
claim it rolls over or that it doesn't.

---

## 3. OpenAI: ChatGPT

Source: [chatgpt.com/pricing](https://chatgpt.com/pricing/) · [learn.chatgpt.com/docs/pricing](https://learn.chatgpt.com/docs/pricing)

| Plan | Monthly | Annual | Stated allowance |
|---|---|---|---|
| Free | $0 | — | "Limited messages and uploads" |
| Go | $8/mo | Not offered | "More messages with tools"; *"This plan may include ads."* |
| Plus | $20/mo | Not offered | "Expanded messages and uploads" |
| Pro | from $100/mo | Not offered | "5x or 20x more usage" (i.e. $100 and $200) |
| Business | Per seat | Annual offered | Contact/see business pricing: **UNVERIFIED** (not read today) |

**Cadence, verbatim:** *"We offer monthly plans for Go, Plus and Business and annual plans
for Business and Enterprise."* → **No annual option exists for individual plans.** A
cadence toggle in Settings must therefore be suppressed for Go/Plus/Pro.

**Windows.** *"The usage limits for local messages and cloud chats share a five-hour
window. Additional weekly limits may apply."* Published per-model message bands per window:

| | Sol | Terra | Luna |
|---|---|---|---|
| Plus | 10–100 | 25–200 | 250–2,000 |
| Pro 5x | 50–500 | 125–1,000 | 1,250–10,000 |
| Pro 20x | 200–2,000 | 500–4,000 | 5,000–40,000 |

These are *ranges*, not fixed caps: OpenAI does not publish a single number. Tokenburn
must not render a ChatGPT window as a precise denominator without saying it's a band.

**Top-ups: RESOLVED, account-confirmed 2026-08-10.** Two official pages appeared to
disagree:
- chatgpt.com/pricing footnote: *"Enterprise and Business can purchase credits for more access"*
- learn.chatgpt.com/docs/pricing: *"ChatGPT Plus and Pro users who reach their usage limit can purchase additional credits to continue working without needing to upgrade their existing plan."*

Sean confirms from his own account that **he can buy credits as a Pro plan member in
ChatGPT.** The learn.chatgpt.com statement is therefore the operative one for individual
plans; the pricing-page footnote is narrower in scope (workspace credits) and should not
be read as excluding Plus/Pro.

Settings may offer a ChatGPT top-up path. Two things remain unknown and must not be
invented: the **price per credit** and the **expiry terms**. Neither is published, and
neither was observed. Model the path as existing, with an unpriced, unknown-expiry pool
until the purchase screen is read.

---

## 4. Google: Gemini

Source: [gemini.google/subscriptions](https://gemini.google/subscriptions/)

| Plan | Monthly | Storage | Gemini allowance | Flow credits/mo |
|---|---|---|---|---|
| Free | $0 | 15 GB | Access to 3.6 Flash, "varying access to 3.1 Pro" | 50/day (see §5) |
| AI Plus | $4.99/mo | 400 GB | *"Get 2x higher usage limits than Free"* | 200 |
| AI Pro | $19.99/mo | 5 TB | *"Get 4x higher usage limits than Free"* | 1,000 |
| AI Ultra | $99.99/mo | from 20 TB | 5x limits | 10,000 |
| AI Ultra | $199.99/mo | from 20 TB | *"up to 20x higher usage limits in Gemini than the Pro plan"* | 25,000 |

**Included services** (why the shared-cost rule matters): AI Pro bundles Gemini 3 Pro, Deep
Search, Jules, Google Antigravity, Gemini Notebook, Google Home Premium, **YouTube Premium
Lite**. AI Ultra adds Deep Think, Gemini Spark, Project Genie, **full YouTube Premium**,
Google Home Premium Advanced.

> This is the concrete case for the locked "shared subscription costs count once" rule. One
> $199.99 charge buys Gemini usage *and* Flow credits *and* 20 TB *and* YouTube Premium.
> Attributing the whole charge to the Gemini dial would overstate Gemini's cost per hour;
> attributing it to both Gemini and Flow would double-count. Flow stays a separate dial
> because its credits are a distinct countable resource: but the **cost** is one charge.

**Annual cadence:** no annual billing shown on the subscriptions page → monthly-only.

**Gemini usage windows:** not published anywhere read today → **UNVERIFIED**. Google states
multipliers, never a window length or a reset time.

**Decision (Sean, 2026-08-10): Gemini ships as a relative dial.** No denominator, no
invented window. It shows position relative to its own plan tier and nothing more. If
Google later publishes or exposes usage data, the dial can gain a denominator without a
schema change: which is the reason §9.7 exists.

---

## 5. Google Flow

Source: [Manage your Google Flow credits](https://support.google.com/flow/answer/16526234?hl=en)

| Tier | Flow credits |
|---|---|
| No subscription | 50/day |
| AI Plus | 200/mo |
| AI Pro | 1,000/mo |
| AI Ultra $99.99 | 10,000/mo |
| AI Ultra $199.99 | 25,000/mo |

**Refresh, verbatim:** *"Google Flow credits for your Google AI Plus, Pro, or Ultra plan
refresh at the start of your billing cycle."*

**Rollover, verbatim:** *"Unused monthly Google Flow credits do not roll over to the next
month."* For free users: *"Your daily free-of-charge credit refresh is triggered by your
first generation"* and *"If you don't use the full 50 Google Flow credits in a day, the
unused Google Flow credits don't roll over."*

**Burn rate:** 5 to 100+ credits per generation depending on model and quality tier.

**Top-ups:** paid subscribers in supported regions (excluding Japan) can buy additional "AI
credits". Price **not published** → UNVERIFIED. Note the distinct expiry: *"Unlike monthly
Google Flow credits, AI credits may expire after a certain period."*

> Flow is the purest use-it-or-lose-it dial in the product: a hard monthly cliff, no
> rollover, no grace. Free tier is a *daily* cliff whose clock starts on first use, not at
> midnight: worth modelling correctly rather than assuming a calendar day.

---

## 6. Agent Opus

Source: [opus.pro/agent/pricing](https://www.opus.pro/agent/pricing) · [Agent Opus Credits FAQ](https://help.opus.pro/agent-opus/article/ao-faq-credits-faq)

| Plan | Monthly | Annual | Credits | Equivalent |
|---|---|---|---|---|
| Free | $0 | — | 60/mo | "= 2 videos (30s each)" |
| Pro | $29/mo | $348 billed annually | 3,600/yr (1 pack) | "= 120 videos (30s each)" |
| Max | $129/mo | $1,548 billed annually | 18,000/yr (1 pack) | "= 600 videos (30s each)" |

**No annual discount.** $29 × 12 = $348; $129 × 12 = $1,548. The annual choice buys a
different *expiry*, not a lower price.

**Packs stack.** Both tiers sell 1–15 packs (Pro: 3,600 → 54,000 credits; Max: 18,000 →
270,000). Max advertises *"Save 12% more on every credit purchase"*.

**Expiry: the distinguishing mechanic, verbatim:**
- Monthly: *"Your credits expire in 60 days, so they roll over for one additional month"*
- Yearly: *"You'll receive the full year's worth of credits immediately upon purchase, and they will expire after 12 months"*
- Cancellation: *"If you cancel your subscription, any remaining credits will expire at their original expiration date, even if that is after your billing cycle ends."*

> Agent Opus is the only service where credits survive cancellation. That directly serves
> the locked rule that Tokenburn tracks cancellation but never claims it canceled anything:
> a canceled Agent Opus plan still has a live, burnable balance with its own countdown.
> Whatever is decided about canceled services leaving Ultra must not orphan that balance.

**⚠ Do not conflate with OpusClip.** [opus.pro/pricing](https://www.opus.pro/pricing) is a
*different product*: Free / Starter $15 / Pro $29 / Business Custom, metered in
**processing minutes** (1 credit = 1 minute), not Agent Opus credits. Its help docs state
*"You can't only buy extra credits or just extra seats... You will need to purchase an
additional pack."* The current catalog entry cites both domains as one source; that must be
split.

---

## 7. HeyGen

Source: [heygen.com/pricing](https://www.heygen.com/pricing) · [Credit-based pricing plans explained](https://help.heygen.com/en/articles/15125761-heygen-credit-based-pricing-plans-explained)

Annual figures below were read off the live yearly toggle on 2026-08-10: all confirmed.

| Plan | Monthly | Yearly (per mo) | Billed yearly | Credits/mo |
|---|---|---|---|---|
| Free | $0 | — | — | none: "3 videos per month" |
| Creator | $29/mo | $24/mo | $288 | 600 |
| Pro | from $49/mo | from $41/mo | $488 (1,000-credit tier) | 1,000 (tier-selectable) |
| Business | $149/mo + $20/seat/mo | $119/mo | $1,428 | 1,500, shared across seats |
| Enterprise | Contact Sales | Contact Sales | — | Custom |

Annual discount is a flat ~17% at Creator, Pro and Business (29→24, 49→41, 149→119).
The **$20/seat** Business add-on is quoted monthly on both cadences.
Higher Pro tiers are selected from an in-card dropdown; only the 1,000-credit tier's
annual price was visible, so tiers above it remain **UNVERIFIED** (see §8.2).

**Pro is a slider, not a plan:** *"All Pro tiers include the same features: only the monthly
credit allocation changes. Tiers range from 1,000 credits/mo at $49 to 100,000 credits/mo
at $4,300."*

**Credit costs:** Avatar III 3 cr/min · Avatar IV/V 20 cr/min · audio dubbing (no lip sync)
2 cr/min · full translation with lip sync 5 cr/min · Video Agent 20 cr/min.

**Rollover, verbatim:** *"Monthly subscribers' unused credits roll over for one more month.
Annual subscribers' credits accumulate until their annual renewal date. Credits do not
carry over after cancellation: your previous cycle credits will expire and not roll over
if your subscription is not active."*

**Annual ≠ up-front grant:** credits are allocated monthly on the billing anniversary and
accumulate; they are not dropped in as a lump sum. This differs from Agent Opus yearly,
which *is* an up-front grant. Two credit services, two opposite annual mechanics.

**Top-ups:** *"Creator and Pro users can upgrade to a higher plan or tier for more credits.
Business users can purchase one-time credit packs or enable auto-reload."* Business packs
are **$0.05/credit** in 100-credit blocks, $5 minimum. **Creator and Pro cannot buy packs
at all**: the only top-up path is a tier upgrade, which is a *plan change*, not a purchase.

**Cancellation:** paid features and credits are kept to the end of the current cycle, then
the account drops to Free and unused credits are forfeited.

---

## 8. Catalog deltas: `dashboard/src/catalog.js` (stamped 2026-07-09)

Confirmed still correct: all Anthropic prices; all Google prices and Flow credit counts;
OpenAI Go/Plus/Pro prices; Agent Opus Free/Pro/Max prices, credits, and the no-discount
annual note.

Needs correction:

1. **`"Opus"` conflates two products.** `source: "opus.pro · agent.opus.pro"`: the prices
   listed are Agent Opus, but opus.pro is OpusClip (minutes, different tiers). Split into
   two providers or retitle.
2. **HeyGen individual tiers restructured.** The live page sells Free / Creator / Pro
   (dropdown) for individuals; Business moved to the business tab. The catalog's
   `pro2000` ($99 / $988) and `pro5000` ($240 / $2,400) rows were **not** visible today —
   the page expresses Pro as a $49→$4,300 range behind a dropdown. Treat those two rows as
   stale until re-read.
3. **HeyGen annual prices confirmed**: `creator` $288/yr, `pro1000` $488/yr, and
   `business` $1,428/yr all match the catalog exactly. Worth adding the per-month yearly
   figures ($24 / $41 / $119) since that is how HeyGen presents them, and the catalog's
   `business` row should carry the **+$20/seat/mo** rider, which it currently omits.
4. **Anthropic Team premium seat missing** ($125/mo, $100/seat annual, "5x more usage than
   standard seats").
5. **Anthropic Pro annual is $17/mo billed as $200 up front**: the catalog's $200/yr is
   right, but the per-month display figure is worth carrying for the cadence toggle.
6. **OpenAI cadence.** Catalog lists `team` with `priceYr: 240`. Today's page offers annual
   only for Business/Enterprise and the individual tab has no Team. Re-read the business
   pricing page before shipping any OpenAI annual figure.
7. **Google free Flow tier absent** (50 credits/day, first-generation-triggered refresh).
8. **`modes` is too coarse.** It cannot express "top-up exists but only on Business"
   (HeyGen), "top-up is priced on a different rate card" (Claude), or "top-up is a tier
   change, not a purchase" (HeyGen Creator/Pro).

---

## 9. What this forces on the schema

Stated as constraints, not as a design: the schema itself is the next deliverable.

1. **Allowance type is a first-class field**, not a display detail. `window` (Claude,
   ChatGPT) vs `credit_pool` (Flow, Agent Opus, HeyGen) vs `unpublished` (Gemini) drive
   different gauges and different honest-failure modes.
2. **Expiry needs its own model.** Observed today: never expires (Claude credits) · hard
   monthly cliff (Flow) · daily cliff on a use-triggered clock (Flow free) · rolls one
   cycle then expires (HeyGen monthly, Agent Opus monthly) · accumulates to renewal (HeyGen
   annual) · up-front grant with a 12-month fuse (Agent Opus yearly) · survives cancellation
   (Agent Opus). A boolean `rollover` cannot hold this.
3. **Top-up is not one thing.** It is at least: prepaid at a different rate card (Claude),
   stackable packs (Agent Opus), per-credit blocks gated to a tier (HeyGen Business), a
   forced tier upgrade (HeyGen Creator/Pro), unpriced (Flow AI credits), disputed
   (ChatGPT).
4. **Cadence availability is per-provider.** OpenAI individual plans and Claude Max have no
   annual option; a global monthly/annual toggle would render a plan that cannot be bought.
5. **One charge can fund several dials.** Google AI Ultra is the proof case. Cost
   attribution must be separable from resource attribution, or the shared-cost rule and the
   Flow-stays-separate rule contradict each other.
6. **UNVERIFIED must be representable.** Gemini windows, Flow AI credit prices, ChatGPT
   credit prices, and HeyGen's upper Pro tiers are genuinely unknown from public sources.
   The schema needs a state that renders as "not published" rather than defaulting to zero
   or guessing: otherwise the catalog starts lying the moment a provider stops publishing.

7. **Window phase and window quantity are separate signals.** *(Sean, 2026-08-10)* Tokenburn
   currently treats a window gauge as one thing: how much of the allowance is gone. It is
   really two, and they have different reliability:

   - **Phase**: where you are between resets. Derived from the clock, so it is always
     exact, never stale, and needs no provider cooperation.
   - **Quantity**: how much of the allowance is spent. Depends on scraping or a feed, so
     it goes stale, and for some providers it is never available at all.

   Phase is useful *on its own*. Late in a 5-hour window with allowance unspent, the
   unspent portion is about to vanish and a fresh window is minutes away: so that is the
   moment to burn, not to conserve. That read holds even when quantity is unknown, which
   makes it the honest fallback for exactly the providers that publish least.

   Schema consequence: a dial must be able to render phase with full confidence while
   quantity is absent or stale, instead of degrading to "no data". This is the difference
   between an opaque provider being useless and being merely imprecise.

   Applies today to Claude (5-hour session, official) and ChatGPT (5-hour rolling,
   official). It does **not** apply to Gemini yet: Google publishes no window, so there is
   no reset boundary to locate. Building phase as a first-class field is what lets Gemini
   pick it up the day Google exposes one, without reopening the schema.

8. **Cancellation follows the service's own credit rules.** *(Sean, 2026-08-10)* There is no
   global archive-on-cancel behaviour. Each service keeps whatever it actually does:

   | Service | On cancellation |
   |---|---|
   | Agent Opus | Credits survive, expiring on their original date |
   | HeyGen | Credits held to end of cycle, then forfeited on drop to Free |
   | Google Flow | Not published: assume forfeit at cycle end, mark UNVERIFIED |
   | Claude | Prepaid credits are already decoupled from the plan |
   | ChatGPT | Not published: UNVERIFIED |

   So a canceled service leaves Ultra only when its own terms say the resource is gone. A
   canceled Agent Opus plan with 9,000 live credits and eight months on the clock is still
   a burn-rate instrument and must stay visible. This also keeps the locked rule intact:
   Tokenburn reports what the provider's terms do, it never claims to have canceled
   anything.

---

## 10. Open questions: status

Resolved 2026-08-10:

1. ~~**ChatGPT top-ups**~~: **RESOLVED.** Account-confirmed: Pro members can buy credits.
   See §3.
2. ~~**HeyGen annual tiers**~~: **RESOLVED** for Creator / Pro 1,000 / Business off the
   live yearly toggle. See §7.
3. ~~**Canceled-service handling**~~: **RESOLVED as a rule, not a per-service switch:**
   cancellation follows each service's own credit terms. See §9.8.
4. ~~**Gemini windows**~~: **RESOLVED:** Gemini ships as a relative dial. See §4. The
   related insight about window phase became §9.7.

Still open:

5. **ChatGPT credit pricing and expiry**: the top-up path exists but neither its price per
   credit nor its expiry terms are published or observed. Needs one look at the purchase
   screen.
6. **HeyGen Pro tiers above 1,000 credits**: the catalog's $99/$988 and $240/$2,400 rows
   are stale-unconfirmed; only the 1,000-credit tier's annual price was visible.
7. **Google Flow "AI credits" price**: top-up path exists, price not published.
8. **Claude plan-allowance rollover**: no page states whether unused session or weekly
   allowance carries. Almost certainly it does not, but "almost certainly" is not a source.
