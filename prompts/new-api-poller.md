# Prompt: connector variant, HTTP API poller (vendor API key)

For tools whose quota is a JSON endpoint behind a local API key (DeepSeek
`GET /user/balance`, Runway credit balance, GitHub Copilot billing API). Note:
HeyGen has no API poller on purpose (see root README). Use
`prompts/new-connector.md` as the base; this file adds the poller-specific
instructions. Paste both, or paste the base and append the block below.

---

This connector is an **HTTP poller**: it calls one vendor endpoint with my API
key and turns the JSON response into readings. In addition to everything in
prompts/new-connector.md and @docs/CONNECTOR-CONTRACT.md:

## Key handling (hard constraints)

- All shipped API pollers live in `helper/src/readers/api-pollers.mjs`. Add the
  new entry to `OBSERVED` there (which automatically feeds `API_KEY_TOOLS`,
  **Find my tools** in `helper/src/discover.mjs`, and **Also reported** via
  `helper/src/observe.mjs`).
- Read the vendor API key from `config.apiKeys.<name>` in `local-config.json`
  (gitignored; checkout copy `helper/local-config.json`, installed app copy
  `~/Library/Application Support/Tokenburn/local-config.json`). Document the
  key in `helper/local-config.example.json`.
- The key is sent ONLY to the vendor's own API host, over HTTPS, in the header
  the vendor documents. It never goes to the store, never into a fixture, never
  into any committed file, never into logs.
- If the key is missing, skip quietly (do not throw the whole pipeline down).

## Poller specifics

- Use global `fetch` (Node built-in). Zero dependencies.
- Structure: an exported pure parse function
  (`parse<Tool>(json, { now }) -> readings[]`) plus a thin fetch wrapper that
  calls it. Tests target the parse function with the fixture; the network is
  never touched in tests.
- `measured_at`: prefer a timestamp in the response body; otherwise stamp the
  fetch completion time explicitly. Never leave it to the DB default.
- Emit the metric the endpoint actually returns (contract §1.2): a balance
  endpoint → `remaining_amount`; a usage endpoint → `used_amount`; convert
  nothing.
- `via: 'api_endpoint'` (or `'api_header'` if the data comes from response
  headers), `confidence: 'measured'`.
- Wallets (`prepaid_balance`) have no `resets_at`; omit it. If the endpoint
  reports a renewal timestamp for a fixed cycle, pass it through as ISO.
- Attach the (redacted-safe) response body as `raw` for debugging.
- Poll cadence: the helper runs every 300s by default. If the endpoint is
  rate-limited or the balance moves slowly, set the bucket's
  `ingestion_sources.cadence_seconds` to your real cadence so the 3× staleness
  rule stays honest; the helper's change-detection already skips unchanged
  balances and heartbeats every 450s.

## Fixture

`helper/test/fixtures/<tool>.sample.json`: one real response body, with
account ids/emails/keys replaced per prompts/capture-a-fixture.md. The test
asserts the parse function's output against it.
