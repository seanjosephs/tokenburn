# Tokenburn — Connector Contract

The exact spec for building a connector: a reader that observes one AI tool's
quota state and lands it as rows in **your own** store — the local Postgres in
your home directory, or a hosted Supabase if you've configured one — where the
dashboard turns it into a dial. This document is sourced from the code as
committed — `helper/src/rows.mjs`, `helper/src/index.mjs`,
`helper/src/supabase.mjs`, `helper/src/readers/codex.mjs`,
`supabase/migrations/*.sql` (§1 and §5 read through migration 8,
`20260701000008_confidence.sql`; §2 and §4 are current to migration 44,
`20260701000044_custom_onboarding.sql`), and `supabase/examples/demo-stack.sql`.
When in doubt, the code wins; if the code and this doc disagree, that is a bug
worth reporting.

The API is a PostgREST subset either way, and `supabase-js` talks to both
unchanged, so a connector written against one works against the other. See
[`local/README.md`](../local/README.md) for what the local store supports.

Audience: a human or a coding agent wiring up a new tool. The reference
implementation is `helper/src/readers/codex.mjs` (local-file reader) plus its
tests in `helper/test/codex.test.mjs`. Other shipped connectors worth reading:
`helper/src/readers/claude.mjs` (log-derived reconstruction, confidence
`reconstructed`) and the browser extension's parsers in `extension/src/lib/`
(SSE capture at `measured`, DOM reads at `scraped`) — the same row contract,
routed through a port of `rows.mjs`.

---

## 1. What a reading is

A reading is one observation of one bucket's state at one moment. The table
(`supabase/migrations/20260701000001_foundation.sql`):

```sql
create table readings (
  id            uuid primary key default gen_random_uuid(),
  bucket_id     uuid not null references limit_buckets(id) on delete cascade,
  measured_at   timestamptz not null default now(),
  -- whichever the source gave us (any/all may be present):
  used_amount     numeric(16, 4),
  remaining_amount numeric(16, 4),
  used_percent    numeric(6, 3),
  -- source-provided window reset (e.g. Codex resets_at); overrides computed reset:
  resets_at       timestamptz,
  via           ingest_method not null,        -- how this reading was obtained
  confidence    text not null default 'measured', -- 'measured','reconstructed','scraped','manual'
  raw           jsonb,                         -- optional raw payload for debugging
  created_at    timestamptz not null default now(),

  constraint readings_has_some_value check (
    used_amount is not null or remaining_amount is not null or used_percent is not null
  )
);
```

Plus (migration 4/6): `user_id uuid NOT NULL DEFAULT auth.uid()`. You never set
it — the column default fills it from your JWT.

### The reader row contract (what your code emits)

A reader is a pure-ish async function returning an array of plain objects
(the shape declared in `helper/src/index.mjs`):

```js
// { tool, bucketLabel, used_amount?, remaining_amount?, used_percent?,
//   resets_at?, measured_at?, via, confidence, raw? }
```

- `tool` — the **catalog slug** of the tool (e.g. `'codex'`). See §2.
- `bucketLabel` — the bucket's `label`, byte-for-byte (e.g. `'5-hour window'`). See §2.
- At least one of `used_amount` / `remaining_amount` / `used_percent`.
  `buildRow()` in `helper/src/rows.mjs` returns `null` for a metric-less
  reading (it would violate `readings_has_some_value`), and the pipeline drops it.
- `resets_at` — ISO timestamptz string, only when the SOURCE told you when the
  window resets. Semantics in §1.3.
- `measured_at` — ISO timestamptz string, the observation time. Semantics in §1.4.
- `via` — one of the `ingest_method` enum values:
  `local_file`, `api_endpoint`, `api_header`, `browser_extension`, `screen_ocr`, `manual`.
- `confidence` — see §1.5.
- `raw` — optional JSON payload for debugging; stored verbatim in `readings.raw`.

Anything else on the object is **dropped** before insert. `buildRow()` copies
exactly these columns: the three metrics + `resets_at`, `via`, `confidence`,
`measured_at`, `raw`. The Codex reader's extra `remaining` and `source_file`
fields are display/debug conveniences that never reach the database — you may
emit extras for your own tests, but do not expect them to persist.

