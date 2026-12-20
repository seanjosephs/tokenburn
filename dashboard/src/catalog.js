// catalog.js — the accurate per-tool plan catalog (TT-036 requirement #1).
//
// Replaces the old hardcoded PROVIDER_PLANS, which had wrong prices (Anthropic
// missing Max 5x/20x, Team at $30, Opus "Pro $19", Google "AI Premium $20").
// Verified against each vendor's own pricing page on the as_of date below; any
// price that could NOT be confirmed on a vendor page is left out or flagged,
// never guessed (Sean's constitution — no fabricated numbers).
//
// Local module by design (Decision: local catalog with an as_of stamp) — small,
// Sean controls deploys, staleness is visible. Promote to a table only if prices
// drift faster than a redeploy. Pure ESM, zero deps — node --test safe.
//
// --- TT-041 (2026-08-10): provenance is now per row, not per file ------------
// The 2026-08-10 sweep found ~6 of 17 providers had drifted within a month while
// the rest were still correct. One global CATALOG_AS_OF cannot say which, so
// every provider carries `verifiedOn` + `provenance`, and any individual plan
// may override them. Resolve with planMeta() — never read the fields directly,
// so the provider-level default keeps working.
//
//   provenance: 'official'   — read off the vendor's own page on verifiedOn
//               'account'    — observed in Sean's logged-in account; true for
//                              him, not necessarily a published term
//               'unverified' — carried from an earlier sweep and NOT reconfirmed.
//                              Show it, flag it, never assert it.
//
// `availability` marks a plan's lifecycle, which a pricing page alone cannot
// express: 'open' (buyable), 'legacy' (holdable but closed to new subscribers),
// 'retired' (gone). A plan missing from a pricing page is evidence about
// availability, never about existence — Runway Unlimited is the case that
// proved it. Legacy plans carry migratesTo/migratesOn when the vendor has
// announced a forced migration.
//
// Full research + sourcing: docs/provider-billing-matrix.md and
// docs/provider-billing-matrix-expanded.md.

export const CATALOG_AS_OF = "2026-12-09";

