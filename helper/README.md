# `helper/` : local reader helper (zero dependencies)

Zero-dependency Node process that reads local CLI quotas, session logs, and optional read-only API endpoints, then writes changed readings and observations to Tokenburn's loopback store (`http://127.0.0.1:6601`). It refuses any non-loopback store URL.

## CLI flags

Run from `helper/` (or pass `helper/src/index.mjs` from the repo root):

| Command | Does |
|---|---|
| `node helper/src/index.mjs` | Read all configured sources once and write changed readings. |
| `node helper/src/index.mjs --dry-run` | Print live readings and activity summary without writing. |
| `node helper/src/index.mjs --watch[=secs]` | Loop on an interval (default 300s). |
| `node helper/src/index.mjs --discover [--json]` | Report which catalog CLIs, login folders, and configured API keys exist on this machine (never reads file contents, adds nothing). |
| `node helper/src/index.mjs --list-catalog` | Print catalog slugs available for `--instantiate`. |
| `node helper/src/index.mjs --instantiate <slug> [--plan <name>]` | Create a tool and its buckets (without setting a billing plan or price; prefer Settings for full onboarding). |
| `node helper/src/index.mjs --activity-backfill[=days]` | Re-emit local activity cache rows (default 30 days). |
| `node helper/src/index.mjs --import-token-usage [path]` | Import manual first-party token-usage exports (default `helper/local-token-usage.json`). |

Schedule it every 5 minutes on macOS with `cd helper && ./schedule/install.sh 300` (remove with `./schedule/uninstall.sh`).

## Config and state paths (`src/paths.mjs`)

- **From a checkout**: reads `helper/local-config.json` and stores change-detection cache in `helper/local-state.json`.
- **From the installed `.app` bundle**: reads `~/Library/Application Support/Tokenburn/local-config.json` and stores state in `~/Library/Application Support/Tokenburn/`.
- **Overrides**: `TOKENBURN_HELPER_CONFIG`, `TOKENBURN_HELPER_STATE`, and `TOKENBURN_STORE_URL` (loopback only).
- **Binary overrides**: set `binPath` in `local-config.json` or export `TOKENTOOL_CLAUDE_BIN`, `TOKENTOOL_CODEX_BIN`, or `TOKENTOOL_ANTIGRAVITY_BIN`.

If you ever point the helper at a different store, delete `local-state.json` first so cached change-detection hashes do not skip writing readings to the new database.

## Modules

| File | Responsibility |
|---|---|
| `src/readers/claude-sdk.mjs` | Zero-cost `get_usage` control request against the `claude` CLI (5-hour, weekly, Fable, extra allowance). Supports a second Enterprise/Team login in `~/.claude-enterprise` via `CLAUDE_CONFIG_DIR`. |
| `src/readers/claude-statusline.mjs` | Reads `~/.claude/rate_limits.json` written by `statusline/tokenburn-statusline.mjs` (terminal fallback). |
| `src/readers/claude.mjs` | Local JSONL reconstruction fallback (`confidence: reconstructed`). |
| `src/readers/codex-app-server.mjs` | Calls `codex app-server` (`account/rateLimits/read`) for ChatGPT weekly cap, `codex credits`, and `rateLimitResetCredits`. |
| `src/readers/codex.mjs` | Local Codex rollout-log fallback. |
| `src/readers/codex-tokens.mjs` | Daily token volume rollup from `~/.codex/sessions` and `~/.codex/archived_sessions`. |
| `src/readers/antigravity.mjs` | Reads `agy usage --json` when the Antigravity CLI is installed. |
| `src/readers/api-pollers.mjs` | Best-effort read-only API pollers driven by `config.apiKeys`: `deepseek`, `runway`, `mistral`, `grok`, `kling`, `cursor`, `github` (fine-grained read-only PAT). HeyGen has no API poller on purpose (see root README). DeepSeek skips non-USD balances. |
| `src/readers/activity.mjs` | Mines local session logs for daily active days, sessions, projects, and hands-on minutes. |
| `src/readers/gemini-activity.mjs` | Derives Gemini active days from rises in scraped `used_percent` readings. |
| `src/observe.mjs` | Records unmapped JSON fields from CLI/API replies into `source_observations` (**Also reported** in Settings). |
| `src/discover.mjs` | Powers **Find my tools** across 15 presets and 10 CLI binaries (`claude`, `codex`, `agy`, `cursor`, `gh`, `grok`, `devin`, `gemini`, `wrangler`, `supabase`), checking existence only. |

## Adding a new API poller or reader

1. Before writing code, check if **Capture this page + Track** in the Chrome extension covers the tool with zero code.
2. For a JSON API poller, add the entry to `OBSERVED` in `src/readers/api-pollers.mjs` (which automatically updates `API_KEY_TOOLS` and **Find my tools**), read the key from `config.apiKeys.<name>`, document the key in `local-config.example.json`, and pass redacted fixtures into `test/api-pollers.test.mjs`.
3. See [docs/CONNECTOR-CONTRACT.md](../docs/CONNECTOR-CONTRACT.md) and [prompts/new-connector.md](../prompts/new-connector.md) for the full contract and coding-agent prompts.

## Tests

Run from the repo root:

```bash
node --test helper/test/*.test.mjs
```
