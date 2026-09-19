# Release verification

What was actually run before this was offered to anyone else, and what came
back. Everything below was executed against a **clean export of a committed
revision** into a scratch directory — not the development checkout — with an
**empty data directory**, so it is a stranger's first run and not a machine that
already worked.

Re-run any of it yourself. That is the point of writing it down.

**Revision verified:** `494a852` (tree state before this release commit)
**Date:** 2026-09-19 · **macOS** 25.6.0 (Darwin) · **Node** v24.17.0 · **npm** 11.13.0
**Toolchain for the desktop build:** rustc 1.96.1, cargo 1.96.1, tauri-cli 2.11.4

---

## Install from nothing

| Check | Result |
|---|---|
| `npm install` in `local/` | 1 package added (PGlite), 0 vulnerabilities, 0.6s |
| first start against an empty data dir | `applied 56 new migration(s)` |
| `/healthz` | `{"ok":true,"engine":"pglite","migrationsRun":56}` |
| catalog presets seeded | **26** |
| tools / subscriptions on a fresh store | **0 / 0** — nothing is invented |
| dashboard served | HTTP 200, 40,580 bytes |
| generated `local-config.js` | `anonKey:"local"`, `local:true` — no secret |
| `/auth/v1/token` | inert `local-no-auth` session, fixed user id |
| dashboard rendered in a browser | wordmark, ULTRA/SETTINGS, dials — **no console errors** |

## Onboarding, readings, staleness

| Check | Result |
|---|---|
| `onboard_subscription` (catalog preset) | tool + subscription created |
| `onboard_custom_subscription` (invented tool) | tool + subscription + bucket created |
| dated non-rolling custom shape | `renewing_allotment`/`fixed`, **no opening reading** — as documented |
| manual reading typed in | 320/500 → 36% used, `alert_level: ok` |
| a custom tool in `bucket_slugs` | **absent** — confirms a custom dial is unaddressable, not merely unfed |
| fresh `measured` reading, window open | 63% used, not stale, 259,199s left |
| non-manual reading, pipeline last checked 10 days ago | `is_stale: true`, last number still shown |
| manual reading backdated 7 weeks | `is_stale: false` — **manual never rots**, as documented |

## Backup and restore

| Check | Result |
|---|---|
| dump while the store is running | **refused**, exit 1, names the live data dir |
| dump with the store stopped | 5.3 MB tarball |
| restore over an occupied store without `--force` | **refused**, exit 1 |
| store directory moved away (simulated total loss) | — |
| restore from the dump | 57 schema entries (56 migrations + seed sentinel) |
| restart and re-read | **all 5 dials and 4 readings intact**, including the custom tool |

## Helper and its LaunchAgent

Verified with `HOME` redirected to a scratch directory and `launchctl` replaced
by a recording stub, so the real user's agent was never touched. The emitted
plist was then loaded into launchd **for real** under a throwaway label with
`/usr/bin/true` as its program, to prove the shape is loadable.

| Check | Result |
|---|---|
| `install.sh 900` run unmodified | wrote the plist, called `launchctl unload` then `load` |
| Node path chosen | a **stable** path, not the ephemeral version-manager one — the guard works |
| helper path in the plist | derived from the script's own location; no absolute user path |
| `plutil -lint` | OK |
| plist shape loaded into launchd | loaded (pid assigned, status 0), unloaded, gone |
| `uninstall.sh` run unmodified | unloaded and removed the plist |
| `helper --dry-run` against a scratch store | ran end to end; store still had exactly its 4 pre-existing readings — **wrote nothing** |

## Chrome extension

| Check | Result |
|---|---|
| `manifest.json` parses | OK |
| files the manifest references | 15 referenced, **0 missing** |
| every `src/**/*.js` as an ES module | all parse |
| `eval` / `new Function` / remote script URLs | **none** — MV3-clean |

## Desktop app

