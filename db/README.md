# Tokenburn: the database

The PostgreSQL schema behind the live AI burn-rate dashboard, applied to the
store on your own machine by `local/src/db.mjs`. Rebuilt from a
single-balance model into a **tool → buckets → readings** model after research
into how each provider's usage is actually readable. See the [root
README](../README.md) for install/usage, and
[docs/PROVENANCE.md](../docs/PROVENANCE.md) for how each provider's numbers are
sourced and graded.

## Migrations (applied in order)

| File | Creates |
|------|---------|
| `..._foundation.sql` | enums; `tool_catalog` + `catalog_bucket_templates` (presets); `tools`, `limit_buckets`, `ingestion_sources`, `readings`, `transactions`, `projects`; keys + indexes |
| `..._logic.sql` | `updated_at`; `next_fixed_reset()`; `instantiate_tool()` (spawn a tracked tool + buckets + sources from a catalog preset) |
| `..._views.sql` | `bucket_status` (the dial feed), `tool_status`, `project_breakdown` |
| `..._realtime_security.sql` | realtime publication + replica identity; RLS (shared catalog is read-only; user data is owner-scoped) |
| `..._value.sql` | `tool_settings` (monthly cost / hourly value / push-it tuning), `outputs` + `output_status` (tagged generations), `output_summary` view: the value-report data |
| `..._hardening.sql` | `user_id` NOT NULL (backfilled); natural keys on tools/buckets/templates; `low_balance_threshold` for prepaid wallets; `next_fixed_reset()` drift fix; `bucket_status` expired-window + staleness fixes |
| `..._burn.sql` | `reading_deltas` (per-reading consumption from snapshot differencing) + `daily_burn` (Central-day rollup); the burn-history feed |
| `..._confidence.sql` | `confidence_rank()`; `bucket_status` reading selection becomes confidence-aware within the freshness horizon (two sources can now feed the same bucket) |
| `..._flow_snapshot.sql` | `google-flow::monthly credits` flips `event` → `snapshot` (catalog template **and** already-instantiated buckets + their source locators); the extension's scraped counter is ground truth and now drives the dial; click-events stay a possible supplement |
| `..._cycle_waste.sql` | `cycle_waste` (one row per completed reset cycle of a renewing bucket: closing utilization + how much expired unused) + `cycle_waste_summary` (per-tool rollup); the automated Value-page feed |
| `..._pipeline_staleness.sql` | `bucket_status` freshness/staleness keys on the reading's `created_at` (pipeline delivery) instead of `measured_at` (source activity); a dormant-but-checked tool no longer reads stale |
| `..._tool_level_staleness.sql` | tool-level freshness fields so a single live bucket can keep the tool from reading wholly stale |
| `..._activity.sql` | `activity` per tool/day: sessions, turns, active minutes, projects: the Value tab's engagement receipts |
| `..._fable_weekly_cap.sql` | Fable's Claude weekly cap bucket and ingestion source |
| `..._claude_stale_horizon.sql` | Claude browser-extension cadence raised to match hourly wake behavior |
| `..._consolidate_codex.sql` | local migration for catalog consolidation of Codex into ChatGPT; review before applying remotely |
| `..._token_usage.sql` | `token_usage` per tool/day or snapshot: imported token-volume receipts from first-party hover/export screens |
| `..._chatgpt_display_name.sql` | Codex merges into ChatGPT as the one OpenAI display name (buckets and readings moved, not dropped); `codex` stays an internal source key |
| `..._gemini_flow_stale_horizon.sql` | Gemini + Flow cadences raised to match the extension's hourly wake, as migration 15 did for Claude |
| `..._claude_usage_credits.sql` | `claude-code::usage credits`: the overage-credit pool the claude.ai usage panel reports, previously scraped and discarded |
| `..._subscriptions.sql` | The economics layer: `subscriptions` + `subscription_tools`, so a charge shared by two tools is stored once. Replaces `tool_settings.monthly_cost` as the source of truth |
| `..._credit_grants.sql` | `credit_grants` (dated top-ups, each with its own expiry and rollover) + `overage_charges` (usage billed in arrears); adds `minutes` to `usage_unit` |
| `..._plan_corrections.sql` | Two backfilled values corrected against what the provider actually charges |
| `..._renewal_reviews.sql` | `renewal_reviews`: a 7-day and a 1-day review raised before each renewal, derived from `subscriptions.billing_anchor` |
| `..._heygen_terms_claude_credits_labels.sql` | HeyGen's real terms, Claude's missing credit pool, and subscription labels a human can tell apart |
| `..._fable_weekly_cap_backfill.sql` | Migration 14's Fable bucket actually created: the template had landed, the bucket had not |
| `..._claude_credit_purchases.sql` | Imports the legacy menu-bar-app credit ledger into `credit_grants` (reconciled one-for-one, so True Cost never double-counts) |
| `..._credit_grant_amounts.sql` | Those top-ups bought more credit than they cost; amount and cost separate |
| `..._last_known_reading.sql` | `bucket_status` also publishes `reading_expired` / `last_used_percent` / `last_remaining`, so a rolled-over window can show its last real reading dimmed instead of a blank |
| `..._honest_visit_fed_cadence.sql` | A declared cadence is a promise the source can keep: visit-fed buckets stop claiming a 5-minute clock |
| `..._renewal_decision_upgrade.sql` | `upgrade` joins keep / downgrade / cancel / undecided |
| `..._subscription_periods.sql` | `subscription_periods` + the sync trigger: plan history, so an edit stops rewriting what past months cost |
| `..._onboard_subscription.sql` | `onboard_subscription()`: a catalog tool **and** its charge in one transaction |
| `..._update_subscription_plan.sql` | `update_subscription_plan()`: `subscriptions` and every linked `tools.plan` in one transaction |
| `..._subscription_period_trigger_path.sql` | The period trigger gets its own stable table-resolution context, so a search-path-empty RPC records history identically |
| `..._attach_subscription_to_tools.sql` | `attach_subscription_to_tools()`: the recovery path for a tool that already exists without a charge |
| `..._flat_lookup_views.sql` | `bucket_slugs`: the tool → catalog-slug join in SQL, so clients need no PostgREST resource embedding. **INNER JOINs `tool_catalog`, which is why a custom tool is unaddressable by the helper and the extension** |
| `..._true_cost_corrections.sql` | An INSERT trigger opens the `initial` period (a BEFORE UPDATE trigger never fired on insert), plus the cost-in-window corrections |
| `..._zero_is_not_free.sql` | No cost recorded returns null, not 0: 0 means genuinely free |
| `..._catalog_expansion.sql` | Twelve more presets (ElevenLabs, Suno, Luma, Recraft, Descript, Midjourney, OpusClip, Supabase, Cloudflare, Replit, Windsurf, v0), quotas read off each vendor's own page and left null where the page didn't state one: catalog reaches 26 |
| `..._rollover_never_negative.sql` | A rollover balance above one month's grant reads 0% consumed, never negative |
| `..._heygen_rollover_pool.sql` | HeyGen's two pools modeled separately: the monthly grant and the balance that carries |
| `..._removal_semantics.sql` | `cancel_subscription()` + `retire_tool()`: soft removal for anything carrying cost; the keep-last-period guard now checks coverage, so deleting a middle period can't leave a hole |
| `..._custom_onboarding.sql` | `onboard_custom_subscription()`: a tool that is **not** in the catalog, plus `tools_user_custom_name_key` |
| `..._heygen_single_credit_number.sql` | Collapses HeyGen back to one combined `credits` bucket and retires the duplicate monthly/rollover split |
| `..._bucket_status_rollover_periods.sql` | Updates `bucket_status` for rollover periods and `manual` entries never going stale |
| `..._purchasable.sql` | Adds `purchasable` flag so **Add Credits** only appears for top-up-able pools |
| `..._bucket_template_reconciliation.sql` | Reconciles catalog templates with live bucket metadata |
| `..._reactivate_subscription.sql` | `reactivate_subscription()`: reopens a canceled charge with a lawful `reactivation` gap |
| `..._usd_overflow_wallets.sql` | Marks ChatGPT `usage credits` as an overflow wallet (counts burn, not funding purchases) |
| `..._notification_lifecycle.sql` | `renewal_reviews.notified_at`, `mark_review_notified()`, and `strip_alerts` view |
| `..._restate_plan.sql` | `restate_subscription_plan()`, `settle_pending_plan_changes()`, and `p_effective_on` on `update_subscription_plan()` |
| `..._retire_chatgpt_windows.sql` | Retires ChatGPT's unused 5-hour and 3-hour windows (OpenAI reports weekly only) |
| `..._ultra_placement.sql` | `ultra_placement` table + `set_ultra_placement()` RPC for in-place Ultra layout editing |
| `..._retire_claude_usage_credits.sql` | Retires Claude Code's `usage credits` wallet (history preserved) |
| `..._retire_orphaned_renewal_reviews.sql` | Dismisses orphaned renewal reviews on canceled or anchorless subscriptions |
| `..._cadence_from_catalog.sql` | Syncs declared bucket cadences from catalog templates |
| `..._agent_opus_recurring_credits.sql` | Aligns Agent Opus to one `recurring credits` bucket |
| `..._claude_code_is_helper_fed.sql` | Marks Claude Code buckets as helper-fed (`api_endpoint` via `claude` CLI `get_usage`) |
| `..._cancel_and_lifecycle_consistency.sql` | Keeps cancel/reactivate/retire state and pending renewal reviews consistent |
| `..._multi_claude_codex_credits_and_resets.sql` | Adds `claude-enterprise` and `antigravity` presets (**28** total), plus `codex credits`, `reset credits`, and `extra allowance` templates |
| `..._declared_feeds_match_readers.sql` | Aligns declared feed methods with shipped readers (`claude` reset credits manual; Antigravity Partner models rolling 7-day) |
| `..._source_observations.sql` | `source_observations` + `record_observations()`, `track_observation()`, `set_observation_status()` (**Also reported** + bind by `bucket_id`) |
| `..._page_recipes.sql` | `page_recipes` + `save_page_recipe()`, `mark_page_recipe_run()` (**Capture this page** saved pages and opt-in refresh timers) |
| `..._renewal_and_credit_fixes.sql` | Six renewal and credit rollover/expiry fixes |
| `..._monthly_pool_billing_anchor.sql` | Aligns monthly pool reset dates with the subscription billing anchor |
| `..._sync_stale_plan_labels.sql` | Repairs stale Google plan labels in-place (`edit_intent = 'correction'`) and aligns linked `tools.plan` |

