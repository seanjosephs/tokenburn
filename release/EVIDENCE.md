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

Re-run any of it yourself. That is the point of writing it down, and as of this
revision there is nothing stopping you: `backup.mjs` and `run-sql.mjs` used to
refuse whenever anything answered on port 6601, whatever store you pointed them
at, so on a machine with Tokenburn open the rows that use them could not be
reproduced at all. They now refuse only when the directory they are about to
open is the one already held.

**Revision:** `964d634` — the tree everything below was run against.

The payload is cut from a later commit, and always will be: this document, the
harness it describes and the release tooling all live in the repo, so recording
a run necessarily commits after the run. Rather than list what changed — a list
that has gone stale three times — here is the claim that matters, and how to
check it:

```sh
git diff --name-only 964d634 $(sed -n 's/^source revision: //p' SOURCE-REVISION) \
  | grep -E '^(local|dashboard|extension|helper|desktop|supabase)/'
```

That prints nothing. **No product code differs between the verified tree and
the payload** — only this document, `release/`, `README.md` and `.gitignore`.

Previous passes: `14a731b`, `494a852`.
**Date:** 2026-09-24 · **macOS** 25.6.0 (Darwin) · **Node** v24.17.0 · **npm** 11.13.0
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

Re-run at `964d634` against a fresh store.

| Check | Result |
|---|---|
| `onboard_subscription` (catalog preset) | tools 0 → 1, subscriptions 0 → 1 |
| `onboard_custom_subscription` (invented tool) | tools 1 → 2, subscriptions 1 → 2, buckets 2 → 3 |
| dated non-rolling custom shape | `renewing_allotment`/`fixed`, **no opening reading** — as documented |
| manual reading typed in | 320/500 → **36.00% used**, `remaining 320` |
| …and its `alert_level` | `warning` here, `ok` in the earlier pass. **Neither is wrong**: the bucket's intent is `maximize`, which warns on elapsed time rather than on usage. This run landed with the window 77.6% gone and only 36% used, against a `warn_percent` of 75. The row below records a field that depends on the day you run it. |
| a custom tool in `bucket_slugs` | **absent** — confirms a custom dial is unaddressable, not merely unfed |
| fresh `measured` reading, window open | 63% used, not stale, 259,199s left |
| non-manual reading, pipeline last checked 10 days ago | `is_stale: true`, last number still shown |
| manual reading backdated 7 weeks | `is_stale: false` — **manual never rots**, as documented; re-confirmed at `964d634` with a reading dated 2026-08-06 |

## Backup and restore

Re-run at this revision against two real stores, after the guard was corrected
to key on the directory rather than on port 6601.

| Check | Result |
|---|---|
| dump the store that is open | **refused**, exit 1, names that directory and its port |
| dump a *different* store while one is open | **succeeded**, 5.3 MB tarball — this is what the old guard made impossible |
| `run-sql` against a different store while one is open | **applied** |
| `run-sql` against the open store | **refused**, exit 1 |
| a store killed with `SIGKILL` (lock left behind) | next dump **succeeded** — a stale lock is not a held store |
| restore over an occupied store without `--force` | **refused**, exit 1 — *`494a852`* |
| restore from the dump | 57 schema entries (56 migrations + seed sentinel) — *`494a852`, so 56* |
| restart and re-read | **all 5 dials and 4 readings intact**, including the custom tool — *`494a852`* |

## Helper and its LaunchAgent

Re-run at `964d634` on the throwaway VM, with no stubs at all: a clean machine
with no agent of its own, real `launchctl`, and the **exact command the setup
guide hands you**. The earlier pass had to redirect `HOME` and stub `launchctl`
because it ran on a machine whose real agent was in service.

