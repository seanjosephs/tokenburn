# Prompt: capture a redacted fixture

Every connector test runs against a captured real payload, not a hand-typed
guess — vendors' actual JSON always differs from what anyone remembers. This
prompt snapshots one payload safely. Paste it before (or as step 1 of)
prompts/new-connector.md.

---

Capture ONE real payload from `<<tool / endpoint / file path>>` into
`helper/test/fixtures/<tool>.sample.<ext>` for Tokenburn, following these
rules exactly.

## Capture

- **Local file source:** copy the smallest slice that exercises the parser —
  for line-oriented logs, the one line (or few lines) carrying the quota
  object, not the whole file. Keep the vendor's exact formatting; do not
  pretty-print a JSONL line.
- **HTTP source:** one `curl` of the real endpoint with my key, body saved
  verbatim. Show me the curl command before running it; it must be a GET/read
  endpoint only.
- Keep the file tiny (ideally < 2 KB) and byte-faithful in structure: same
  field names, same nesting, same types.

## Redact — remove, don't just obscure

Replace with obvious placeholders or zeros:

- API keys, tokens, cookies, session ids, `Authorization` values — must not
  appear even truncated.
- Account ids, org/workspace ids, user UUIDs, emails, usernames, display names.
- Absolute home paths containing a username.
- Any conversation/session content that rode along in the payload — fixtures
  carry quota structure, not my data.

Keep (these make the fixture useful):

- The full JSON structure and field names.
- Real-shaped metric values (`used_percent`, balances, window minutes) —
  rounding is fine, zeroing is fine if the test asserts zeros.
- Timestamps — real or plausible; the test will pin `now` relative to them,
  so note the capture instant in the test (see the `fixtureNow` pattern in
  `helper/test/codex.test.mjs`).

Existing examples of the style:
`helper/test/fixtures/rollout-rate-limits.sample.jsonl` (one real Codex
rollout line, token counts zeroed) and
`extension/fixtures/claude-message-limit.sample.json`.

## Verify before adding

1. `grep` the fixture for my username, email, and any key prefix the vendor
   uses (`sk-`, `xai-`, `Bearer`, …) — zero hits.
2. Confirm the parser under test still extracts the expected values from the
   redacted file (redaction must not have broken the structure).
3. Show me the final fixture content in full before writing the test against
   it — it is small enough to eyeball, and I am the last line of defense on
   leaks.