// Dropdown-shaped rows: { label, price?, priceYr?, metered? } stay compatible
// with the Settings plan <select>. The extra id/quota/modes fields feed the
// value model (which purchase modes a plan supports) and are ignored by the UI
// that only reads label/price/metered.
//
// `id` is the stable key — a saved plan selection resolves by id (see
// resolvePlan). Never reuse or repurpose an id; append new tiers instead.
export const CATALOG = {
  "OpenAI": {
    source: "chatgpt.com/pricing",
    // 2026-12-19: monthly individual plans re-read live on chatgpt.com/pricing.
    // ChatGPT and Codex share one allowance across desktop, web and mobile.
    verifiedOn: "2026-12-19",
    provenance: "official",
    // No annual option exists for individual plans: "We offer monthly plans for
    // Go, Plus and Business and annual plans for Business and Enterprise." The
    // cadence toggle keys off priceYr, so leaving it unset keeps Yearly disabled.
    plans: [
      { id: "free",  label: "Free: $0",                     price: 0,   modes: ["subscription"] },
      { id: "go",    label: "Go: $8/mo",                     price: 8,   quota: "10× Free messages/uploads/images", modes: ["subscription"] },
      { id: "plus",  label: "Plus: $20/mo",                  price: 20,  quota: "advanced reasoning", modes: ["subscription", "prepaid"] },
      { id: "pro5",  label: "Pro 100: $100/mo · 5× Plus",    name: "Pro 100", price: 100, quota: "5× Plus",  modes: ["subscription", "prepaid"], verifiedOn: "2026-12-19" },
      { id: "pro20", label: "Pro 200: $200/mo · 20× Plus",   name: "Pro 200", price: 200, quota: "20× Plus", modes: ["subscription", "prepaid"], verifiedOn: "2026-12-19" },
      { id: "pro500", label: "Pro 500: $500/mo",             name: "Pro 500", price: 500, quota: "highest limits + Ultrafast", modes: ["subscription", "prepaid"], verifiedOn: "2026-12-19" },
      // Business (formerly "Team"). Seat pricing and the annual rates below are
      // owner-supplied on 2026-09-19, not read off the pricing page, so they
      // carry provenance "account" rather than "official".
      { id: "team",  label: "Business standard seat: $25/mo · $240/yr", name: "Business standard seat",
        price: 25,  priceYr: 240,  quota: "per seat",      modes: ["subscription", "prepaid"], provenance: "account", verifiedOn: "2026-09-19" },
      { id: "bizPremium", label: "Business premium seat: $125/mo · $1,200/yr", name: "Business premium seat",
        price: 125, priceYr: 1200, quota: "5× standard seat", modes: ["subscription"], provenance: "account", verifiedOn: "2026-09-19" },
      { id: "api",   label: "API / prepaid",                  metered: true, prepaid: true, modes: ["prepaid"] },
    ],
  },
  "Anthropic": {
    source: "claude.com/pricing",
    // 2026-12-18: every row below re-read against claude.com/pricing and
    // unchanged. The page prints the two top tiers as "Max" and "Ultra"; the
    // Team yearly totals are the per-seat annual rate times twelve.
    verifiedOn: "2026-12-18",
    provenance: "official",
    // Max 5x/20x have no annual option — no priceYr, so the cadence toggle
    // stays monthly-only for Max. Pro annual is $17/mo billed as $200 up front.
    plans: [
      { id: "free",  label: "Free: $0",                price: 0,   quota: "50% of weekly limits", modes: ["subscription"] },
      { id: "pro",   label: "Pro: $20/mo · $200/yr",   price: 20,  priceYr: 200, quota: "5× Free", modes: ["subscription", "prepaid"] },
      { id: "max5",  label: "Max 5x: $100/mo",         price: 100, quota: "5× Pro per session",  modes: ["subscription", "prepaid"] },
      { id: "max20", label: "Ultra (Max 20x): $200/mo", name: "Ultra (Max 20x)", price: 200, quota: "10× Pro weekly · no 5-hour cap · $200 API credits", modes: ["subscription", "prepaid"] },
      { id: "team",  label: "Team: $25/mo · $240/yr",  price: 25,  priceYr: 240, quota: "per seat", modes: ["subscription"] },
      { id: "api",   label: "API / prepaid",            metered: true, prepaid: true, modes: ["prepaid"] },
      // Appended 2026-08-10 — never insert above an existing row (ids are the
      // key now, but order still drives the dropdown).
      { id: "teamPremium", label: "Team premium seat: $125/mo · $1,200/yr", price: 125, priceYr: 1200, quota: "5× standard seat", modes: ["subscription"] },
    ],
  },
  "Google": {
    source: "gemini.google/subscriptions · support.google.com/flow",
    // 2026-12-19: monthly individual prices re-read live on gemini.google/subscriptions.
    // Annual AI Pro ($199.99/yr) is not printed on the main landing view.
    verifiedOn: "2026-12-19",
    provenance: "official",
    // Monthly-only (no annual billing published). Flow credits refresh at the
    // start of the billing cycle and do NOT roll over. Paid subscribers can buy
    // extra "AI credits" but the price is unpublished — not listed here.
    plans: [
      { id: "free",    label: "Free: $0",                 price: 0,      quota: "50 Flow cr/day, no rollover", modes: ["subscription"] },
      { id: "plus",    label: "AI Plus: $4.99/mo",        price: 4.99,   quota: "2× Free Gemini · 200 Flow cr/mo",  modes: ["subscription"] },
      { id: "pro",     label: "AI Pro: $19.99/mo · $199.99/yr · 5 TB", price: 19.99, priceYr: 199.99, quota: "4× Free Gemini · 1,000 Flow cr/mo · Antigravity Pro", modes: ["subscription", "pack"], verifiedOn: "2026-12-09" },
      { id: "ultra5",  label: "AI Ultra: $99.99/mo",  name: "AI Ultra 5×",      price: 99.99,  quota: "5× Pro · 10,000 Flow cr/mo",  modes: ["subscription", "pack"] },
      { id: "ultra20", label: "AI Ultra: $199.99/mo", name: "AI Ultra 20×",     price: 199.99, quota: "20× Pro · 25,000 Flow cr/mo", modes: ["subscription", "pack"] },
      { id: "api",     label: "API / prepaid",             metered: true, prepaid: true, modes: ["prepaid"] },
    ],
  },
  "HeyGen": {
    source: "heygen.com/pricing",
    // 2026-12-19: monthly prices confirmed live on heygen.com/pricing (Free $0,
    // Creator $29, Pro 1,000 cr $49, Business $149 + $20/seat). Annual toggle
    // advertises "2 months free" (totals are not shown on initial load; pro2000
    // and pro5000 stay unverified).
    verifiedOn: "2026-12-19",
    provenance: "official",
    plans: [
      { id: "free",     label: "Free: $0",                         price: 0,   quota: "3 videos/mo", modes: ["subscription"] },
      { id: "creator",  label: "Creator: $29/mo · $288/yr",        price: 29,  priceYr: 288,  quota: "600 cr/mo",   modes: ["subscription"], verifiedOn: "2026-08-10" },
      { id: "pro1000",  label: "Pro 1,000 cr: $49/mo · $488/yr",   price: 49,  priceYr: 488,  quota: "1,000 cr/mo", modes: ["subscription"], verifiedOn: "2026-08-10" },
      // Pro is a slider from 1,000 cr @ $49 to 100,000 cr @ $4,300; only the
      // 1,000 tier's annual price was visible on 2026-08-10 ($488/yr).
      { id: "pro2000",  label: "Pro 2,000 cr: $99/mo · $988/yr",   price: 99,  priceYr: 988,  quota: "2,000 cr/mo", modes: ["subscription"], provenance: "unverified", verifiedOn: "2026-08-10" },
      { id: "pro5000",  label: "Pro 5,000 cr: $240/mo · $2,400/yr", price: 240, priceYr: 2400, quota: "5,000 cr/mo", modes: ["subscription"], provenance: "unverified", verifiedOn: "2026-08-10" },
      { id: "business", label: "Business: $149/mo · $1,428/yr",    price: 149, priceYr: 1428, seatPrice: 20, quota: "1,500 cr/mo + $20/seat/mo", modes: ["subscription", "pack"], verifiedOn: "2026-08-10" },
    ],
  },
  "Opus": {
    // Agent Opus ONLY. OpusClip is a different product with different tiers and
    // a different unit (processing minutes) — see the "OpusClip" entry below.
    source: "opus.pro/agent/pricing",
    // 2026-12-19: Free, Pro and Max prices re-read live and unchanged.
    verifiedOn: "2026-12-19",
    provenance: "official",
    // Annual = same $ (no discount): $29×12 = $348, $129×12 = $1,548. What the
    // annual choice buys is a different EXPIRY, not a lower price — yearly
    // credits arrive up front and expire after 12 months; monthly credits
    // expire in 60 days (one month of rollover). Packs stack 1–15×.
    plans: [
      { id: "free", label: "Free: $0",                    price: 0,   quota: "60 cr/mo (2 videos)",  modes: ["subscription"] },
      { id: "pro",  label: "Pro: $29/mo · $348/yr",       price: 29,  priceYr: 348,  quota: "3,600 cr/yr (120 videos)",  modes: ["subscription", "pack"] },
      { id: "max",  label: "Max: $129/mo · $1,548/yr",    price: 129, priceYr: 1548, quota: "18,000 cr/yr (600 videos)", modes: ["subscription", "pack"] },
      { id: "api",  label: "API / prepaid",                metered: true, prepaid: true, modes: ["prepaid"] },
    ],
  },
  "OpusClip": {
    // Split out from "Opus" on 2026-08-10 — the old entry cited both domains as
    // one source and conflated two products. Metered in PROCESSING MINUTES
    // (1 credit = 1 minute), not Agent Opus credits. Extra capacity is sold as
    // packs that bundle minutes + seats; you cannot buy minutes alone.
    source: "opus.pro/pricing",
    // 2026-12-19: Free, Starter and Pro (incl. $174/yr) re-read live and unchanged.
    verifiedOn: "2026-12-19",
    provenance: "official",
    plans: [
      { id: "free",     label: "Free: $0",          price: 0,  quota: "60 min/mo",  modes: ["subscription"] },
      { id: "starter",  label: "Starter: $15/mo",   price: 15, quota: "150 min/mo", modes: ["subscription"] },
      { id: "pro",      label: "Pro: $29/mo · $174/yr", price: 29, priceYr: 174, quota: "300 min/mo (3,600/yr annual)", modes: ["subscription", "pack"], verifiedOn: "2026-12-19" },
    ],
  },

  // --- Expanded catalog (TT-036) ---
  "Runway": {
    source: "runway.com/pricing",
    // 2026-12-19: Free, Standard, Pro and Max (monthly & annual) re-read live
    // and unchanged. Team tab not printed in initial render, so it keeps 2026-12-09.
    verifiedOn: "2026-12-19",
    provenance: "official",
    // Rollover varies BY TIER inside this one vendor, which is why a
    // provider-level rollover flag cannot work: Free's 125 credits never
    // expire, Standard/Pro/Unlimited forfeit monthly, Max rolls one month, and
    // purchased credits ($0.01 each, 1,000 minimum) never expire. Plan credits
    // are always burned before the purchased wallet.
    plans: [
      { id: "free", label: "Free: $0", price: 0, quota: "125 cr, one-time, never expire", modes: ["subscription"] },
      { id: "standard", label: "Standard: $15/mo · $144/yr", price: 15, priceYr: 144, quota: "625 cr/mo", modes: ["subscription", "pack"] },
      { id: "pro", label: "Pro: $35/mo · $336/yr", price: 35, priceYr: 336, quota: "2,250 cr/mo", modes: ["subscription", "pack"] },
      // Closed to new subscribers 2026-06-01; existing holders migrated to Max
      // on 2026-09-01. Kept as retired so historical subscribers are not erased.
      { id: "unlimited", label: "Unlimited: $95/mo · $912/yr (retired)", price: 95, priceYr: 912, quota: "2,250 cr/mo + Explore Mode",
        availability: "retired", migratesTo: "max", migratesOn: "2026-09-01", modes: ["subscription", "pack"], verifiedOn: "2026-12-09" },
      { id: "max", label: "Max: $95/mo · $912/yr", price: 95, priceYr: 912, quota: "9,500 cr/mo · 1-month rollover", modes: ["subscription", "pack"], verifiedOn: "2026-12-19" },
      { id: "team", label: "Team: $69/seat/mo · $660/yr", price: 69, priceYr: 660, quota: "13,800 pooled cr/mo (2-seat min)", modes: ["subscription", "pack"], verifiedOn: "2026-12-09" },
    ],
  },
  "Midjourney": {
    source: "docs.midjourney.com",
    verifiedOn: "2026-08-10",
    provenance: "official",
    // Metered in Fast GPU TIME, not credits. Annual is a flat 20% discount paid
    // up front. Subscription Fast time dies at the end of each month on BOTH
    // cadences; purchased top-up hours ($4/hr) run 60 days from the purchase
    // date — so buying late in a cycle is the rational move, because the
    // purchase survives the reset that kills the base allowance.
    // Relax Mode (unlimited, slower) covers Standard/Pro/Mega; Basic has none,
    // so on Basic an exhausted allowance is a hard stop, not a slowdown.
    plans: [
      { id: "basic", label: "Basic: $10/mo · $96/yr", price: 10, priceYr: 96, quota: "3.3 Fast hr/mo · no Relax", modes: ["subscription", "pack"] },
      { id: "standard", label: "Standard: $30/mo · $288/yr", price: 30, priceYr: 288, quota: "15 Fast hr/mo · unlimited Relax", modes: ["subscription", "pack"] },
      { id: "pro", label: "Pro: $60/mo · $576/yr", price: 60, priceYr: 576, quota: "30 Fast hr/mo · unlimited Relax", modes: ["subscription", "pack"] },
      { id: "mega", label: "Mega: $120/mo · $1152/yr", price: 120, priceYr: 1152, quota: "60 Fast hr/mo · unlimited Relax", modes: ["subscription", "pack"] },
    ],
  },
  "GitHub": {
    source: "github.com/features/copilot/plans",
    // 2026-12-18: Free, Pro, Pro+ and Max re-read against the plans page and
    // unchanged. Business and Enterprise print no price there ("Contact
    // sales"), so those two rows keep their own earlier date.
    verifiedOn: "2026-12-18",
    provenance: "official",
    // Allowance is denominated in DOLLARS of model usage, drawn down at $0.01
    // per credit. No rollover — the allowance resets monthly and overage
    // settles in arrears, so "you ran out" is not an alarm here, it is the
    // meter starting. Copilot Individual was renamed Pro; Pro+ and Max are new.
    plans: [
      { id: "free", label: "Free: $0", price: 0, quota: "limited chat + agent", modes: ["subscription"] },
      { id: "copilot", label: "Copilot Pro: $10/mo", price: 10, quota: "$15/mo credits", modes: ["subscription", "prepaid"] },
      { id: "business", label: "Copilot Business: $19/mo", price: 19, quota: "$19/mo pooled credits", modes: ["subscription", "prepaid"], provenance: "official", verifiedOn: "2026-12-19" },
      { id: "proPlus", label: "Copilot Pro+: $39/mo", price: 39, quota: "$70/mo credits", modes: ["subscription", "prepaid"] },
      { id: "max", label: "Copilot Max: $100/mo", price: 100, quota: "$200/mo credits", modes: ["subscription", "prepaid"] },
      { id: "enterprise", label: "Copilot Enterprise: $39/user/mo", price: 39, quota: "$39/mo pooled credits", modes: ["subscription", "prepaid"], provenance: "official", verifiedOn: "2026-12-19" },
    ],
  },
  "Mistral": {
    source: "mistral.ai/pricing",
    // 2026-12-19: Free, Pro ($14.99/mo) and Team ($24.99/user/mo, min $50/mo)
    // re-read live and unchanged. Education not printed on main page (kept 2026-08-10).
    verifiedOn: "2026-12-19",
    provenance: "official",
    plans: [
      { id: "free", label: "Free: $0", price: 0, quota: "limited messages/searches", modes: ["subscription"] },
      { id: "api", label: "API / prepaid", metered: true, prepaid: true, modes: ["prepaid"] },
      { id: "pro", label: "Pro: $14.99/mo", price: 14.99, quota: "more messages + web search", modes: ["subscription"] },
      { id: "team", label: "Team: $24.99/user/mo", price: 24.99, quota: "min $50/mo · 30 GB/user", modes: ["subscription"] },
      { id: "education", label: "Education: $5.99/mo", price: 5.99, quota: "verified students, max 12 mo", modes: ["subscription"], verifiedOn: "2026-08-10" },
    ],
  },
  "xAI": {
    source: "x.ai · grok.com/plans · help.x.com",
    verifiedOn: "2026-08-10",
    provenance: "unverified",
    // The `premium`/`premiumplus` rows are X PREMIUM — social-platform tiers
    // that bundle Grok access. They are not Grok subscriptions, which is what
    // this dial actually tracks. Relabelled rather than deleted (they are real
    // products and may be what a user is on), and the SuperGrok tiers appended.
    // x.ai and help.x.com both refused automated reads on 2026-08-10, so the X
    // Premium prices are carried from the previous sweep and NOT reconfirmed.
    // SuperGrok Heavy is deliberately absent: its price is unknown and a
    // guessed number is worse than a missing row.
    plans: [
      { id: "premium", label: "X Premium: $16/mo · $168/yr (incl. Grok)", price: 16, priceYr: 168, modes: ["subscription"] },
      { id: "premiumplus", label: "X Premium+: $22/mo · $228/yr (incl. Grok)", price: 22, priceYr: 228, modes: ["subscription"] },
      { id: "api", label: "API / prepaid", metered: true, prepaid: true, modes: ["prepaid"] },
      { id: "supergrok", label: "SuperGrok: $30/mo", price: 30, quota: "shared weekly pool", modes: ["subscription"] },
      { id: "supergrokplus", label: "SuperGrok Plus: $100/mo", price: 100, quota: "higher shared weekly pool", modes: ["subscription"] },
      // Unified X Subscription tiers bundling Grok (live-verified 2026-12-19 on grok.com/pricing).
      { id: "xPlus", label: "X Sub Plus: $8/mo · $80/yr", name: "X Sub Plus", price: 8, priceYr: 80, quota: "base Grok pool", modes: ["subscription"], provenance: "official", verifiedOn: "2026-12-19" },
      { id: "xPremium", label: "X Sub Premium: $30/mo · $300/yr", name: "X Sub Premium", price: 30, priceYr: 300, quota: "4× Plus Grok pool", modes: ["subscription"], provenance: "official", verifiedOn: "2026-12-19" },
      { id: "xSuper", label: "X Sub Super: $100/mo · $1,000/yr", name: "X Sub Super", price: 100, priceYr: 1000, quota: "15× Plus Grok pool", modes: ["subscription"], provenance: "official", verifiedOn: "2026-12-19" },
      { id: "xUltra", label: "X Sub Ultra: $200/mo · $2,000/yr", name: "X Sub Ultra", price: 200, priceYr: 2000, quota: "50× Plus Grok pool", modes: ["subscription"], provenance: "official", verifiedOn: "2026-12-19" },
    ],
  },
  "fal.ai": {
    source: "fal.ai/pricing",
    // 2026-12-19: pay-as-you-go confirmed live. H100 from $2.49/hr (list $4.50/hr)
    // up to GB200 $5.99/hr (list $9.99/hr).
    verifiedOn: "2026-12-19",
    provenance: "official",
    plans: [
      { id: "free", label: "Free: $0", price: 0, modes: ["subscription"] },
      { id: "api", label: "API / prepaid", metered: true, prepaid: true, modes: ["prepaid"] },
    ],
  },
  "Cursor": {
    source: "grok.com/pricing · docs.grok.com/build/agents-window/models-and-pricing",
    // 2026-12-19: cursor.com/pricing redirects to grok.com/pricing. Grok Build
    // is sold under The X Subscription (Free, Plus $8, Premium $30, Super $100,
    // Ultra $200) with a shared weekly pool. Prior Cursor Pro, Pro+, Ultra, and
    // Teams seats remain active for existing holders as legacy plans.
    verifiedOn: "2026-12-19",
    provenance: "official",
    plans: [
      { id: "free", label: "Free: $0", price: 0, quota: "limited agent requests", modes: ["subscription"] },
      { id: "pro", label: "Pro: $20/mo · $192/yr (legacy)", price: 20, priceYr: 192, quota: "$20/mo model usage", availability: "legacy", modes: ["subscription", "prepaid"] },
      { id: "business", label: "Teams Standard: $40/mo · $384/yr (legacy)", name: "Teams Standard", price: 40, priceYr: 384, availability: "legacy", modes: ["subscription", "prepaid"], provenance: "official", verifiedOn: "2026-12-19" },
      { id: "proPlus", label: "Pro+: $60/mo (legacy)", price: 60, quota: "$70/mo model usage", availability: "legacy", modes: ["subscription", "prepaid"] },
      { id: "ultra", label: "Ultra: $200/mo (legacy)", price: 200, quota: "$400/mo model usage", availability: "legacy", modes: ["subscription", "prepaid"] },
      { id: "businessPremium", label: "Teams Premium: $120/mo · $1,152/yr (legacy)", name: "Teams Premium", price: 120, priceYr: 1152, availability: "legacy", modes: ["subscription", "prepaid"], provenance: "official", verifiedOn: "2026-12-19" },
      // Unified X Subscription tiers (appended 2026-12-19; existing ids kept stable).
      { id: "xPlus", label: "Plus (X Sub): $8/mo", name: "Plus (X Sub)", price: 8, quota: "base shared weekly pool", modes: ["subscription"], provenance: "official", verifiedOn: "2026-12-19" },
      { id: "xPremium", label: "Premium (X Sub): $30/mo", name: "Premium (X Sub)", price: 30, quota: "4× Plus shared weekly pool", modes: ["subscription", "prepaid"], provenance: "official", verifiedOn: "2026-12-19" },
      { id: "xSuper", label: "Super (X Sub): $100/mo", name: "Super (X Sub)", price: 100, quota: "15× Plus shared weekly pool", modes: ["subscription", "prepaid"], provenance: "official", verifiedOn: "2026-12-19" },
      { id: "xUltra", label: "Ultra (X Sub): $200/mo", name: "Ultra (X Sub)", price: 200, quota: "50× Plus shared weekly pool", modes: ["subscription", "prepaid"], provenance: "official", verifiedOn: "2026-12-19" },
    ],
  },
  "Perplexity": {
    source: "perplexity.ai/hub/pricing",
    verifiedOn: "2026-08-10",
    provenance: "official",
    // Limits are published only as "high"/"generous" — no denominator exists,
    // so this is a relative dial, never a gauge with a fabricated total.
    plans: [
      { id: "free", label: "Free: $0", price: 0, modes: ["subscription"] },
      { id: "pro", label: "Pro: $20/mo · $200/yr", price: 20, priceYr: 200, modes: ["subscription"] },
      { id: "api", label: "API / prepaid", metered: true, prepaid: true, modes: ["prepaid"] },
      { id: "max", label: "Max: $200/mo · $2,000/yr", price: 200, priceYr: 2000, quota: "annual is web-app only", modes: ["subscription"] },
    ],
  },
  "DeepSeek": {
    source: "api-docs.deepseek.com",
    // 2026-12-19: pay-as-you-go API pricing page re-read live; no subscription tier.
    verifiedOn: "2026-12-19",
    provenance: "official",
    // Two different products sharing a brand: the consumer chat is permanently
    // free with no paid tier at all, and the API is a separate prepaid
    // developer wallet. Topped-up balance never expires, so nothing here is
    // use-it-or-lose-it — the dial is a balance readout, never a pace ring.
    plans: [
      { id: "free", label: "Free: $0 (consumer chat)", price: 0, quota: "fair-use throttling at peak", modes: ["subscription"] },
      { id: "api", label: "API / prepaid: never expires", metered: true, prepaid: true, modes: ["prepaid"] },
    ],
  },
  "Supabase": {
    source: "supabase.com/pricing",
    // 2026-12-19: Free $0, Pro $25/mo ($10 compute credit), Team $599/mo confirmed live.
    verifiedOn: "2026-12-19",
    provenance: "official",
    // Flat fee + metered overage billed in arrears — mostly NOT a burn-rate
    // shape. The one exception is Pro's $10/mo compute credit: dollar-
    // denominated, monthly, and forfeited if unused ("It cannot be stocked up
    // or saved"). It exactly offsets one Micro instance, and it does not scale
    // with project count — a second project adds $10 in arrears.
    plans: [
      { id: "free", label: "Free: $0", price: 0, quota: "2 projects · pauses after 7 idle days", modes: ["subscription"] },
      { id: "pro", label: "Pro: $25/mo", price: 25, quota: "incl. $10/mo compute credit, no rollover", modes: ["subscription", "prepaid"] },
      { id: "team", label: "Team: $599/mo", price: 599, quota: "incl. $10/mo compute credit", modes: ["subscription"] },
    ],
  },
  "Cloudflare": {
    source: "cloudflare.com/plans",
    // 2026-12-19: Free $0, Pro $25/mo ($20/mo annual = $240/yr), Business $250/mo
    // ($200/mo annual = $2,400/yr) confirmed live.
    verifiedOn: "2026-12-19",
    provenance: "official",
    // COST-ONLY by decision (Sean, 2026-08-10): no consumable allowance exists,
    // so it is tracked for tool-stack spend and gets no gauge.
    // The previous catalog listed $20/$200 — those are the ANNUAL-billing
    // rates, so monthly cost was understated by 25%. Monthly is $25/$250.
    plans: [
      { id: "free", label: "Free: $0", price: 0, modes: ["subscription"] },
      { id: "pro", label: "Pro: $25/mo · $240/yr", price: 25, priceYr: 240, modes: ["subscription"] },
      { id: "business", label: "Business: $250/mo · $2,400/yr", price: 250, priceYr: 2400, modes: ["subscription"] },
    ],
  },

  // --- 2026-08-24 sweep -----------------------------------------------------
  // Each provider below was read off its own pricing page on verifiedOn and then
  // adversarially re-checked against that same page. Any figure the page did not
  // literally print is OMITTED, per this file's rule. Where a vendor publishes
  // only the annual-billing monthly rate, no price is recorded at all and the
  // label says why — a derived number is not an official one.
  "ElevenLabs": {
    source: "elevenlabs.io/pricing",
    verifiedOn: "2026-08-24",
    provenance: "official",
    // Annual is advertised only as a monthly-equivalent ("two months free"), and
    // the two derivations disagree ($18.33 x 12 = 219.96 vs $22 x 10 = 220), so
    // no priceYr is recorded on any row. Enterprise is "Custom pricing" — omitted.
    plans: [
      { id: "free",     label: "Free: $0",          price: 0,   quota: "10,000 credits/mo (no rollover)", modes: ["subscription"] },
      { id: "starter",  label: "Starter: $6/mo",    price: 6,   quota: "30,000 credits/mo",    modes: ["subscription", "prepaid"] },
      { id: "creator",  label: "Creator: $22/mo",   price: 22,  quota: "121,000 credits/mo",   modes: ["subscription", "prepaid"] },
      { id: "pro",      label: "Pro: $99/mo",       price: 99,  quota: "600,000 credits/mo",   modes: ["subscription", "prepaid"] },
      { id: "scale",    label: "Scale: $299/mo",    price: 299, quota: "1,800,000 credits/mo · 3 seats", modes: ["subscription", "prepaid"] },
      { id: "business", label: "Business: $990/mo", price: 990, quota: "6,000,000 credits/mo · 10 seats", modes: ["subscription", "prepaid"] },
    ],
  },
  "Suno": {
    source: "suno.com/pricing",
    // 2026-12-19: Free ($0, 50 credits/day), Pro ($10/mo, $8/mo billed $96/yr),
    // and Premier ($30/mo, $24/mo billed $288/yr) confirmed live. Platinum keeps
    // its 2026-12-09 stamp (not printed in initial render).
    verifiedOn: "2026-12-19",
    provenance: "official",
    plans: [
      { id: "free",    label: "Free: $0 · 50 credits/day",      price: 0,   quota: "50 credits/day, no commercial use", modes: ["subscription"] },
      { id: "pro",     label: "Pro: $10/mo · $96/yr",           price: 10,  priceYr: 96,   quota: "2,500 credits/mo", modes: ["subscription", "prepaid"], verifiedOn: "2026-12-19" },
      { id: "premier", label: "Premier: $30/mo · $288/yr",      price: 30,  priceYr: 288,  quota: "10,000 credits/mo", modes: ["subscription", "prepaid"], verifiedOn: "2026-12-19" },
      { id: "platinum", label: "Platinum: $120/mo · $1,200/yr", price: 120, priceYr: 1200, quota: "120 downloadable songs/mo", modes: ["subscription", "prepaid"], verifiedOn: "2026-12-09" },
    ],
  },
  "Luma": {
    source: "lumalabs.ai/pricing",
    // 2026-12-19: Plus ($30/$300), Pro ($90/$900) and Ultra ($300/$3,000) confirmed live.
    verifiedOn: "2026-12-19",
    provenance: "official",
    plans: [
      { id: "plus",  label: "Plus: $30/mo · $300/yr",    price: 30,  priceYr: 300,  quota: "10,000 credits/mo",  modes: ["subscription", "prepaid"] },
      { id: "pro",   label: "Pro: $90/mo · $900/yr",     price: 90,  priceYr: 900,  quota: "40,000 credits/mo",  modes: ["subscription", "prepaid"] },
      { id: "ultra", label: "Ultra: $300/mo · $3000/yr", price: 300, priceYr: 3000, quota: "150,000 credits/mo", modes: ["subscription", "prepaid"] },
    ],
  },
  "Recraft": {
    source: "recraft.ai/docs/plans-and-billing/paid-plans",
    verifiedOn: "2026-08-24",
    provenance: "official",
    // The free tier was dropped in review: the cited page prices paid plans only.
    plans: [
      { id: "basic",      label: "Basic: $12/mo · $120/yr", price: 12,  priceYr: 120, quota: "1,000 credits/mo",  modes: ["subscription", "prepaid"] },
      { id: "pro-2000",   label: "Pro: $20/mo · 2,000", name: "Pro 2K",     price: 20,  quota: "2,000 credits/mo",  modes: ["subscription", "prepaid"] },
      { id: "pro-4000",   label: "Pro: $40/mo · 4,000", name: "Pro 4K",     price: 40,  quota: "4,000 credits/mo",  modes: ["subscription", "prepaid"] },
      { id: "pro-8000",   label: "Pro: $80/mo · 8,000", name: "Pro 8K",     price: 80,  quota: "8,000 credits/mo",  modes: ["subscription", "prepaid"] },
      { id: "pro-16000",  label: "Pro: $160/mo · 16,000", name: "Pro 16K",   price: 160, quota: "16,000 credits/mo", modes: ["subscription", "prepaid"] },
      { id: "teams",      label: "Teams: $22/user/mo · $216/yr", name: "Teams", price: 22, priceYr: 216, quota: "shared styles + admin", modes: ["subscription", "prepaid"], verifiedOn: "2026-12-09" },
    ],
  },
  "Descript": {
    source: "descript.com/pricing",
    // 2026-12-19: Hobbyist ($24/$16 annual), Creator ($35/$24 annual) and
    // Business ($65/$50 annual) confirmed live.
    verifiedOn: "2026-12-19",
    provenance: "official",
    // Two independent monthly quotas per tier: media minutes and AI credits.
    plans: [
      { id: "free",       label: "Free: $0",           price: 0,  quota: "60 media min/mo · 100 AI credits (one-time)", modes: ["subscription"] },
      { id: "hobbyist",   label: "Hobbyist: $24/mo · $192/yr",   price: 24, priceYr: 192, quota: "600 media min/mo · 400 AI credits/mo",  modes: ["subscription", "prepaid"], verifiedOn: "2026-12-19" },
      { id: "creator",    label: "Creator: $35/mo · $288/yr",    price: 35, priceYr: 288, quota: "1,800 media min/mo · 800 AI credits/mo", modes: ["subscription", "prepaid"], verifiedOn: "2026-12-19" },
      { id: "business",   label: "Business: $65/mo · $600/yr",   price: 65, priceYr: 600, quota: "2,400 media min/mo · 1,500 AI credits/mo", modes: ["subscription", "prepaid"], verifiedOn: "2026-12-19" },
      { id: "enterprise", label: "Enterprise: custom", quota: "sized to the team; no published price", priceUnpublished: true, modes: ["subscription"] },
    ],
  },
  "Replit": {
    source: "replit.com/pricing",
    // 2026-12-19: Core ($20/mo, $18/mo billed annually = $216/yr) and Pro
    // ($100/mo, $90/mo billed annually = $1,080/yr) confirmed live. Starter
    // keeps its 2026-08-24 stamp (not printed on initial render).
    verifiedOn: "2026-12-19",
    provenance: "official",
    plans: [
      { id: "starter", label: "Starter: $0",     price: 0,   quota: "free daily agent credits · 1 live project", modes: ["subscription"], verifiedOn: "2026-08-24" },
      { id: "core",    label: "Core: $20/mo · $216/yr",    price: 20,  priceYr: 216,  quota: "$20/mo agent credits", modes: ["subscription", "prepaid"], verifiedOn: "2026-12-19" },
      { id: "pro",     label: "Pro: $100/mo · $1,080/yr",  price: 100, priceYr: 1080, quota: "$100/mo pooled credits (2-mo rollover)", modes: ["subscription", "prepaid"], verifiedOn: "2026-12-19" },
    ],
  },
  "Cognition": {
    // windsurf.com/pricing permanently redirects (308) to devin.ai/pricing —
    // Cognition consolidated the brands into Devin Desktop. Verified live
    // 2026-12-19: Pro refreshes daily and weekly, Max refreshes weekly, and
    // Teams is a flat $80/month for up to 100 members on shared on-demand credits.
    source: "devin.ai/pricing",
    verifiedOn: "2026-12-19",
    provenance: "official",
    plans: [
      { id: "free",  label: "Free: $0",       price: 0,   quota: "light agent quota", modes: ["subscription"] },
      { id: "pro",   label: "Pro: $20/mo",    price: 20,  quota: "daily + weekly quota · frontier models", modes: ["subscription", "prepaid"] },
      { id: "max",   label: "Max: $200/mo",   price: 200, quota: "weekly quota · significantly higher limits", modes: ["subscription", "prepaid"] },
      { id: "teams", label: "Teams: $80/mo (up to 100 members)", price: 80, quota: "shared on-demand credits · up to 100 members", modes: ["subscription"] },
    ],
  },
  "Vercel": {
    source: "v0.app/pricing",
    // 2026-12-19: Free ($0, 7 msg/day), Plus ($30/user/mo, $30 credits + $2 daily)
    // and Business ($100/user/mo, $30 credits + training opt-out) confirmed live.
    // Premium ($20/mo) is sunsetted per v0.app/docs/pricing.
    verifiedOn: "2026-12-19",
    provenance: "official",
    plans: [
      { id: "free",     label: "Free: $0",             price: 0,   quota: "$5 included credits/mo · 7 messages/day", modes: ["subscription"] },
      { id: "plus",     label: "Plus: $30/user/mo",    price: 30,  quota: "$30 included credits/mo + $2 daily login per user", modes: ["subscription", "prepaid"] },
      { id: "business", label: "Business: $100/user/mo", price: 100, quota: "$30 included credits/mo + $2 daily login per user · training opt-out", modes: ["subscription", "prepaid"] },
    ],
  },
};

