# Prompt: connector variant — local file reader (glob + parse)

For tools that write their own state to disk (the Codex pattern:
`~/.codex/sessions/**/rollout-*.jsonl` carries live `rate_limits`). Use
prompts/new-connector.md as the base; this file adds the file-reader-specific
instructions. Paste both, or paste the base and append the block below.

---

This connector is a **local file reader**: it finds the tool's own log/state
files on disk and extracts the latest quota snapshot. The reference
implementation IS this variant — `helper/src/readers/codex.mjs` — so mirror it
closely. In addition to everything in prompts/new-connector.md and
@docs/CONNECTOR-CONTRACT.md:

## File-reader specifics

- Default the root directory from `homedir()` (like `DEFAULT_SESSIONS_DIR` in
  codex.mjs) but take it as an injectable option so tests point at a temp dir.
  Walk with `readdirSync`/`statSync` and a filename regex — no glob libraries,
  Node built-ins only.
- Newest-first: sort candidate files by mtime and take the freshest one that
  actually contains the data; fall back through a bounded few (codex.mjs uses
  8), not the whole tree.
- Within a file, take the LAST relevant entry — logs append, and the last
  occurrence is the current state.
- Parse defensively: skip unparseable lines, tolerate missing fields, use a
  cheap substring pre-filter before `JSON.parse` on large line-oriented files.
- **`measured_at` comes from the file's own record timestamp, falling back to
  file mtime — NEVER `now()`.** A days-old log must not masquerade as a fresh
  measurement; the dashboard's staleness detection depends on this. This is
  the single most common way to build a lying dial.
- Skip lapsed windows: if the record carries a reset instant that has already
  passed, the reading describes a window that ended — drop it (codex.mjs does;
  contract §1.3 explains why).
- Handle both absolute (`resets_at` epoch seconds) and relative
  (`resets_in_seconds` from the record timestamp) reset shapes if the vendor
  has both across versions.
- A missing directory or empty tree returns `[]`, silently — the tool may
  simply not be installed on this machine.
- `via: 'local_file'`, `confidence: 'measured'` (the vendor wrote the number
  itself). If you RECONSTRUCT state by aggregating raw usage records instead
  of reading a vendor-computed number, that is `confidence: 'reconstructed'`.

## Fixture

`helper/test/fixtures/<tool>.sample.<ext>` — a minimal real file (or the
relevant lines of one), redacted per prompts/capture-a-fixture.md. Tests build
a temp directory tree around it (see `sessionsDirWith()` and the fixture test
in `helper/test/codex.test.mjs`), inject `now`, and assert labels, values,
`measured_at`, and lapsed-window skipping.
