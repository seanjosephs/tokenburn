# `local/` — the Tokenburn store

Tokenburn's backend, running on your own machine. No account, no project, no keys,
no login.

```bash
node local/src/server.mjs
# Tokenburn local store  ->  ~/Library/Application Support/Tokenburn/pgdata
# API + dashboard        ->  http://127.0.0.1:6601/
```

That one process is the whole backend: it holds the data, serves the API, and
serves the dashboard.

## What it actually is

**Real Postgres.** [PGlite](https://pglite.dev) is PostgreSQL compiled to
WebAssembly, running against a directory on disk. The schema is not a port — the
same `db/migrations/*.sql` are applied unmodified, views and PL/pgSQL
functions included.

That equivalence was measured, not assumed. A differential test ran the identical
scenario against PGlite 18.3 and Postgres 17.6, interleaved so same-engine and
cross-engine comparisons spanned comparable wall-clock gaps, and compared 14
relations column by column. Every column that varied across engines varied exactly
as much across two runs of the *same* engine — i.e. it was time, not semantics.
No semantic divergence was found.

## Layout

| File | Does |
|---|---|
| `src/db.mjs` | Opens the store, applies migrations incrementally, seeds the catalog once |
| `src/postgrest.mjs` | Translates the PostgREST query subset into SQL |
| `src/server.mjs` | HTTP on loopback; serves the API and the dashboard |
| `src/origin.mjs` | Which browser origins and Host names the server answers; everything else is 403 |
| `src/backup.mjs` | Dumps the store to one file, and restores one back |
| `src/run-sql.mjs` | Applies a `.sql` file to the store (there is no `psql` here) |
| `test/*.test.mjs` | Regression suites, one per migration that earned one |

Reopening an existing store applies only migrations it has not seen —
`tokenburn_schema_version` tracks them — so startup is cheap and idempotent.
There are 66 of them, plus `seed.sql`, which is tracked by the same table under
its own sentinel rather than by "is `tool_catalog` empty" — later migrations add
catalog rows, so emptiness stopped being a reliable signal.

The suites here apply the **real** migrations against a throwaway PGlite store,
which is why they are the slowest in the repo (~35s for 152 tests) and the only
place a SQL change can be tested. Run them **from the repo root** — the paths inside are
repo-relative:

```bash
node --test local/test/*.test.mjs
```

## The API surface

Deliberately small: only what the dashboard, helper, and extension actually issue.
It is a PostgREST *subset*, not a reimplementation. The dashboard's client
(`dashboard/src/store-client.mjs`), the helper's and the extension's are each a
few `fetch` calls against it.

- `GET /rest/v1/{relation}` with `select`, `order`, `limit`, `offset`, and the
  filters `eq` `neq` `gt` `gte` `lt` `lte` `like` `ilike` `in` `is`
- `POST /rest/v1/{relation}` — insert, plus upsert via `on_conflict=` and
  `Prefer: resolution=merge-duplicates`
- `PATCH` / `DELETE /rest/v1/{relation}` — a filter is required; an unfiltered
  write is refused rather than applied to every row
- `POST /rest/v1/rpc/{function}` — named arguments. Only the arguments you supply
  are passed, so SQL defaults still apply
- `GET /healthz` — engine, data directory, migrations applied this boot
- `POST /helper/discover`: runs `helper --discover --json` and returns its JSON:
  what is on this machine per catalog preset, and whether each is on the board
  (shape in `helper/src/discover.mjs`)
- `POST /helper/run`: runs the helper once and returns `{ ok, code, wrote, log }`,
  `log` being the last 40 lines it printed

The two `/helper/*` routes take `POST` only (`GET` is `405`), and the request body
and query string are never read: the helper is started with a fixed command line
and this store's own address, whatever the caller sent. One helper runs at a time
(`409` while one is running), and one still running after 60 seconds is stopped
(`504`).

**Not supported:** resource embedding (`tools!inner(...)`). Migration 37 adds the
`bucket_slugs` view so the helper and extension express those joins in SQL instead.

Relation and column names are validated against the live catalog and every value
is bound as a parameter, so a crafted query name returns `unknown relation`
rather than reaching the database.

### RPCs

The dispatcher resolves a function by **`proname` alone** and then binds your
named arguments against whichever `pg_proc` row Postgres returned first. Two
consequences that are load-bearing:

- **Overloads are unaddressable.** A second function with the same name would
  make which implementation you reach a coin flip, and silently drop every
  argument absent from the row that won. This is why migration 44 added
  `onboard_custom_subscription` as a sibling of `onboard_subscription` rather
  than a second signature of it.
- **Only the keys present in your args object are sent**, so a SQL default still
  applies to anything you omit. Passing an explicit `null` **overrides** the
  default — omit the field instead.

The onboarding pair the dashboard calls:

| RPC | Migration | Returns |
|---|---|---|
| `onboard_subscription(p_slug, p_plan_label, p_cadence, p_price, p_plan_catalog_id, p_catalog_as_of, p_billing_anchor, p_managed_via)` | 33 | `(tool_id, subscription_id)` |
| `onboard_custom_subscription(p_name, p_provider, p_amount, p_unit, p_reset_date, p_rollover, p_price, p_cadence, p_plan_label, p_managed_via)` | 44 | `(tool_id, subscription_id, bucket_id)` |

`onboard_custom_subscription` is the path for a platform that has **no catalog
entry**. `p_name` and `p_provider` are required; everything else has a default.
It writes the tool, one `limit_buckets` row, its `ingestion_sources` row
(`manual`/`manual`) and the `subscriptions` + `subscription_tools` pair in one
transaction, deriving the bucket shape from two answers:

| `p_reset_date` | `p_rollover` | kind / reset_kind / intent | opening reading |
|---|---|---|---|
| null | — (forced false) | `prepaid_balance` / `none` / `conserve` | yes, `remaining_amount = p_amount` |
| set | false | `renewing_allotment` / `fixed` / `maximize` | no |
| set | true | `prepaid_balance` / `fixed` / `conserve`, `rollover_periods = 1` | no |

All three write `feed_style='snapshot'`, `allotment = p_amount`, and
`billing_anchor = null` — a reset date is the *grant* clock, not the billing day.
A dated branch deliberately records no reading: a fabricated "0% used" against a
window the typed anchor says has already mostly elapsed would badge the dial as
at-risk the second it exists.

Its guards raise plain sentences, not constraint violations — a blank name or
provider, a negative or out-of-range amount or price, a name that matches a
`tool_catalog` entry (steered to the catalog picker instead), or a custom name
you already have. A partial unique index, `tools_user_custom_name_key on
public.tools (user_id, lower(name)) where catalog_id is null`, backs the last one
even against a direct `POST /rest/v1/tools`; migration 6's older
`(user_id, catalog_id, name)` key never covered `catalog_id`-null rows, because
Postgres unique indexes treat NULLs as distinct.

**A custom tool cannot be fed by the helper or the extension.** Both address a
bucket as `<catalog slug>::<label>` off the `bucket_slugs` view, which INNER
JOINs `tool_catalog` — so a `catalog_id`-null tool produces no rows there and
none of its buckets is reachable. Its readings are typed in from Settings.

## Auth

There isn't any. The server binds to `127.0.0.1` only, `auth.uid()` is a
constant, and no client sends a credential. There is no `/auth/v1`: nothing
signs in. `src/origin.mjs` decides which browser origins may call it.

The schema's RLS policies are left in place, unused: migrations are not edited
after they ship, and nothing evaluates the policies.

## Where your data lives

`~/Library/Application Support/Tokenburn/pgdata`, overridable with
`TOKENBURN_DATA_DIR`. Time Machine covers that path already.

**Do not put the live directory in Dropbox, Drive, or iCloud.** Sync engines copy
files mid-write, and a Postgres data directory is many files plus a WAL; a synced
copy will look fine and fail on restore. Back up a *dump* instead — one file,
written once and closed, is safe to sync anywhere:

```bash
# stop the store first: it holds a single connection to the directory
node local/src/backup.mjs dump ~/Backups/tokenburn.tar.gz
node local/src/backup.mjs restore ~/Backups/tokenburn.tar.gz
```

Both refuse to run while the API port answers, rather than racing the live
store. `restore` refuses to write over an existing store until you add
`--force`, and even then it **renames** the old directory aside — a restore
never deletes a store.

## Running SQL against it

There is no `psql`: the engine only exists inside this process. To apply a file —
the demo stack, a one-off correction, anything the PostgREST subset cannot
express — stop the store and use the runner:

```bash
node local/src/run-sql.mjs db/examples/demo-stack.sql
```

## There is no hosted mode

The helper and the dashboard read the store on this machine and nothing else. A
`url` in `local-config.json` may name a different loopback port, and the helper
refuses anything that is not on this machine rather than quietly sending your
readings to it.