// tool_catalog.provider carries the legal/corporate name in a couple of spots
// while CATALOG is keyed by the brand a plan is actually sold under (TT-055:
// cursor's row is seeded 'Anysphere', but cursor.com sells "Cursor Pro", not
// "Anysphere Pro" — CATALOG follows the pricing page). Fixed here, at the one
// place every lookup already funnels through, rather than in the seed data —
// changing the DB value would rewrite subscriptions.provider on every existing
// Cursor row for a name nothing else in the app displays.
const PROVIDER_ALIASES = { Anysphere: "Cursor" };
const catalogKey = (provider) => PROVIDER_ALIASES[provider] ?? provider;

// The dropdown options for a provider — the shape the Settings <select> consumes
// ({ label, price?, metered? }). Empty array for a provider the catalog does
// not carry at all.
export function planOptions(provider) {
  return CATALOG[catalogKey(provider)]?.plans ?? [];
}

// Which dated snapshot a provider's prices came from — what `subscriptions
// .catalog_as_of` records, so a later refresh can tell "stale" from
// "deliberately different". Falls back to the sweep date for a provider the
// catalog does not carry. A plan that carries its own verifiedOn was confirmed
// on a different day from the rest of its provider, so given the plan's id the
// date is that plan's (the same one planMeta shows beside the price).
export function catalogAsOf(provider, planId = null) {
  const entry = CATALOG[catalogKey(provider)];
  const plan = planId ? entry?.plans?.find((p) => p.id === planId) : null;
  return plan?.verifiedOn ?? entry?.verifiedOn ?? CATALOG_AS_OF;
}

