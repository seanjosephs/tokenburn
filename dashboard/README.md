# `dashboard/` : Tokenburn UI (no build step)

Zero-build React 18 + Tailwind frontend served straight from `local/src/server.mjs` at `http://127.0.0.1:6601/`. Every script, font, and logo is vendored under `dashboard/vendor/`, so the dashboard makes zero third-party network requests and works offline.

## Entrypoints

| File | Purpose |
|---|---|
| `index.html` + `src/app.js` | Main window: **Ultra** (daily dials, pool rings, credit rail, focused detail, in-place **Edit layout**) and **Settings** (**Active**, **Add a tool**, **Archive**, inline accordion drawer, **Find my tools**, **Also reported**). |
| `compact.html` + `src/compact.js` | Menu-bar popover (and fullscreen kiosk via `compact.html?kiosk=1`), plus the canvas renderer that pushes 2-frame PNG strips to the macOS tray (`src/strip.js`). |
| `cannot-start.html` | Fallback screen when the local store cannot start (missing Node, port in use, slow startup). |

## Source modules

Pure ES modules under `src/` hold all decision logic and run directly under `node --test`:

| Module | Owns |
|---|---|
| `src/derive.js` | Headroom, pace state ladder (`STATE_META`), `BRAND` colors, `VISIT_URL`, `openUrlFor`, `subscriptionsOf`, True Cost, `creditStaleLabel`, `cliUnfedNote`, `extensionNeedsSetup`. |
| `src/ultra-lib.mjs` | Stage dial/pool partitioning, band geometry, credit chips, reset-credit badges, and in-place Ultra layout editing helpers. |
| `src/subs.js` | Subscription identity keys, `presetDraft`, `planEditorSeed`, `priceProvenance`, `periodRibbon`, `restateDraft`, custom tool validation, Settings helpers. |
| `src/catalog.js` | Plan catalog (`CATALOG`), `planOptions`, `planDisplayName`, `defaultPlanName`, `resolvePlan`, per-plan verification dates (`catalogAsOf`). |
| `src/strip.js` | Menu-bar strip layout (`layoutStrip`) and 2x canvas painter (`drawStrip`, `renderStripFrames`). Brand-colored service logos + `"E"` tag for Claude Enterprise + pace-colored `%` and glyph. |
| `src/menubar-lib.mjs` | Per-tool menu-bar window preference (`5-hour`, `weekly`, `most constrained`) and hide toggles. |
| `src/compact-lib.mjs` | Popover ordering (use-first), row model, countdown formatting, wake/refresh targets. |
| `src/discover-lib.mjs` | Transforms `POST /helper/discover` output into the **Find my tools** card rows. |
| `src/observed-lib.mjs` | Transforms `source_observations` rows into the **Also reported** tab. |
| `src/store-client.mjs` | Minimal `fetch` client speaking the local store's `/rest/v1` API. |
| `src/app.js` | React + `htm` tagged-template renderer for `index.html`. |

## Previewing edits without rebuilding the Mac app

`/Applications/Tokenburn.app` serves the bundled copy inside its `.app` resources. To preview checkout edits live against a scratch store (without touching your real data on port `6601`):

```bash
TOKENBURN_DASHBOARD="$PWD/dashboard" \
TOKENBURN_DATA_DIR=/tmp/tokenburn-scratch \
TOKENBURN_PORT=6799 \
node local/src/server.mjs
```

Then open `http://127.0.0.1:6799/` (or `/compact.html`). Refreshing picks up edits immediately because `local/src/server.mjs` sends `Cache-Control: no-store`.

## Guardrails and tests

Run from the repo root:

```bash
node --test dashboard/test/*.test.mjs
```

Key automated checks:
- `dashboard/test/no-em-dash.test.mjs`: blocks prose em dashes across catalog labels, dashboard/extension UI sources, `compact.html`, and public Markdown docs.
- `dashboard/test/logos.test.mjs`: checks every entry in `dashboard/vendor/logos/manifest.mjs` exists and every mapped PNG has transparent corners (no baked-in background boxes).
- `dashboard/test/settings-workspace.test.mjs`: checks Settings structure, migration/preset/catalog doc counts, and wiring contracts.
- `dashboard/test/strip.test.mjs`: checks brand-colored menu-bar layout, Claude Enterprise `"E"` tag, overflow flashing frames, and renewal badges.