| Check | Result |
|---|---|
| before | no plist; `/healthz` reports `helperInstalled: false` |
| `cd "/Applications/Tokenburn.app/.../helper" && ./schedule/install.sh 300` | exit 0, "loaded com.tokentool.helper — runs every 300s and at login" |
| `plutil -lint` | OK |
| node path baked into the plist | `/opt/homebrew/opt/node@24/bin/node` — a **stable** path, not the ephemeral version-manager one |
| `StartInterval` | 300, as asked |
| `launchctl list` | `1147  0  com.tokentool.helper` |
| `/healthz` after | `helperInstalled: true` — so the setup guide's step 2 ticks itself |
| `./schedule/uninstall.sh` | unloaded and removed; plist gone, not in `launchctl list` |

Carried over from the `494a852` pass, on a stubbed machine:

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

Re-run at `964d634`, **while Tokenburn was running on the same machine** — the
operation the old port-scoped guard made impossible. 5 dials, ChatGPT weekly cap
41% `underutilized`, Grok prepaid `warning`, Flow and the custom tool `ok`, 4
subscriptions: identical to the numbers below.

`supabase/examples/demo-stack.sql` was **found broken** during the `494a852` pass — it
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

## On a machine that had never seen it

A macOS 15.7.7 VM, cloned from `ghcr.io/cirruslabs/macos-sequoia-base`, driven
from the host over the VM's own framebuffer with a shared directory for results.
Nothing about this machine had ever run Tokenburn, which is the one thing a
developer's Mac can never be.

| Check | Result |
|---|---|
| install from the `.dmg` | mounted, copied to `/Applications`, ejected; **signature valid**; 58 migrations bundled |
| first launch, no data | `applied 58 new migration(s)`; `/healthz` ok; app alive |
| `helperInstalled` on a machine that never scheduled it | **`false`** — the true first-run value, which a developer's Mac cannot show |
| the setup guide on a real first run | **0 of 3**, every step unticked, with a runnable helper command pointing inside the installed `.app` |
| the extension card on a store with no tools | **absent** — nothing expects a `browser_extension` feed yet, so there is nothing to ask for |
| **every Node on the machine removed, app relaunched** | the **`no-node`** screen, in the app's own window: "Tokenburn needs Node to run", the install steps, and the list of places it looked |
| Node restored, **Try again** pressed | recovered straight to the dashboard |
| menu bar strip | present |
| the store's lock while running | names the **host** pid and port; the pid is alive |
| `backup.mjs` against the held directory | **refused**, exit 1 |
| `run-sql.mjs` against a different store while that one is held | **applied**, exit 0 |
| **Quit** | lock cleared, 6601 down, store process gone |
| backup of the released store, straight after quitting | **succeeded**, 5.3 MB |

The `no-node` branch had never been seen, on any machine, since the screen was
written. It needed a Mac with no Node, and this is one.

Re-run on a **pristine** clone at this revision, which is the only way it means
anything: a VM that has already been tested on is not a first run.

That re-run found two faults the previous pass had missed, one in the product
and one in the harness. Quitting the app left the store's lock behind, because
the app sent SIGKILL and nothing could clear it. And the harness had never sent
the shift modifier, so every command it typed arrived lowercased — invisible
until now, because macOS paths are case-insensitive and the scripts ran anyway.
Both are fixed and both are in the table above.

The harness is in this payload at `release/vm-test/`, including why it drives
the guest's framebuffer instead of SSH, and why raising a window means clicking
it. Re-run it yourself; a fresh VM clones from the base image in under a
second.

## What was not verified

Stated so the tables above are not read as more than they are.

- **The popover and the notification path.** The menu bar strip is present and
  the main window was exercised on both machines; these two were not.
- **The HeyGen and Agent Opus readers.** Both read only while their page is
  open, and neither page was visited. Agent Opus additionally cannot be fed on
  a store where it was added by hand rather than from the catalog — such a tool
  has no slug, so nothing can address its pool.
- **Windows or Linux.** Not attempted.
- **The hosted-Supabase path.** Legacy; not exercised in this pass.