67 files, applied in filename order. The store (`local/src/db.mjs`) applies them
at startup and tracks what it has seen in `tokenburn_schema_version`, keyed by
filename.

## Seeding

- **`seed.sql`**: the shared preset catalog +
  bucket templates ONLY (14 presets here, with migration 40 adding 12 more and
  migration 61 adding `claude-enterprise` and `antigravity` for **28** in a
  fully migrated store). Idempotent (`on conflict do nothing`); safe to re-run.
  Contains no personal data. The local store tracks it under its own sentinel in
  `tokenburn_schema_version` rather than by "is `tool_catalog` empty", because
  later migrations add catalog rows and emptiness stopped being a reliable
  signal.
- **`examples/demo-stack.sql`**: optional genericized sample stack (fake
  balances, sample projects) that exercises every feed path. Quit Tokenburn and
  apply it with `node local/src/run-sql.mjs db/examples/demo-stack.sql`;
  `user_id` fills itself from `auth.uid()`, a constant on the local store.
- **`seed.personal.sql`**: gitignored; your real stack for database rebuilds,
  applied the same way.

## The model

```
tool_catalog ──(preset)──> tools ──< limit_buckets ──< ingestion_sources
      (or nothing at all:     │            │                (how to read it)
       a custom tool has      │            ├──< readings      (time-series state)
       catalog_id NULL)       │            ├──< credit_grants (dated top-ups)
                              │            └──< transactions  (event feed)
                              ├──1 tool_settings  (hourly value, push-it tuning;
                              │                    its monthly_cost column still
                              │                    exists but subscriptions is
                              │                    the source of truth since 21)
                              ├──< outputs        (tagged generations → value report)
                              ├──< activity       (engagement receipts)
                              ├──< token_usage    (token-volume receipts)
                              └──< subscription_tools >── subscriptions
                                    (a shared charge         │
                                      is stored once)         ├──< subscription_periods
                                                              │      (plan history)
                                                              ├──< overage_charges
                                                              └──< renewal_reviews
source_observations (63) ── unmapped CLI/API/page fields ("Also reported")
page_recipes (64)        ── saved Capture this page addresses & timers
ultra_placement (54)     ── saved Stage / Rail / Hidden layout for Ultra
strip_alerts (51, view)  ── overflow + renewal flags for the menu-bar strip
```