// Resolved provenance for one plan: the plan's own override, else the
// provider's sweep. Callers should always go through this rather than reading
// `plan.provenance` directly, which is only set on exceptions.
export function planMeta(provider, plan) {
  const entry = CATALOG[catalogKey(provider)];
  if (!entry || !plan) return null;
  return {
    verifiedOn: plan.verifiedOn ?? entry.verifiedOn ?? CATALOG_AS_OF,
    provenance: plan.provenance ?? entry.provenance ?? "unverified",
    availability: plan.availability ?? "open",
    migratesTo: plan.migratesTo ?? null,
    migratesOn: plan.migratesOn ?? null,
    source: entry.source ?? null,
  };
}

// Plans a user can still buy — legacy/retired rows stay in CATALOG so an
// existing subscriber is never erased, but they do not belong in a picker.
export function purchasablePlans(provider) {
  return planOptions(provider).filter((p) => (p.availability ?? "open") === "open");
}

// Resolve a saved plan selection back to a catalog row.
//
// The original key was `planIdx`, a raw array index — which silently remaps to a
// different plan the moment a tier is inserted upstream (exactly what the
// 2026-08-10 catalog corrections did). Prefer the stable id, then the stored
// label, and only fall back to the index for selections saved before ids were
// written. Returns null when nothing matches.
export function resolvePlan(plans, conf) {
  if (!plans?.length || !conf) return null;
  if (conf.planId != null) {
    const byId = plans.find((p) => p.id === conf.planId);
    if (byId) return byId;
  }
  if (conf.label) {
    const byLabel = plans.find((p) => p.label === conf.label);
    if (byLabel) return byLabel;
    // Normalize legacy " \u2014 " separator to ": " so older saved labels still match.
    const norm = String(conf.label).replace(/ \u2014 /g, ": ");
    if (norm !== conf.label) {
      const byNorm = plans.find((p) => p.label === norm || p.label.replace(/ \(legacy\)$/, "") === norm);
      if (byNorm) return byNorm;
    }
    // Rows written since TT-093 store the plan's NAME ("Pro 20×"), not the
    // price-list label ("Pro: $200/mo · 20× Plus"). Both resolve, so a row
    // saved before the change keeps working and one saved after finds itself.
    const byName = plans.find((p) => planDisplayName(p) === String(conf.label).trim());
    if (byName) return byName;
  }
  if (conf.planIdx != null && conf.planIdx !== "") {
    return plans[conf.planIdx] ?? null;
  }
  return null;
}

