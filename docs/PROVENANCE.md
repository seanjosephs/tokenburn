# Where the numbers come from

Two different kinds of number appear in Tokenburn, and they are sourced
differently. Confusing them is how a tracker starts lying to you.

1. **Readings** — how much of a pool is left right now. Measured on your
   machine, from your own accounts.
2. **Catalog terms** — what a plan is called and what it costs. Research,
   carried in the code, stamped with the date it was checked.

Neither is ever invented. A number that could not be confirmed is left out or
flagged, never guessed.

---

## 1. Readings: the confidence ladder

Every reading records *how* it was obtained, and the dial shows the best fresh
one it has. The ranking, highest first:

| Confidence | Means | Example |
|---|---|---|
| `measured` | the provider's own number, read from an interface that reports it | the `claude` CLI's `get_usage` control request |
| `scraped` | read off a page you are logged into, in your own browser | the Gemini usage page, the Google Flow credits counter |
| `reconstructed` | derived from local evidence, calibrated, and known to drift | Claude's usage rebuilt from local transcript files |
| `manual` | you typed it | a HeyGen balance, any custom tool |

Selection rule: **the highest-confidence fresh reading wins**; newest breaks a
tie within a rank. If everything is stale, the latest one wins and the dial is
marked stale rather than quietly presented as current.

Two things about staleness that are easy to misread:

- **Stale is tool-level, and it means "nobody checked lately", not "no activity
  lately".** An idle 5-hour window between sessions does not flag a tool whose
  weekly feed is still heartbeating.
- **Manual entries never rot.** You typed a number; nothing has happened since
  to make it less true, and there is no pipeline that stopped running. A dial
  you feed by hand stays live until you change it.

An expired window is never *assumed* to have reset. The dial shows the last
real reading, dimmed and dated, because nothing measured the reset.

### Per-tool sources

The README's **What feeds each dial** table is the current, authoritative list —
which tool is read how, whether it needs a key of yours, and whether that
reader is shipped, wired-but-unconfirmed, or merely planned. It is kept current
with the code; this document is about the method, not the roster.

Three phrases in that table carry specific meanings:

- **"works today"** — shipped, and a reading from the real source has been seen.
- **"wired; awaiting first light"** — the scraper, the parser and the tests
  exist, but no reading from the real logged-in page has been confirmed. Treat
  the dial as dark until it isn't.
- **"planned"** — the preset exists so you can track the cost and type the
  balance in. No shipped code reads that source. You do not have to wait:
  [CONNECTOR-CONTRACT.md](CONNECTOR-CONTRACT.md) and the
  [prompts](../prompts/README.md) let you wire it yourself.

---

## 2. Catalog terms: plans and prices

Plan names and prices live in `dashboard/src/catalog.js` — a plain module, not a
table, so staleness is visible in the diff and a correction ships with a
release rather than mutating underneath you.

At the revision this release was cut from: **25 providers, 123 plans.**

Provenance is per row, not per file, because a single file-level "as of" date
cannot say which entries drifted. A sweep on 2026-08-10 found about 6 of 17
providers had moved within a month while the rest were still correct — hence
the per-row stamp.

| Field | Says |
|---|---|
| `verifiedOn` | the date this entry was last checked |
| `provenance` | how it was checked (below) |
| `availability` | `open` (buyable), `legacy` (holdable, closed to new subscribers), `retired` |

`provenance` takes three values:

- **`official`** — read off the vendor's own pricing page on `verifiedOn`.
  24 of 25 providers.
- **`account`** — observed in a real logged-in account. True for that account,
  not necessarily a published term.
- **`unverified`** — carried from an earlier sweep and *not* reconfirmed. Shown,
  flagged, never asserted. 1 of 25 providers.

Current stamps: refreshed on 2026-12-09 across drifted tiers (OpenAI Pro 500,
Anthropic Ultra / Max 20x, Google AI Pro annual, Runway Unlimited retired,
OpusClip annual, GitHub Copilot Business/Enterprise, Cursor Teams, Suno,
Recraft, Descript, Replit, and xAI unified X Subscription tiers).

Re-read on 2026-12-18 against the vendor's own page, with no price changed:
Anthropic (all rows) and GitHub Copilot (Free, Pro, Pro+, Max).

Re-read live on 2026-12-19 from macOS across the remaining 23 providers: 19
returned HTTP 200 first-party pricing pages (OpenAI, Google, HeyGen, Opus,
OpusClip, Runway, GitHub Business/Enterprise docs, Mistral, Grok/X Subscription,
fal.ai, Cursor legacy + X Subscription, Perplexity landing page, DeepSeek,
Supabase, Cloudflare, Suno, Luma, Descript, Replit, Cognition/Devin Desktop,
and Vercel v0). Cursor's prior plans were marked `legacy` and the four unified
X Subscription tiers were appended; Devin Desktop Teams was updated to flat
$80/mo. Four providers remained unreadable without a browser challenge or JS
rendering (Midjourney 403, x.ai / help.x.com 403, ElevenLabs challenge marker,
Recraft JS-only) and keep their prior `verifiedOn` stamps.

**A plan missing from a pricing page is evidence about availability, never about
existence.** A plan you still hold and still pay for is real whether or not the
vendor still sells it — which is why `availability` is a separate field rather
than a deletion.

The underlying research and sourcing:
[provider-billing-matrix.md](provider-billing-matrix.md) (the six tracked
services) and
[provider-billing-matrix-expanded.md](provider-billing-matrix-expanded.md)
(eleven more).

### These are defaults, not assertions about you

The catalog seeds the plan picker. **What you actually pay always wins** — type
your real price and the ledger uses it. Tokenburn compares your charge against
the catalog to tell you when they disagree; it never overwrites you with the
catalog's number, and it never fabricates a price for a plan it could not
confirm.

---

## 3. What is not a source

- **No telemetry, no analytics, no phone-home.** The dashboard's React,
  Tailwind and fonts are all vendored and served from your own
  machine, so a running dashboard makes no third-party requests at all. It works
  offline.
- **No provider APIs are called on your behalf without your key.** The
  key-based pollers are opt-in and their keys stay on your machine.
- **`service_role` is never used and never asked for.** It appears nowhere in
  this project.
- **The extension is capture-only.** It reads what the page you visited already
  displays and writes it to your store. It sends nothing anywhere else.