Key RPCs:

| RPC | For | Migration |
|---|---|---|
| `instantiate_tool(p_slug, p_plan)` | a catalog preset, tool + buckets only | 2, revised in 6 |
| `onboard_subscription(...)` | a catalog preset **and** its charge | 33 |
| `onboard_tool_on_subscription(...)` | attach a bundled preset (e.g. Antigravity, Flow) to an existing subscription | 36/61 |
| `onboard_custom_subscription(...)` | a platform with **no** catalog entry: tool + one bucket + manual source + charge | 44 |
| `attach_subscription_to_tools(...)` | recovery path for a tool that exists without a charge | 36 |
| `update_subscription_plan(...)` | atomic plan edit across `subscriptions` and linked `tools.plan` (with `p_effective_on` since 52) | 34, 52 |
| `restate_subscription_plan(...)` | apply or schedule a downgrade/upgrade after a renewal decision | 52 |
| `cancel_subscription(...)` / `reactivate_subscription(...)` | soft-end or reopen a charge (lawful gap) | 43, 49, 60 |
| `retire_tool(...)` / `reactivate_tool(...)` | deactivate or restore one tool on a shared subscription | 43, 60 |
| `record_observations(...)` / `track_observation(...)` / `set_observation_status(...)` | store unmapped fields and bind one directly by `bucket_id` | 63 |
| `save_page_recipe(...)` / `mark_page_recipe_run(...)` | save a Capture this page target and record refresh outcomes | 64 |
| `set_ultra_placement(...)` | save Ultra's in-place Stage / Rail / Hidden layout | 54 |
| `mark_review_notified(...)` | record that macOS accepted a renewal notification | 51 |