// The tier half of a catalog label: everything before the price. Labels are
// `Tier — $price…` ("Pro — $20/mo · $192/yr" -> "Pro"); a label with no price
// at all ("API / prepaid") is already just the tier.
export function planTier(label) {
  const s = String(label ?? "").trim();
  if (!s) return "";
  const colon = s.indexOf(": ");
  const dash = s.indexOf(" \u2014 ");
  const cuts = [colon, dash].filter((i) => i !== -1);
  if (!cuts.length) return s;
  return s.slice(0, Math.min(...cuts)).trim();
}

// What a plan is CALLED, with no money in it.
//
// `label` is price-list text — "Pro — $200/mo · 20× Plus" — because it has to
// read correctly in a bare <option> with nothing beside it. That made the price
// part of the plan's identity, so it then appeared again next to the price
// field and a third time in plan history. A plan has a name; what it costs is
// a separate fact about it (TT-093).
//
// Most names derive by cutting the label at the em dash. `name` overrides that
// for the tiers where the derived name would collide: OpenAI Pro 5×/20×,
// Google AI Ultra 5×/20×, and Recraft's four Pro credit tiers, all of which
// differ only by price and volume.
export function planDisplayName(plan) {
  if (!plan) return "";
  return String(plan.name ?? planTier(plan.label) ?? "").trim();
}

