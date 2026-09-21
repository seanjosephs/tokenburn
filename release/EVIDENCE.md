# Release verification

What was actually run before this was offered to anyone else, and what came
back. Most of it was executed against a **clean export of a committed revision**
into a scratch directory — not the development checkout — with an **empty data
directory**, so it is a stranger's first run and not a machine that already
worked. The last section is the opposite on purpose: one installed build on one
real store, and it says so.

This document accumulates across releases rather than being rewritten each time.
Sections re-run at the revision below carry its figures; sections carried over
from an earlier pass say which one, and why they were not re-run. A figure with
no such note was produced at the revision below.

Re-run any of it yourself. That is the point of writing it down — with one
caveat worth knowing before you try: `local/src/backup.mjs` and
`local/src/run-sql.mjs` refuse while anything is serving port 6601, whatever
store you point them at. On a machine where Tokenburn is open they exit 1 and
name the live data directory, so the rows that use them cannot be reproduced
without quitting the app first.

**Revision:** `14a731b` — the tree everything below was run against. The payload
is cut from a later commit because this document is itself in the repo and had
to be written down; check `SOURCE-REVISION` in the payload and diff it against
`14a731b` to see that nothing but this file changed. Previous pass: `494a852`.
**Date:** 2026-09-21 · **macOS** 25.6.0 (Darwin) · **Node** v24.17.0 · **npm** 11.13.0
**Toolchain for the desktop build:** rustc 1.96.1, cargo 1.96.1, tauri-cli 2.11.4

---

## Install from nothing

| Check | Result |
|---|---|
| `npm install` in `local/` | 1 package added (PGlite), 0 vulnerabilities, 0.6s |
| first start against an empty data dir | `applied 58 new migration(s)` |
| `/healthz` | `{"ok":true,"engine":"pglite","migrationsRun":58}` |
| catalog presets seeded | **26** |
| tools / subscriptions on a fresh store | **0 / 0** — nothing is invented |
| dashboard served | HTTP 200, 42,691 bytes |
| generated `local-config.js` | `anonKey:"local"`, `local:true` — no secret |
| `/auth/v1/token` | inert `local-no-auth` session, fixed user id |
| dashboard rendered in a browser | wordmark, ULTRA/SETTINGS, dials — **no console errors** |

## Onboarding, readings, staleness

Carried over from the `494a852` pass; not re-run at `14a731b`. The schema these
rows exercise moved twice since (migrations 57 and 58), though neither touched
the RPCs below.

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

The refusal was re-run from this revision's payload. The rest of this table is
carried over from the `494a852` pass and is marked so: the guard keys on port
6601 whatever store it is pointed at, so the full round trip cannot be run on a
machine where Tokenburn is open, and it was not re-run here.

| Check | Result |
|---|---|
| dump while the store is running | **refused**, exit 1, names the live data dir — *re-run at `14a731b`* |
| dump with the store stopped | 5.3 MB tarball — *`494a852`* |
| restore over an occupied store without `--force` | **refused**, exit 1 — *`494a852`* |
| store directory moved away (simulated total loss) | — |
| restore from the dump | 57 schema entries (56 migrations + seed sentinel) — *`494a852`, so 56* |
| restart and re-read | **all 5 dials and 4 readings intact**, including the custom tool — *`494a852`* |

## Helper and its LaunchAgent

Verified with `HOME` redirected to a scratch directory and `launchctl` replaced
by a recording stub, so the real user's agent was never touched. The emitted
plist was then loaded into launchd **for real** under a throwaway label with
`/usr/bin/true` as its program, to prove the shape is loadable.

| Check | Result |
|---|---|
All of it carried over from the `494a852` pass; not re-run at `14a731b`, because
it manipulates a LaunchAgent on a machine whose real one is in service.

| `install.sh 900` run unmodified | wrote the plist, called `launchctl unload` then `load` |
| Node path chosen | a **stable** path, not the ephemeral version-manager one — the guard works |
| helper path in the plist | derived from the script's own location; no absolute user path |
| `plutil -lint` | OK |
| plist shape loaded into launchd | loaded (pid assigned, status 0), unloaded, gone |
| `uninstall.sh` run unmodified | unloaded and removed the plist |
| `helper --dry-run` against a scratch store | ran end to end; store still had exactly its 4 pre-existing readings — **wrote nothing** |

## Chrome extension

Structural only, and re-run from this revision's payload. What a browser
actually does with it is in *On a real machine, with real data* below.

| Check | Result |
|---|---|
| `manifest.json` parses | OK |
| files the manifest references | 11 unique files, **0 missing** |
| every `src/**/*.js` as an ES module | all parse |
| `eval` / `new Function` / remote script URLs | **none** — MV3-clean |

