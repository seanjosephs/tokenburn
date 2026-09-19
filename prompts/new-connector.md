# Prompt: build a new Tokenburn connector

Copy everything below the line into your coding agent (Claude Code, Codex,
Cursor, …) from the repo root. Fill the three `<<…>>` blanks first. The
constraint list doubles as YOUR review checklist afterwards — the agent runs
with your database credentials, so check its work against every line.

---

You are building a read-only connector for Tokenburn, an AI burn-rate
dashboard backed by my own Supabase.

**Input:**
- Tool: `<<tool name>>`
- How its quota is exposed: `<<local file at path X / HTTP API endpoint Y with
  an API key / response headers / manual>>`
- Catalog status: `<<already in tool_catalog as slug 'Z' / not in the catalog>>`
  (check with `cd helper && node src/index.mjs --list-catalog`)

**Output:** a reader module in `helper/src/readers/`, registration SQL (when
the tool is not already instantiated), and a passing test. You must never
write anything to the database except rows in the `readings` table.

## The contract

Read @docs/CONNECTOR-CONTRACT.md first and follow it exactly. Do not build
from memory. Non-negotiables from it:

1. **Reader shape:** an async function returning
   `Array<{ tool, bucketLabel, used_amount?, remaining_amount?, used_percent?,
   resets_at?, measured_at?, via, confidence, raw? }>` — at least one metric
   per row (`readings_has_some_value`), unit lives on the bucket not the
   reading, `via` from the `ingest_method` enum, `confidence` honest per the
   ladder (measured / reconstructed / scraped / manual).
2. **Addressing is inviolable:** readings route by the exact string
   `'<catalog slug>::<bucket label>'` (`readingKey()` in `helper/src/rows.mjs`,
   `bucketMap()` in `helper/src/supabase.mjs`). `tool` must byte-for-byte
   equal `tool_catalog.slug`; `bucketLabel` must byte-for-byte equal
   `limit_buckets.label`. A mismatch is logged as
   `skip <key> — no bucket` and dropped — no error, no write. A tool with no
   catalog entry never appears in the bucket map at all.
3. **`measured_at` is the observation time, never `now()`.** Stamp it from the
   payload's own timestamp (or file mtime); skip windows whose `resets_at` has
   already passed.
4. **Auth:** the pipeline signs in via
   `POST {url}/auth/v1/token?grant_type=password` with the anon key (already
   implemented in `helper/src/supabase.mjs` — reuse, don't reimplement) and
   writes with the user JWT. NEVER use or ask for a `service_role` key. Any
   vendor API key is read from `helper/local-config.json` (gitignored) or an
   env var, sent only to that vendor, never committed.

## Reference implementation

Mirror `helper/src/readers/codex.mjs`: a pure function with zero I/O beyond
reading its source, injectable options (`{ sessionsDir, now }`-style) for
deterministic tests, Node built-ins only. Register it with one line in the
`readers` array in `helper/src/index.mjs`
(`{ name: "<tool>", run: (cfg) => read<Tool>Readings(cfg) }`) — `cfg` is the
loaded config, where your API key lives if you need one.

## Registration (one-time setup, not connector runtime)

- **Catalog tool:** `node src/index.mjs --instantiate <slug> [--plan <plan>]`.
  A double instantiate raises `unique_violation` — that means it already
  exists; do not work around it by renaming.
- **Not in the catalog:** follow contract §4.2a — add `tool_catalog` +
  `catalog_bucket_templates` rows (SQL editor as postgres is fine for these
  two shared tables), then `--instantiate`. Model the bucket with the decision
  table in contract §5 (rolling window → `renewing_allotment/rolling/maximize`;
  calendar quota → `renewing_allotment/fixed` + `anchor_at` = billing day;
  wallet → `prepaid_balance/none/conserve` + `low_balance_threshold`).
- Any direct insert into `tools`/`limit_buckets`/`ingestion_sources` must run
  as MY user (`user_id NOT NULL DEFAULT auth.uid()` — superuser inserts
  without a user context fail): use the `set_config('request.jwt.claim.sub',
  '<my-user-id>', true)` pattern from `supabase/examples/demo-stack.sql`.
  Show me this SQL before running it.

## Tests + proof (required, in order)

1. Capture one real payload into `helper/test/fixtures/<tool>.sample.<ext>`,
   redacted (see `rollout-rate-limits.sample.jsonl` and
   prompts/capture-a-fixture.md).
2. Write `helper/test/<tool>.test.mjs` (`node --test`, mirror
   `helper/test/codex.test.mjs`) asserting the parsed readings: exact slug and
   labels, metric values, `measured_at` from the payload. `cd helper &&
   node --test` must pass.
3. Prove with `node src/index.mjs --dry-run` BEFORE any write, and show me the
   output.

## Definition of done

- [ ] `node --test` passes, including the new fixture test.
- [ ] `--dry-run` prints the new dials with sane values.
- [ ] One real write lands: log says `wrote N reading(s)`, not `skip … — no bucket`.
- [ ] `select label, remaining, used_percent, is_stale, alert_level from
      bucket_status` shows the dial with `is_stale = false`.
- [ ] Diff touches ONLY `helper/src/readers/` + the one-line `readers[]`
      registration in `helper/src/index.mjs` + `helper/test/`; database
      changes only in my own DB. No new dependencies. No secrets in any file
      you created. Root README.md untouched.

If anything in the live code contradicts these instructions, stop and tell me
instead of improvising.