// Which name is the brand: usually the provider, but not always. `provider` is
// who bills you, and for most tools that is also who makes the thing — Cursor,
// Runway, Mistral. It is NOT for a third-party model sold through someone
// else's platform: fal.ai bills for Kling, so the provider names the host and
// the product name survives only in tool_catalog.name.
//
// The test is whether the provider shows up in the tool's own name once the
// "(via …)" aside is stripped. "DeepSeek API" contains DeepSeek, so DeepSeek is
// the brand; "Kling" does not contain fal.ai, so Kling is.
const PLATFORM_PROVIDERS = new Set(["Google"]);

function brandFor(provider, toolName) {
  const vendor = catalogKey(String(provider ?? "").trim());
  if (PLATFORM_PROVIDERS.has(vendor)) return vendor;
  const tool = String(toolName ?? "").replace(/\s*\([^)]*\)/g, "").trim();
  if (!tool) return vendor;
  if (!vendor) return tool;
  return contains(tool, vendor) ? vendor : tool;
}

// Whole-word, case-insensitive, and safe for a vendor with punctuation in it
// (fal.ai's dot would otherwise match any character).
function contains(haystack, needle) {
  const esc = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|\\W)${esc}($|\\W)`, "i").test(haystack);
}

// The default the onboarding form puts in "Plan name" — brand + tier, which is
// the shape the live rows already hold ("ChatGPT Pro (5× Plus)", "Google AI Pro
// (5TB)"). Pass the tool's catalog name as the third argument; without it the
// provider is assumed to be the brand, which is right for most vendors and
// wrong for a hosted one.
//
// The brand is dropped when the tier already carries it, so nothing stutters:
// GitHub's "Copilot Pro" becomes "GitHub Copilot Pro", not "GitHub Copilot
// Copilot Pro".
//
// A default, not a rule: the field stays free text because no derivation gets
// every vendor right, and a guessed plan name is the kind of fabrication this
// project forbids.
export function defaultPlanName(provider, plan, toolName) {
  const tier = typeof plan === "string" ? planTier(plan) : planDisplayName(plan);
  const brand = brandFor(provider, toolName);
  if (!tier) return brand;
  if (!brand) return tier;
  if (contains(tier, brand)) return tier;
  return `${brand} ${tier}`;
}