## Desktop app

| Check | Result |
|---|---|
| `stage-resources.sh` | staged 29 MB; 58 migrations; `local-config.js` correctly excluded |
| `cargo tauri build` | succeeded — `.app` and a 16 MB `.dmg` |
| bundle size | **42 MB** |
| runtime staged inside the bundle | `dashboard`, `helper`, `local`, `supabase` + 58 migrations |
| `codesign --verify --deep --strict` | `valid on disk`, `satisfies its Designated Requirement` |
| notarization | **absent by design** — ad-hoc signed, first launch needs confirming |

## Tests

Run from the clean export, from the repo root:

| Suite | Tests | Failures |
|---|---|---|
| `dashboard/test` | 611 | 0 |
| `local/test` (applies the real 58 migrations, ~40s) | 152 | 0 |
| `extension/test` | 58 | 0 |
| `helper/test` | 103 | 0 |
| **total** | **924** | **0** |

Re-run after every change in this release: same counts, still 0 failures.

## The shipped example

Carried over from the `494a852` pass. It could not be re-run at `14a731b`:
`run-sql.mjs` refuses while port 6601 is served, and this machine had Tokenburn
open.

`supabase/examples/demo-stack.sql` was **found broken** during that pass — it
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
| files | 419 tracked → **405 published** (14 excluded, each with a reason in `EXCLUDE.txt`) |
| private files present | **none** — AGENTS/CLAUDE/GEMINI.md, `.claude/`, `docs/superpowers/`, mockups all absent |
| clone path rewritten | `github.com/seanjosephs/tokenburn`, `cd tokenburn/local` |
| self-scan for absolute home paths | clean |
| self-scan for the private constitution import | clean |
| self-scan for the private vault pointer | clean |
| `MANIFEST.sha256` verification after unpacking | **405 of 405 OK** |
| reproducibility: manifest digest across two runs | identical |
| reproducibility: tarball sha256 across two runs | **byte-identical** |
| `npm install` from the payload | 1 package, 0 vulnerabilities, 0.6s |
| first start from the payload, empty data dir | `applied 58 new migration(s)` |
| `/healthz` | `"ok":true`, `"migrationsRun":58` |
| presets / tools / subscriptions / readings | 26 · **0 / 0 / 0** — nothing is invented |
| dashboard from the payload | HTTP 200, 42,691 bytes |
| all four suites run from the payload | 611 · 152 · 58 · 103, **0 failures** |
| helper `--dry-run` from the payload | ran and reported; store still had **0** readings |
| manifest digest | `9a21988…f90e` |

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

## On a real machine, with real data

Everything above is a clean export with an empty data directory. This section is
the opposite kind of evidence and is kept separate on purpose: one installed
build, one store with two years of readings in it, on macOS 25.6.0.

| Check | Result |
|---|---|
| installed `.app` launched from `/Applications` | store started, owned `127.0.0.1:6601`, dashboard rendered |
| migrations against an existing store (56 → 58) | `applied 2 new migration(s)`, predicted in advance from a copy of the same store |
| extension published on start | copied to `~/Library/Application Support/Tokenburn/extension`, byte-identical to the source |
| **helper → store**, no `Origin` header | wrote within seconds of the store coming up |
| **extension → store**, `Origin: chrome-extension://…` | wrote on its own hourly schedule; Gemini's two dials and Flow's monthly credits |
| **app window → store**, `Origin: http://127.0.0.1:6601` | served |
| a page origin, and a rebound `Host` | **403**, both |
| extension options page in Chrome | "Connected to Tokenburn on this Mac"; Gemini and Flow reporting, HeyGen and Agent Opus awaiting a page visit |
| `cannot-start.html` in the real app window | seen — the `no-start` branch, forced with a server stub that never binds |

The live scrape and the Chrome load-unpacked are what the previous pass listed
as unverified. They are verified now.

## What was not verified

Stated so the tables above are not read as more than they are.

- **The `no-node` branch of the cannot-start screen.** Only `no-start` was seen
  in the app window. Both render the same page through the same code path, and
  the `no-node` copy was read in a browser, but a Mac with no Node at all was
  not available.
- **The menu-bar strip, the popover and the notification path.** The app was
  launched and its main window exercised; these were not.
- **The HeyGen and Agent Opus readers.** Both read only while their page is
  open, and neither page was visited. Agent Opus additionally cannot be fed on
  a store where it was added by hand rather than from the catalog — such a tool
  has no slug, so nothing can address its pool.
- **Windows or Linux.** Not attempted.
- **The hosted-Supabase path.** Legacy; not exercised in this pass.