- **`tool_catalog` / `catalog_bucket_templates`**: the pick-list you "select
  from." Each preset knows its provider, its bucket structure, and how it's read.
  Templates are unique per `(catalog_id, label)`.
- **`tools`**: a tool you're actively tracking (an instance of a preset, or
  custom). Unique per `(user_id, catalog_id, name)`: a double
  `instantiate_tool()` (which copies the catalog name) errors instead of silently
  splitting your readings across duplicate dials; a deliberate second account of
  the same product just needs a distinct name. That key never covered a **custom**
  tool, because `catalog_id` is null there and Postgres unique indexes treat NULLs
  as distinct: two custom tools with the same name both inserted, and the
  dashboard groups rollups by display name, so the result was a doubled dial
  rather than an error. Migration 44 adds the partial index that does cover them:
  `tools_user_custom_name_key on tools (user_id, lower(name)) where catalog_id is
  null`. A tool with `catalog_id IS NULL` is invisible to `bucket_slugs`
  (see below), so built-in CLI/API readers cannot address it by slug, but
  **Capture this page + Track** (migrations 63 and 64) binds directly by
  `bucket_id` and feeds it like any other bucket.
- **`limit_buckets`**: the core. A tool has **one or more** buckets, unique per
  `(tool_id, label)`. A bucket is:
  - `renewing_allotment`: resets each cycle. Reset is `fixed` (calendar anchor +
    interval, e.g. monthly on the 7th) or `rolling` (resets `interval` after first
    use, e.g. Claude's 5h window). Unused units are lost (`rollover=false`).
  - `prepaid_balance`: a drawdown wallet (DeepSeek, Grok). Usually
    `reset_kind='none'`, but `fixed` too when a grant both refills on a date
    **and** accumulates: `rollover=true`, `rollover_periods=1` (Agent Opus,
    HeyGen). That shape is deliberately not `maximize`: nothing is stranded by
    the clock, so alerting on "underutilized" credits would warn about credits
    that were never at risk. `low_balance_threshold` (bucket units,
    nullable) arms the early warning: `remaining <= threshold` → `warning`,
    `<= threshold/2` → `critical`, `<= 0` → `depleted`. Null threshold = green
    until depleted. USD-wallet presets default to $5; credit wallets vary too
    much per plan to default. `allotment` is often null (nobody stated a
    ceiling), and Ultra always displays `credits`, `tokens`, and `usd` as
    numbers on the rail or chips rather than rings.
  - `unit` is generic: tokens / requests / credits / usd / messages / percent /
    minutes (`minutes` added by migration 22; four catalog templates use it).
    `percent` is the only one that is its own denominator: a percent reading is
    already the fraction, so those buckets carry `allotment: null` on purpose.
    Every other unit needs an `allotment` before a dial can draw a fraction of it.
  - `intent` drives the alert: `maximize` (rolling windows: use it or lose it) or
    `conserve` (prepaid $: pace it).
- **`ingestion_sources`**: per bucket, how it's fed: `local_file`, `api_endpoint`,
  `api_header`, `browser_extension` (first-party DOM read), `screen_ocr`, or
  `manual`, with a locator, auth type, cadence, and honest `feasibility` grade.
- **`readings`**: the live feed. Each row records whatever the source gave
  (`used`, `remaining`, `used_percent`, and/or a source-provided `resets_at`),
  stamped with `measured_at`, `via`, and `confidence`
  (measured / reconstructed / scraped / manual).
- **`transactions`**: generation events for `feed_style='event'` buckets,
  summed against the allotment inside the current window. No seeded preset is
  event-fed anymore (Flow flipped to snapshot in migration 9: the extension's
  scraped counter is ground truth); the event path remains for custom buckets
  and as a possible per-project supplement.
- **`tool_settings` / `outputs`**: the value-report knobs: what your time is
  worth, the push-it tuning, and a tag log of generations
  (`generated / accepted / rejected / published`, client-facing or not).
  `output_summary` rolls them up per tool (accepted rate etc.). Its
  `monthly_cost` column predates migration 21 and is no longer the source of
  truth for what anything costs: `subscriptions` is.
- **`activity` / `token_usage`**: Value-tab receipts. `activity` tracks
  hands-on engagement from local logs. `token_usage` tracks token volume from
  first-party usage screens or exports, keeping daily rows separate from
  overview/model snapshots.
- **`subscriptions` / `subscription_tools` / `subscription_periods`**: the
  charge, who it funds, and what it cost over time. A charge shared by two tools
  (Google AI Pro funding both Gemini and Flow) is stored once, so True Cost
  counts $20 rather than $40. Editing a plan does not overwrite the past: the
  period trigger closes the open period and opens a new one, so last month's
  $/hour keeps the price that was actually charged then.
  `credit_grants` records dated top-ups (each with its own expiry and rollover)
  and `overage_charges` records usage billed in arrears: two different things
  the research found are never the same number.
- **`bucket_slugs`** (migration 37): one row per bucket carrying its owning
  tool's catalog slug, so built-in helper and extension readers resolve
  `<slug>::<label>` → `bucket_id` with a flat select and no PostgREST resource
  embedding. It **INNER JOINs `tool_catalog`**, so a `catalog_id`-null custom
  tool contributes no rows; use **Capture this page + Track** (migration 63) to
  bind readings to it directly by `bucket_id`.

## The dial feed: `bucket_status`

One row per bucket, everything a gauge needs:

- **Reading selection is confidence-aware, not just latest-wins** (migration 8).
  Two sources can feed the same bucket (for example Claude Code's helper-side
  `get_usage` request at `measured` and its local JSONL estimate at
  `reconstructed`), and an estimate must never displace a fresh true reading
  just by arriving later. The rule:
  1. Among readings **within the freshness horizon** (the same window `is_stale`
     uses: 3× the fastest enabled source cadence, 1-day fallback), pick the
     highest `confidence_rank()`; newest within a rank.
  2. If **no** reading is within the horizon, fall back to plain latest: a dead
     extension degrades gracefully to the fallback reader, with `is_stale` true.

  `confidence_rank()` orders `measured` (provider stated it directly) >
  `scraped` (reads the *true* counter through a fragile DOM/OCR channel: right
  value, brittle plumbing, so above any estimate) > `reconstructed` (log-derived
  estimate; can drift from the provider's number) > `manual` (correct when
  typed, ages worst); unknown labels rank last.
- `remaining`, `used`, `used_percent`: unified across all three feed shapes
  (snapshot-remaining, snapshot-percent, event-sum).
- `reset_at` (+ `reset_at_central`), `seconds_left`, `pct_window_elapsed`: the
  countdown. A LIVE source-provided `resets_at` wins; else computed from the
  fixed cycle. A reading whose `resets_at` has already **passed** describes a
  window that ended: its usage reads as unknown (`no_data` + `is_stale`) rather
  than clamping to "window 100% elapsed" and firing a false underutilization
  flash; fixed cycles fall back to the computed next reset, rolling windows to
  null until a fresh reading arrives.
- `pace_per_hour`: remaining ÷ hours-left (what you'd need/could still burn).
- `is_stale`: tool-level freshness since migration 12 (updated in migration
  46). A `manual` reading **never rots** (`when d.confidence = 'manual' then
  false`). For automated sources, stale means the pipeline stopped checking the
  tool (`tool_checked_at` older than 3× the fastest enabled source cadence),
  never that usage was idle. An expired source window reports `no_data` with
  its last known values preserved in `last_used_percent` / `last_remaining`
  (migration 29) so surfaces can draw it dimmed instead of blank.
- `alert_level`: intent-aware:
  - `conserve`: `ok` → `warning` → `critical` → `depleted` as you spend
    (percent-of-cap thresholds, plus `low_balance_threshold` in bucket units
    for prepaid wallets).
  - `maximize`: `underutilized` when late in the window with usage lagging the
    clock (Ultra draws the `#FC8000` flame for `wasting` / use it or lose it).
- `low_balance_threshold`: echoed for the UI.

## The burn history: `reading_deltas` + `daily_burn`

`bucket_status` is "where am I NOW"; these two answer "how fast am I burning".
Readings are snapshots, not events, so consumption is recovered by differencing
consecutive readings per bucket (both views are `security_invoker`, so RLS keeps
them owner-scoped):

- **`reading_deltas`**: `(bucket_id, measured_at, used_delta)`. Each reading is
  normalized to an effective "used so far" value, preferring the most direct
  field present: `used_amount` → `allotment - remaining_amount` →
  `-remaining_amount` (prepaid / no allotment: a monotone used-proxy whose delta
  is the decrease in remaining) → `used_percent × allotment / 100`. Then
  `lag()` per bucket **ordered by `measured_at`** (arrival order is irrelevant —
  late-inserted readings sort into place) yields
  `used_delta = greatest(current - previous, 0)`:
  - Negative deltas clamp to 0: a window **reset** (used drops to ~0) or a
    prepaid **top-up** (remaining jumps) is not consumption.
  - A bucket's first reading has no pair and is excluded.
  - Percent-only readings on a bucket with **no allotment** are excluded: a
    % delta has no unit to burn in. (Give the bucket an `allotment` to unlock
    its burn history.)
  - Caveat: an allotment-less bucket that mixes `used_amount` and
    `remaining_amount` feeds produces one meaningless delta at each
    switch-over (the shapes aren't on the same scale). Real feeds are
    shape-stable per source; fix the feed, not the view.
- **`daily_burn`**: `(bucket_id, day, units_burned)`: `used_delta` summed per
  **America/Chicago** day (the project's display convention: an 11:30 PM CDT
  reading lands on that Central day, not the next UTC day). A delta is
  attributed to the day of the *later* reading.

Intended consumers: the dashboard's Section 2 burn-history charts (units burned
per day per bucket), and the prepaid **days-remaining** estimate
(`remaining ÷ recent avg daily_burn`) for `conserve` wallets.

## Unused history: `cycle_waste` + `cycle_waste_summary`

The third question: "how much did I leave **unused before reset** each cycle". A
*cycle* is one complete window of a renewing bucket (one 5-hour Claude window,
one Codex week, one Flow month). When it resets, whatever wasn't used expired.
`cycle_waste` records that unused capacity per cycle.

`cycle_waste` (one row per **completed** cycle, `security_invoker` + RLS-scoped
like the rest): `bucket_id, tool_id, tool_name, label, cycle_ended_at,
closing_used_percent (0–100), expired_percent (= 100 − closing, 0–100)`.
Detection reuses the migration-7 machinery: readings ordered by `measured_at`
(late arrivals sort into place), normalized to a best-known used-percent
(`used_percent` → `used/allotment` → `(allotment−remaining)/allotment`). A
boundary between consecutive readings is either the source-stated `resets_at`
**advancing** (new window) or effective used **dropping to near zero** (≤ 5%,
absorbing early burn in the fresh window). `closing_used_percent` is the last
reading before the boundary; `cycle_ended_at` is the stated window end when it
falls inside the gap, else when the reset was observed. Excluded: prepaid
wallets (`reset_kind='none'`: nothing expires) and buckets with no percent
feed **and** unknown allotment (give them an `allotment` to unlock unused
history). Cycles nobody measured don't appear: 2+ resets between readings
collapse to one row: it reports observed closes, not a calendar reconstruction.

`cycle_waste_summary` rolls it up per tool: `cycles`, `avg_expired_percent`,
`median_expired_percent`. Per-bucket aggregation stays client-side off
`cycle_waste`.

## Timezone

All timestamps are `timestamptz` (UTC). Views expose `*_central`
(`America/Chicago`) columns, DST-safe for **display**. One documented caveat:
**fixed reset anchors are UTC-fixed instants.** `next_fixed_reset()` adds
calendar intervals to the stored UTC instant, so an anchor set to "midnight
Central" will read an hour shifted after a DST transition (midnight becomes
23:00 or 01:00 Central). Providers themselves mostly reset on UTC schedules;
a per-bucket reset timezone is future work if one ever provably resets on
local-civil time.

## Reset / renew

`next_fixed_reset(anchor, interval)` returns the smallest `anchor + n*interval`
strictly after `now()`: computed directly, not by stepping, so a day-31 monthly
anchor stays on the month-end anniversary (Jan 31 → Feb 28 → **Mar 31**, never
drifting to the 28th) and decade-old anchors resolve without iterating once per
elapsed period. Rolling windows take their reset from the source
(`readings.resets_at`) when available and still in the future.

## Security + hosting

The store runs on the user's own machine: Postgres (PGlite) in their home
directory, applied by `local/src/db.mjs`, with its API bound to loopback and no
login at all (see [`local/README.md`](../local/README.md)). Every byte lives on
that machine and nothing is centralized.

`user_id` is `NOT NULL DEFAULT auth.uid()` on every owner table, and
`auth.uid()` is a constant there. The RLS policies from migration 4 are still in
place and evaluate nothing; the migrations are left as they were written rather
than edited after the fact.

The extension reads web tools first-party (page text); the local helper reads
local files and polls APIs with keys stored on the user's machine. `screen_ocr`
is the fallback, `manual` the floor. Neither sends a credential to the store.

## Verification

Migration 10 (`cycle_waste` / `cycle_waste_summary`), applied fresh 1→10 +
`seed.sql` on a scratch Postgres 16 and asserted through RLS as the owning user:

- Percent-fed 5h rolling bucket over 3 completed cycles (drop-to-near-zero
  boundaries, incl. the cycle-3 peak reading measured 18:00 but **inserted
  last**): exactly 3 rows, closing `61 / 40 / 90`, expired `39 / 60 / 10`, at
  the observed reset times; the open cycle after produces no row.
- `used_amount`-fed with `allotment=500` (`120→450→20→100`, the 450 arriving
  out of order): one row, closing 90 / expired 10: the 20-after-reset (4%)
  trips the near-zero rule, the rebound to 100 doesn't.
- Remaining-fed with `allotment=1000` (`700→100→980`): one row, closing 90.
- `resets_at`-advance detection alone (55% → 30%, not near zero, window
  stated to advance): one row, closing 55, `cycle_ended_at` = the **stated**
  window end, not the observation time.
- Unknown-allotment/no-percent renewing bucket (`50→10→48` remaining) and a
  prepaid wallet (top-up shape): **zero** rows each.
- `cycle_waste_summary`: 3 cycles, avg expired 36.3, median 39.0.
- A second user sees zero rows through both views; re-running migration 10 is
  idempotent (`create or replace`, row set unchanged).

Earlier: Migration 9 (Flow event → snapshot), applied on a scratch Postgres 16 and
asserted through RLS as the owning user:

- Fresh path (1→9 + `seed.sql`): the `google-flow::monthly credits` template
  is `snapshot` with the counter locator; `instantiate_tool('google-flow')`
  spawns a snapshot bucket (allotment 1000); a scraped
  `remaining_amount = 850` reading drives `bucket_status` to
  `remaining = 850`, `used = 150`, `used_percent = 15`: with distractor
  `transactions` rows present, proving events no longer feed the dial.
- Upgrade path (1→8 + the pre-flip event seed, `google-flow` instantiated as
  a user, then migration 9): the template, the pre-existing bucket, and its
  copied `flow generate clicks` source locator all flip (3 rows updated);
  re-running the new `seed.sql` (`on conflict do nothing`) doesn't revert;
  the flipped bucket then follows a snapshot reading (remaining 850, 15%).
- Idempotency: re-running migration 9 touches 0 rows (guards on the old
  value, so `limit_buckets.updated_at` isn't re-fired); `seed.sql` re-runs
  clean.
- `examples/demo-stack.sql` (updated: Flow reads a scraped 820-remaining
  snapshot; its transactions are now the project-attribution supplement)
  runs end-to-end and shows the Flow dial `snapshot / 820 / 18% / ok`.

Earlier: Migration 8 (confidence-aware selection), applied fresh 1→8 + `seed.sql` on a
scratch Postgres 16 and asserted through RLS as the owning user (claude-code /
codex buckets, 300 s default cadence → 900 s horizon):

- Fresh measured (40%, 10 min old) beats a **newer** fresh reconstructed
  (55%, 2 min old); the dial shows `measured`, not stale.
- Fresh reconstructed (30%) beats a stale measured (70%, 1 h old, outside the
  horizon); the fallback reader takes over cleanly.
- Only-stale readings (3 h and 1 h old) fall back to plain latest
  (`reconstructed`, the newer) with `is_stale` true.
- Equal confidence → newest wins.
- `reading_deltas` unaffected: the migration-7 used-feed sequence
  `100→180→10→60` still yields `[80, 0, 50]` with mixed confidence labels.
- `create or replace view` succeeded over migration 6's definition, which
  Postgres only permits when the column list/order is unchanged: the
  append-only compatibility contract holds (nothing appended this round).

Earlier: Migration 7 (`reading_deltas` / `daily_burn`), applied fresh 1→7 + `seed.sql`
on a scratch Postgres 16 and asserted through RLS as the owning user:

- Used-feed bucket incl. an out-of-order arrival (measured 13:00, inserted
  last) re-sorts by `measured_at`: deltas `[80, 70, 0, 50]`: the `0` is a
  window reset (250 → 10) clamped, not counted as burn.
- Prepaid remaining-only wallet: `50→42→92→90` gives `[8, 0, 2]`: the top-up
  clamps to 0.
- Percent-only with `allotment=300`: 10% → 25% gives `45`; percent-only with
  no allotment produces **zero** rows.
- Central day boundary: a reading at 04:30 UTC Jul 11 (**11:30 PM CDT Jul 10**)
  lands its 40-unit delta on `2026-07-10`; the 12:30 AM CDT reading lands its
  60 on `2026-07-11`.
- A second user sees zero rows through both views (`security_invoker` + RLS).

Earlier (migration 6): all six migrations + `seed.sql` (run twice: idempotency) + `examples/demo-stack.sql`
applied against a scratch Postgres 16, asserted **through RLS as the owning user**
(the earlier superuser-only check masked the NULL-`user_id` invisibility bug):

- Jan-31 monthly anchor resolves to the day-31 anniversary (no clamp drift);
  a 3650-day-old daily anchor resolves in <1 ms.
- Expired rolling `resets_at` → `no_data` + `is_stale`, never a false
  `underutilized`; a live lagging window still fires the flash; fixed buckets
  fall back to the computed cycle.
- Prepaid thresholds: $12 → `ok`, $4 → `warning`, $2.40 → `critical`, $0 → `depleted`.
- Sourceless/manual dials go stale after the 3-day fallback.
- Double `instantiate_tool` and duplicate bucket labels are rejected; a second
  user sees zero rows; superuser inserts without a user are blocked.
- Upgrade path (migrations 1–5 + legacy NULL-`user_id` data + one auth user →
  migration 6): every row backfilled, `NOT NULL` applied, stack visible to its
  owner; with zero auth users the migration still succeeds and only blocks new
  NULL rows.