### 1.1 The unit lives on the bucket, not the reading

`readings` has no unit column. `limit_buckets.unit` (enum `usage_unit`:
`tokens`, `requests`, `credits`, `usd`, `messages`, `percent`) declares what
`used_amount`/`remaining_amount` mean for that bucket. If the vendor gives you
a percentage, emit `used_percent` (0–100) and give the bucket
`unit = 'percent'` (or a real unit plus an `allotment`, and the view derives
the rest). Never emit dollars into a credits bucket.

### 1.2 Which metric to emit

Emit what the source actually gave you — do not convert:

| Source hands you | Emit |
|---|---|
| "62% used" | `used_percent: 62` |
| "$4.13 remaining" | `remaining_amount: 4.13` |
| "1,240 credits used this month" | `used_amount: 1240` |
| several of the above | all of them — any/all may be present |

`bucket_status` (migration 6, selection revised in 8) unifies the three
shapes: remaining is computed
from whichever is present plus the bucket's `allotment`; `used_percent` is
derived when absent. Sending the raw observation keeps `confidence` honest.

### 1.3 `resets_at` override semantics

`bucket_status` resolves the dial's reset instant as:

```sql
coalesce(
  case when lr.resets_at > now() then lr.resets_at end,
  next_fixed_reset(b.anchor_at, b.reset_interval)
) as reset_at
```

- A source-provided `resets_at` **in the future** wins over everything —
  this is how rolling windows (Codex/Claude 5h) get an exact countdown.
- An **expired** `resets_at` (already passed) means your reading describes a
  window that ENDED. The view nulls the usage fields (alert falls to
  `no_data`), marks the row `is_stale`, and falls back to the computed fixed
  cycle (or null for rolling buckets, until a fresh reading arrives).
  The Codex reader therefore **skips lapsed windows at read time**
  (`helper/src/readers/codex.mjs`): do the same — a lapsed window's
  utilization describes the past, and the new window's state is unknown.
- Omit `resets_at` entirely for prepaid wallets (`reset_kind = 'none'`) and
  for fixed calendar cycles where the vendor doesn't report one —
  `next_fixed_reset(anchor_at, reset_interval)` computes it.

### 1.4 `measured_at` = observation time, never wall clock

`measured_at` is when the STATE WAS TRUE, not when your code ran. The Codex
reader stamps each reading with the rollout line's own timestamp, falling back
to the file's mtime — never `now()` — because a days-old log must not
masquerade as a fresh measurement (staleness detection depends on it). For an
HTTP poller the response time is legitimately "now", but set it explicitly at
fetch time; do not rely on the column default, which would timestamp the
insert, not the observation.

### 1.5 The confidence ladder — and how it now selects the reading

`readings.confidence` is free text with an agreed ladder (column comment,
migration 1). Since migration 8 it is not just a display hint: it decides
**which reading drives the dial** when several sources feed the same bucket.

The trust order, as `confidence_rank()` (migration 8) implements it —
lower rank wins:

| Rank | Value | When your connector should claim it |
|---|---|---|
| 1 | `measured` | The vendor's own machine-readable number: an API response (Claude Code's `get_usage` control request, `helper/src/readers/claude-sdk.mjs`), a documented header, a vendor-emitted event, a structured log the vendor writes (Codex rollout JSONL). |
| 2 | `scraped` | Read off a DOM/UI not meant as an API (or OCR'd from screen). It reads the *true* counter through a fragile channel — right value, brittle plumbing — so it outranks any estimate but sits below a real API number. |
| 3 | `reconstructed` | You derived the number from primary data — e.g. summing your own logged events against a known allotment, or recomputing a window from raw usage records (`helper/src/readers/claude.mjs`). Internally consistent, but an ESTIMATE that can drift from the vendor's number. |
| 4 | `manual` | A human typed it in. Correct the instant it was entered; nothing refreshes it. |
| 5 | *(anything else)* | Unknown labels rank below all known ones — don't invent new labels. |

**The selection rule** (`bucket_status`'s `lr` CTE, migration 8):

1. Among readings **within the freshness horizon** — the same window `is_stale`
   uses (§1.6): 3× the fastest enabled source cadence, 1-day fallback — pick
   the highest confidence rank; newest within a rank.
2. If **no** reading is within the horizon, fall back to plain latest-wins,
   and the dial shows `is_stale = true`. (One `ORDER BY`, not two code paths:
   out-of-horizon rows all rank null, so the sort degrades to
   `measured_at desc`.)

Consequences for a connector author:

- A fresh `measured` reading beats a *newer* fresh `reconstructed` one. This
  is deliberate: Claude Code's server-authoritative `get_usage` call (or the
  statusLine file) must not be displaced by the helper's own log-derived
  estimate just because that fallback happened to run later.
- Two readers MAY feed the same bucket — that is the designed pattern for
  best-available data (a `measured` primary source, a `reconstructed` reader
  as the always-on fallback — see helper/src/index.mjs's Claude `preferByKey`
  chain: get_usage, then statusLine, then JSONL reconstruction). Claim honest
  confidence and the view picks correctly; inflate it and you corrupt the dial.
- The dashboard's `confidence` column reflects the SELECTED reading, so a dial
  legitimately flips between `measured` and `reconstructed` as sources come
  and go.
- Reconstructed capacities are per-machine estimates: the Claude fallback's
  `capacity5h`/`capacity7d` live in `helper/local-config.json` under `claude`,
  calibrated against a real captured SSE event; a multi-machine user
  undercounts (only local transcripts are visible). Which is exactly why it
  ranks below `measured`.

Pick the honest one; the dashboard shows it, the view selects by it, and it is
how a user decides whether to trust a dial.

### 1.6 Staleness — how `is_stale` derives from cadence

From `bucket_status` (migration 6; unchanged by migration 8, which reuses this
exact horizon for the reading selection in §1.5 so selection and staleness can
never disagree):

```sql
case
  when d.measured_at is null then true
  when d.reading_expired then true            -- source resets_at already passed
  when now() - d.measured_at
       > (coalesce(d.cadence_seconds, 86400) * 3) * interval '1 second' then true
  else false
end as is_stale
```

- `cadence_seconds` = the **minimum** `cadence_seconds` across the bucket's
  ENABLED `ingestion_sources` (default per source: 300).
- **The 3× rule:** a dial goes stale when its latest reading is older than
  three times that cadence. Default cadence 300s ⇒ stale after 900s.
- **Sourceless fallback:** a bucket with no enabled source (a manual dial)
  falls back to a 1-day cadence ⇒ stale after 3 days. Nothing looks fresh forever.
- Set your source's `cadence_seconds` to how often your connector actually
  runs; a cadence faster than reality guarantees false stale flags.
- The helper's change-detection heartbeat (`helper/src/rows.mjs
  shouldWrite()`) is tuned to this: identical readings are skipped, but one is
  forced through every 450s (half the 900s horizon) so a flat-but-fresh dial
  never reads stale. The exact same observation (same `measured_at`) is never
  re-written. If you write through the helper pipeline you get this for free.

---

## 2. The addressing convention — how readings route to buckets

This is the part agents get wrong. Read it twice.

The helper routes each reading by the string key **`<catalog slug>::<bucket label>`**
(`readingKey()` in `helper/src/rows.mjs`):

```js
export function readingKey(reading) {
  return `${reading.tool}::${reading.bucketLabel}`;
}
```

The map it matches against is built by `bucketMap()` in
`helper/src/supabase.mjs`, off the `bucket_slugs` view (migration 37):

```js
const res = await fetch(`${cfg.url}/rest/v1/bucket_slugs?select=bucket_id,label,slug`, ...);
for (const b of await res.json()) add(map, b.slug, b.label, b.bucket_id);
```

The view expresses the tool → catalog join in SQL, so clients need no PostgREST
resource embedding and work against any backend. If the backend answers
404/`PGRST205` for it — a hosted project that hasn't applied migration 37 — the
helper falls back once to the embedded query it replaced
(`select=id,label,tools!inner(tool_catalog!inner(slug))`) and remembers the
answer for the rest of the process. The extension does the same lookup against
the same view.

Consequences, exactly as the code behaves today:

1. **Matching is exact, byte-for-byte.** `reading.tool` must equal
   `tool_catalog.slug`; `reading.bucketLabel` must equal
   `limit_buckets.label`. No trimming, no case folding, no fuzzy match. A
   trailing space, `5 hour` vs `5-hour`, or a smart-quote loses the match.
2. **A mismatched key is skipped with a log line, never an error and never a
   write.** `helper/src/index.mjs`:

   ```js
   const id = map.get(key);
   if (!id) { log(`  skip ${key} — no bucket (run --instantiate ${r.tool} first)`); continue; }
   ```

   **Your connector can run "successfully" forever while every reading is
   dropped.** In `--watch` mode those skip lines scroll past in a log nobody
   reads. The dry-run/one-write proof in §6 exists precisely to catch this.
3. **Custom tools (no catalog entry) are invisible to the helper AND the
   extension — by construction.** `bucket_slugs` is
   `join tool_catalog c on c.id = t.catalog_id`
   (`20260701000037_flat_lookup_views.sql:32`) — an INNER join, and so is the
   embedded fallback. A `tools` row with `catalog_id IS NULL` produces no rows
   in the view and no map entries, so no reader key can ever route to its
   buckets. **This is the whole reason Settings' Add-anything card (§4.3) says
   its dials are hand-fed.** If your tool is not in `tool_catalog`, add a
   catalog entry first (§4.2) or bypass the slug map and resolve bucket ids
   yourself (§4.4).

**Debugging a skipped reading:**

1. Run `node src/index.mjs` (no `--dry-run`) once and read the
   `skip <slug>::<label> — no bucket` lines: they show the exact key your
   reader emitted.
2. Run `node src/index.mjs --list-catalog` — is the slug there, spelled the
   same?
3. Check the instantiated labels: `--instantiate` prints them, or query
   `select label from limit_buckets` (as your user, e.g. via the dashboard or
   PostgREST). Compare byte-for-byte against your reader's `bucketLabel`.
4. If the tool exists but was created custom (no `catalog_id`), that is the
   inner-join case above — no label will ever match.

The uniqueness constraints backing this scheme (migration 6): templates unique
per `(catalog_id, label)`, buckets per `(tool_id, label)`, tools per
`(user_id, catalog_id, name)` — so one key resolves to at most one bucket, and
a double-instantiate errors instead of silently splitting readings across
duplicate dials. Migration 44 adds
`tools_user_custom_name_key on tools (user_id, lower(name)) where catalog_id is
null`, which covers the case the migration-6 key never could: unique indexes
treat NULLs as distinct, so two custom tools with the same name both inserted
and the dashboard drew two dials for one thing.

---

## 3. Auth — hard constraints

Against the **local store** there is no auth: the server binds to `127.0.0.1`
only, `auth.uid()` is a constant, and `/auth/v1/*` returns an inert session
purely so a client that still calls sign-in gets an answer instead of a
connection error. No auth does not mean any caller: the store checks `Origin`
and `Host` on every request (`local/src/origin.mjs`). A connector that is a
program on this machine sends no `Origin` and passes. One that runs in a browser
must be a Chrome extension; a page on any other origin gets 403. Everything below is the **hosted Supabase** contract, and a
connector that follows it works unchanged on both.

- **Writes go through PostgREST with the user's own JWT.** Headless sign-in
  (`helper/src/supabase.mjs signIn()`):

  ```js
  const res = await fetch(`${cfg.url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: cfg.anonKey, "Content-Type": "application/json" },
    body: JSON.stringify({ email: cfg.email, password: cfg.password }),
  });
  ```

  Every subsequent request carries `apikey: <anon key>` and
  `Authorization: Bearer <access_token>`. The helper caches the session and
  re-signs-in before the JWT's `exp` (see `jwtExp()` / `withAuth()`); a
  static `TOKENTOOL_ACCESS_TOKEN` is accepted as an alternative.
- **`service_role` never ships and is never used by a connector.** RLS
  (migration 4) owner-scopes every user table; `user_id` defaults to
  `auth.uid()` from the JWT. There is no legitimate connector reason to hold
  the service key.
- **Third-party API keys stay local.** Credentials live in
  `helper/local-config.json` (gitignored) or `TOKENTOOL_*` env vars — see
  `loadConfig()` in `helper/src/index.mjs`. A vendor API key your reader needs
  goes in the same file under a new field; it is sent to that vendor only,
  never to Supabase, never committed. `collect()` passes the loaded config to
  every reader (`r.run(cfg)`), so read your key from there.
- **Connectors are read-only against the world and write only `readings`.**
  Registration (§4) is a one-time setup step, not something a running
  connector does.

---

## 4. Registration — creating the tool + buckets + sources

A reading needs a bucket to land in. Four ways to make one, and **which you pick
decides whether a connector can ever address it**:

| § | Path | Slug? | Helper/extension can route to it |
|---|---|---|---|
| §4.1 | Catalog preset — Settings' picker, or `--instantiate` | yes | **yes** |
| §4.2 | Add your tool to the catalog, then instantiate | yes | **yes** |
| §4.3 | `onboard_custom_subscription` — Settings' Add-anything card | no | **no, ever** |
| §4.4 | Direct insert into `tools → limit_buckets → ingestion_sources` | no | **no, ever** |

§4.3 and §4.4 both produce a `catalog_id IS NULL` tool, which `bucket_slugs`
cannot see (§2). Those dials are fed by hand from Settings, or by a writer that
resolves the bucket id itself. If you are building an automated connector, you
want §4.1 or §4.2.

There is **no bulk instantiation** — no `--instantiate-all`, no "add every
preset" button. The helper's complete flag list is `--list-catalog`,
`--instantiate <slug> [--plan <plan>]`, `--import-token-usage [path]`,
`--dry-run`, `--watch[=secs]`, and `--activity-backfill[=days]` /
`--activity-backfill-days <days>`. A preset you don't pay for is a dial that can
never carry data.

### 4.1 Catalog preset

The 26 presets in a fully migrated store (14 from `supabase/seed.sql`, twelve
more from migration 40). In the dashboard: **Settings → Add a tool**, which
records the plan and the charge as well. From the command line
(`node src/index.mjs --list-catalog` to see the slugs):

```sh
cd helper
node src/index.mjs --instantiate chatgpt --plan Plus
```

(`codex` was a catalog slug once; migration 16 merged it into `chatgpt` as the
one OpenAI display name. It survives only as an internal source key the helper's
rollout-log reader still emits, aliased back to the ChatGPT buckets in
`bucketMap()`.)

This calls `rpc('instantiate_tool', { p_slug, p_plan })` **as the signed-in
user** (the RLS-safe alternative to the SQL editor) and prints the created
buckets. `instantiate_tool` (migration 2, revised in 6) materializes every
`catalog_bucket_templates` row into a `limit_buckets` row (copying
`default_allotment`, `reset_interval`, `default_low_balance_threshold`) plus
one `ingestion_sources` row each (method, feasibility, locator from the
template).

Notes:

- For `fixed` buckets the anchor defaults to `date_trunc('day', now())` —
  **correct `anchor_at` afterward to your real billing day** or the countdown
  is wrong.
- **Double-instantiate raises `unique_violation`** on
  `tools_user_catalog_name_key (user_id, catalog_id, name)` — it errors
  instead of silently duplicating your stack. A deliberate second account of
  the same product just needs a distinct `tools.name`.

### 4.2 Add your tool to the catalog, then instantiate

**Recommended for any automated connector**, because it is the only route to a
custom tool that a slug-addressed reader can reach. Add your tool
to the shared catalog, then instantiate it. The catalog tables
(`tool_catalog`, `catalog_bucket_templates`) are user-agnostic reference data
— authenticated users can only read them (RLS, migration 4), so you insert the
rows as `postgres`: in the Supabase SQL editor on a hosted project, or directly
against the local store's Postgres. Superuser bypasses RLS, and these tables have
no `user_id`, so the §4.4 failure mode does not apply here:

```sql
insert into tool_catalog (slug, provider, name, description, default_method, default_feasibility)
values ('mytool', 'MyVendor', 'My Tool', 'monthly credits via API', 'api_endpoint', 'easy');

insert into catalog_bucket_templates
  (catalog_id, label, kind, reset_kind, intent, feed_style, unit,
   default_allotment, reset_interval, method, feasibility, source_locator)
select id, 'monthly credits', 'renewing_allotment', 'fixed', 'maximize', 'snapshot',
       'credits', 500, interval '1 mon', 'api_endpoint', 'easy', 'GET /v1/me/credits'
from tool_catalog where slug = 'mytool';
```

Then `node src/index.mjs --instantiate mytool`, and your reader emits
`{ tool: 'mytool', bucketLabel: 'monthly credits', ... }`. Mirror
`supabase/seed.sql` for the template column style; templates are unique per
`(catalog_id, label)`.

### 4.3 A tool with no catalog entry — `onboard_custom_subscription`

The supported path for a platform Tokenburn has never heard of, and what
**Settings → Add anything** calls. One RPC, one transaction:

```js
const { data } = await sb.rpc("onboard_custom_subscription", {
  p_name: "Freepik", p_provider: "Freepik", p_amount: 5000,
  p_unit: "credits", p_reset_date: "2026-09-15", p_price: 20,
});
// -> [{ tool_id, subscription_id, bucket_id }]
```

Full signature (migration 44). `p_name` and `p_provider` are required;
everything else has a SQL default, and **you should omit a field rather than pass
an explicit `null`** — the PostgREST dispatcher sends only the keys you supply,
so a `null` overrides the default instead of falling through to it:

```
onboard_custom_subscription(
  p_name        text,                              -- tools.name
  p_provider    text,                              -- subscriptions.provider (NOT NULL)
  p_amount      numeric  default null,             -- -> limit_buckets.allotment
  p_unit        usage_unit default 'credits',
  p_reset_date  date     default null,             -- null = never refills
  p_rollover    boolean  default false,            -- unspent balance carries forward
  p_price       numeric  default null,
  p_cadence     billing_cadence default null,      -- derived when null
  p_plan_label  text     default null,             -- defaults to p_name
  p_managed_via billing_channel default 'provider_direct'
) returns table(tool_id uuid, subscription_id uuid, bucket_id uuid)
```

It writes the tool, one `limit_buckets` row, its `ingestion_sources` row
(`manual` / `manual`, `cadence_seconds` 86400) and the `subscriptions` +
`subscription_tools` pair. Two answers decide the bucket shape — see the
[§5 decision table](#5-bucket-modeling--the-decision-table) for what those
columns mean:

| `p_reset_date` | `p_rollover` | kind / reset_kind / intent | rollover_periods | opening reading |
|---|---|---|---|---|
| null | forced false | `prepaid_balance` / `none` / `conserve` | null | **yes** — `remaining_amount = p_amount` |
| set | false | `renewing_allotment` / `fixed` / `maximize` | 0 | no |
| set | true | `prepaid_balance` / `fixed` / `conserve` | 1 | no |

All three: `feed_style='snapshot'` (nothing can emit `transactions` for a
platform no connector knows), `allotment = p_amount` on every branch including
prepaid, `reset_interval` `'1 mon'` on the dated branches, `anchor_at =
p_reset_date`, and `billing_anchor` **always null** — a reset date is the grant
clock, and a grant clock is not a billing day (HeyGen Creator bills annually and
grants monthly). `reset_kind='rolling'` is unreachable here on purpose: a rolling
window is a vendor mechanic nobody can read off a receipt.

**Why a dated branch records no reading.** An opening reading would assert 0%
used against a window the typed anchor says is already mostly elapsed, so
`bucket_status` would badge the dial as at-risk seconds after it was created. No
reading means `remaining` / `used` / `used_percent` are null and `alert_level` is
`no_data` — no history is not a claim of zero.

Its guards raise plain sentences rather than constraint violations; surface
`error.message` verbatim. A blank name or provider, a negative or out-of-range
amount or price, a name matching a `tool_catalog` entry (case-insensitive), or a
custom name you already have. The catalog-shadow message —
`X is already in the catalog — add it from the catalog list so its dial can be
fed automatically` — is a hand-off: catch it and route the user to §4.1.

**And the constraint that outlives all of it:** the tool has `catalog_id NULL`,
so per §2 no slug-addressed reader can ever route to its buckets. Feed it from
Settings, or write to it the §4.4 way.

### 4.4 Direct insert

Insert the
`tools → limit_buckets → ingestion_sources` chain yourself. **This must run AS
YOUR USER: every owner table has `user_id NOT NULL DEFAULT auth.uid()`, so a
bare superuser/SQL-editor insert without a user context FAILS immediately**
(and before this guard such rows were silently invisible under RLS — NULL
never matches `user_id = auth.uid()`). The `set_config` pattern from
`supabase/examples/demo-stack.sql` makes `auth.uid()` resolve to you inside a
superuser session:

```sql
begin;
-- Make auth.uid() return your user for this transaction (superuser path).
-- Get the UUID from Dashboard > Authentication after creating your user.
select set_config('request.jwt.claim.sub', 'YOUR-USER-ID', true);

do $$
declare
  manual_tool uuid; manual_bucket uuid;
begin
  insert into tools (name, provider, plan) values ('Example Manual Tool', 'Example Co', 'Free')
    returning id into manual_tool;
  insert into limit_buckets (tool_id, label, kind, reset_kind, intent, feed_style, unit, allotment)
    values (manual_tool, 'free credits', 'prepaid_balance', 'none', 'conserve', 'snapshot', 'credits', 100)
    returning id into manual_bucket;
  insert into ingestion_sources (bucket_id, method, feasibility, locator)
    values (manual_bucket, 'manual', 'manual', 'typed in by hand');
end $$;
commit;
```

(Through an authenticated client — PostgREST with your JWT — `auth.uid()` is
already you; skip the `set_config` line. Against the local store `auth.uid()` is
a constant and there is no JWT at all.) Remember §2: a tool created this way
has no catalog slug, so the helper's bucket map will never route readings to
it. Feed it manually, or via a writer that resolves the bucket id itself —
select `id from limit_buckets where tool_id = ...` once and cache it, rather
than going through `bucket_slugs`.

Prefer §4.3 to this unless you specifically need a shape the RPC won't produce
(more than one bucket, a `rolling` reset, `feed_style='event'`, a non-monthly
interval). The RPC gets the charge, the ownership columns and the ingestion
source right in one transaction; hand-rolling the chain is where a bucket ends
up with no source and a dial ends up permanently stale. Note also that a direct
insert into `tools` now hits `tools_user_custom_name_key` if the name collides
with a custom tool you already have.

---

## 5. Bucket modeling — the decision table

How the vendor's limit behaves decides the bucket columns
(`bucket_reset_shape` in migration 1 enforces the interval/anchor pairing):

| The limit is… | `kind` | `reset_kind` | `intent` | Also set |
|---|---|---|---|---|
| A **rolling window** ("5h from first use", weekly cap) | `renewing_allotment` | `rolling` | `maximize` | `reset_interval` (`'5 hours'`, `'7 days'`). No `anchor_at`; the live countdown comes from the reading's `resets_at`. |
| A **calendar quota** ("500 credits/month, renews on the 7th") | `renewing_allotment` | `fixed` | `maximize` | `reset_interval` (`'1 mon'`, `'1 day'`, `'1 year'`) **and** `anchor_at` = the real billing day (UTC instant; see the DST caveat in `supabase/README.md`). |
| A **wallet** (prepaid $, drawdown credits, no reset) | `prepaid_balance` | `none` | `conserve` | `reset_interval` null; `allotment` optional — see below; `low_balance_threshold` in bucket units (warning at ≤ threshold, critical at ≤ half, depleted at 0; USD presets default to $5). |
| A **grant that refills on a date AND accumulates** ("1,500 credits/month, what you don't spend carries over") | `prepaid_balance` | `fixed` | `conserve` | `reset_interval '1 mon'` + `anchor_at`; `rollover=true`, `rollover_periods=1`. **Not `maximize`** — nothing is stranded by the clock, so an underutilization flash would be warning about credits that were never at risk. Agent Opus and HeyGen are this shape. |

Supporting choices:

- `feed_style`: `snapshot` when the source reports current state
  (remaining/used/%) — the normal connector case; `event` when you log
  generation events into `transactions` and the view sums them against the
  allotment.
- `unit`: what the numbers mean
  (`tokens`/`requests`/`credits`/`usd`/`messages`/`percent`/`minutes` —
  `minutes` was added to the enum by migration 22).
- `intent` drives the alert direction: `maximize` = use-it-or-lose-it
  (under-use late in the window flashes), `conserve` = real money (spend
  toward the cap warns).
- `allotment` decides whether a dial can be a **ring** rather than a bare
  number. A dial is a fraction, so every unit except `percent` needs a stated
  ceiling before one can be drawn — `percent` is its own denominator, which is
  why those buckets carry `allotment: null` on purpose. On a wallet the ceiling
  is genuinely often unknown and null is honest; but if your source states one,
  record it. Migration 41 exists because an earlier version *invented* a
  denominator for a pool that had none, so: state it when you know it, leave it
  null when you don't, never guess.

Real examples of every row: `supabase/seed.sql` (ChatGPT = rolling,
HeyGen/Copilot = fixed, DeepSeek/Grok = wallet) and migration 42 (HeyGen's two
pools — the monthly grant and the balance that carries).

---

## 6. Test requirement

Every connector ships with proof, in this order:

1. **A redacted fixture.** Capture one real payload into
   `helper/test/fixtures/<tool>.sample.<ext>` — see
   `helper/test/fixtures/rollout-rate-limits.sample.jsonl` for the style
   (one real Codex rollout line, ids zeroed). Strip tokens, account ids,
   emails, cookie values; keep the structure and real-shaped numbers.
   (`prompts/capture-a-fixture.md` has the full redaction procedure.)
2. **A `node --test` case** in `helper/test/<tool>.test.mjs` that parses the
   fixture and asserts the emitted rows: correct `tool` slug, byte-exact
   `bucketLabel`s, the metric values, `measured_at` from the payload (not
   `now()`), `via`, `confidence`. Mirror `helper/test/codex.test.mjs`: inject
   the clock and the data path (`{ sessionsDir, now }`-style options) so tests
   are deterministic and touch nothing real. `cd helper && node --test` must
   pass.
3. **A `--dry-run` proof before any write.**
   `node src/index.mjs --dry-run` reads every registered reader and prints the
   would-be readings without touching the database. Your tool's dials must
   appear there, with sane values, before the first real run.

---

## 7. Definition of done

A connector is done when all of these hold:

- [ ] `node --test` passes in `helper/` including your new fixture-backed test.
- [ ] `node src/index.mjs --dry-run` prints your dials with correct values.
- [ ] The tool is registered (§4) and one real run writes: the log says
      `wrote N reading(s)` — not `skip <slug>::<label> — no bucket`.
- [ ] `bucket_status` shows the dial live: `select label, remaining, used_percent,
      is_stale, alert_level from bucket_status` returns your bucket with
      `is_stale = false`.
- [ ] Nothing was touched outside `helper/src/readers/` (+ its one-line
      registration in the `readers` array in `helper/src/index.mjs`),
      `helper/test/`, and the user's own database. No new dependencies
      (Node built-ins only). No secrets in any committed file.

That last checklist doubles as the **review checklist** when an agent built
the connector for you: the agent ran with your database credentials, so verify
its diff touches only those paths, reads only the sources it claimed, and
writes only `readings`.