| Check | Result |
|---|---|
| `stage-resources.sh` | staged 29 MB; 56 migrations; `local-config.js` correctly excluded |
| `cargo tauri build --bundles app` from the clean export | succeeded |
| bundle size | **42 MB** |
| runtime staged inside the bundle | `dashboard`, `helper`, `local`, `supabase` + 56 migrations |
| `codesign --verify --deep --strict` | `valid on disk`, `satisfies its Designated Requirement` |
| notarization | **absent by design** — ad-hoc signed, first launch needs confirming |

## Tests

Run from the clean export, from the repo root:

| Suite | Tests | Failures |
|---|---|---|
| `dashboard/test` | 571 | 0 |
| `local/test` (applies the real 56 migrations, ~29s) | 140 | 0 |
| `extension/test` | 50 | 0 |
| `helper/test` | 99 | 0 |
| **total** | **860** | **0** |

Re-run after every change in this release: same counts, still 0 failures.

## The shipped example

`supabase/examples/demo-stack.sql` was **found broken** during this pass — it
referenced a catalog slug that migration 16 folded into another one, so it
failed on the first statement against any current store. It was rewritten
against the live schema and re-verified:

| Check | Result |
|---|---|
| applied to a fresh empty store | succeeded |
| dials produced | 5, one in each state the instrument draws |
| ChatGPT weekly cap | 41% used, 14h left → **`underutilized`** |
| Grok prepaid | $4.00 → **`warning`** |
| Flow / custom credits / overflow wallet | `ok` |
| charges recorded for True Cost | 4 subscriptions |
| rendered in a browser | orange ring with the flame, credit rail carrying all three balances, **no console errors** |

## The release payload itself

Built by `release/make-public-bundle.sh` from the committed release revision,
then unpacked into a scratch directory and installed from, as a stranger would.

| Check | Result |
|---|---|
| files | 408 tracked → **393 published** (15 excluded, each with a reason in `EXCLUDE.txt`) |
| private files present | **none** — AGENTS/CLAUDE/GEMINI.md, `.claude/`, `docs/superpowers/`, mockups all absent |
| clone path rewritten | `github.com/seanjosephs/tokenburn`, `cd tokenburn/local` |
| self-scan for absolute home paths | clean |
| self-scan for the private constitution import | clean |
| self-scan for the private vault pointer | clean |
| `MANIFEST.sha256` verification after unpacking | **393 of 393 OK** |
| reproducibility: manifest digest across two runs | identical |
| reproducibility: tarball sha256 across two runs | **byte-identical** |
| `npm install` from the payload | 1 package, 0 vulnerabilities |
| first start from the payload, empty data dir | `applied 56 new migration(s)` |
| `/healthz` | `"ok":true`, `"migrationsRun":56` |
| presets / dashboard | 26 rows · HTTP 200 |
| helper `--dry-run` from the payload | ran; store still had 0 readings |
| demo stack applied from the payload | 5 dials, matching the fresh-store run exactly |

The self-scan is not decoration: on its first run it **refused to finish** and
named three things this pass had otherwise missed —
`dashboard/vendor/logos/generate-missing.mjs` (a dead, unreferenced one-off that
crashed on line 5 and hardcoded one machine's absolute paths; deleted),
`supabase/README.md` pointing the reader at a private vault (rewritten), and the
scanner matching its own source (now excludes itself).

One defect in this release's own new code was found the same way:
`local/src/run-sql.mjs` did its work, printed success, and then never exited,
because PGlite's runtime keeps the event loop alive and nothing closed the
store. Fixed and re-verified — 1 second, exit 0.

## What was not verified

Stated so the table above is not read as more than it is.

- **A real Chrome load-unpacked.** The package was validated structurally; it
  was not installed into a browser profile in this pass.
- **A live scrape of Gemini or Google Flow.** Both need a logged-in session on
  the real page. The README marks Gemini "wired; awaiting first light" for
  exactly this reason.
- **The desktop app's runtime behaviour.** It builds, signs and carries its
  runtime; it was not launched, and the menu-bar strip, popover and
  notification path were not exercised here.
- **Windows or Linux.** Not attempted.
- **The hosted-Supabase path.** Legacy; not exercised in this pass.
