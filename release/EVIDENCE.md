# Release verification

What was actually run before this was offered to anyone else, and what came
back. Most of it was executed against a **clean export of a committed revision**
into a scratch directory (not the development checkout) with an **empty data
directory**, so it is a stranger's first run and not a machine that already
worked. Three sections are the opposite on purpose: one installed build on one
real store, and VMs that had never seen Tokenburn.

This document accumulates across releases rather than being rewritten each time.
Sections re-run at the revision below carry its figures; a row or section
carried over from an earlier pass says which one, and why it was not re-run. A
figure with no such note was produced at the revision below.

Re-run any of it yourself. That is the point of writing it down.

**0.2.5 candidate (macOS):** fixes the macOS menu-bar tray click hijack
following `0.2.4` (`da70fc2`). In `tray-icon` 0.24.1, attaching a native
`NSMenu` caused `ns_status_item.setMenu()` to intercept clicks before
`on_tray_icon_event` could open the `compact.html` drop-down. Removes the
native menu so any click (left or right) toggles the extension-style drop-down
on the current Desktop Space, adds `dashboard →`, `kiosk`, and `quit` to its
bottom bar, and tucks `tray mode` / `wake stale web dials` / `kill all` under
the gear icon.

Earlier baseline: `0.2.4` (`da70fc2`) exact 1:1 drop-down data parity patch
following `0.2.3` (`d830c2a`). Fixes two metric-selection mismatches between
the Chrome extension popup and macOS menu-bar drop-down: monthly credit pools
with an allotment (such as Google Flow) now show `BALANCE` counts in the
menu-bar drop-down too, and the extension prefers the non-Fable `weekly cap`
with a reading when an unfed `weekly cap · Fable` row appears earlier.

Earlier baseline: `0.2.3` (`d830c2a`) UI/UX parity release following `0.2.2`.
Unifies the Chrome extension popup and macOS menu-bar drop-down on the same
per-tool multi-column layout (`5-hour` and `weekly`, or credit `balance`) and
4-state pace legend (`on pace`, `burn`, `over pace`, `use it or lose it`) as
Ultra, and rebalances the Settings ledger grid so the 30-day heatmap and live
quota bars never crowd or overlap across desktop window widths.

Earlier baseline: `0.2.2` (`19985e9`) polish and documentation release following
`0.2.1` (which verified macOS DMG signing, live store launch on port 6601,
`claude` / `codex` / `agy` helper reads, and live Chrome extension captures on
Gemini, Google Flow, and HeyGen). `0.2.2` added Migration 67 (in-place sync for
stale plan labels), brand-colored menu bar logos with a Claude Enterprise `E`
badge, extension popup catalog icons, locked outer viewport with inner scrolling
in Ultra and Settings, cozy Settings lanes with live quota window bars, and a
full README/docs overhaul with a prose em-dash guardrail.

Earlier baseline: `0.2.0` (`9ee7fc5`) for *0.2.0 on Linux, from the cut*.

**Revision:** `f2192aa`, v0.1.5, for the two sections this pass ran: *Tests*
and *Icons that open their tool, and a word when Fable goes quiet*. `f2192aa` is
the merge of the two v0.1.5 branches (TT-098 at `ad13b54`, TT-099 at `d7be2d0`),
built before they were merged; the merged main carries the same product files.
*A slow store on macOS 26* ran at `81e5cad` (v0.1.4); between `81e5cad` and
`f2192aa` the product changes are the icon links (`dashboard/src/derive.js`,
`app.js`, `compact.js`), the popover's first click (`compact.js` and one line in
`desktop/src-tauri/src/lib.rs`), the Fable signal (`helper/src/readers/claude-sdk.mjs`,
`helper/src/index.mjs`, `derive.js`, `app.js`, `index.html`) and the version
strings, none of which that section exercises.

Within v0.1.4, `81e5cad` is where *Tests* and *A slow store on macOS 26* ran. *True Cost on both surfaces* ran at `9d13ff1`
(v0.1.3); between `9d13ff1` and `81e5cad` the product changes are the store
wait in `desktop/src-tauri/src/lib.rs`, the "still starting" page in
`dashboard/cannot-start.html`, one log line in `local/src/server.mjs`, and the
version strings, none of which that section exercises.

Within v0.1.3, `9d13ff1` is where *Tests* and *True Cost on both surfaces* ran
(its browser rows at `ed60443`, one change
earlier: `9d13ff1` only moves the 30-day cost window onto local days, and the
rows that exercise it were run again there). *The first renewal banner on macOS 26* ran at
`c28a579` (v0.1.2); between `c28a579` and `9d13ff1` the product changes are
`dashboard/src/app.js` and `dashboard/src/subs.js` (how True Cost and Plan Cost
are computed and shown) and the version strings, which that section does not
exercise.

Within v0.1.2, `c28a579` is where *Tests* and *The first renewal banner on
macOS 26* ran. Every other section was last run at
`b0fbcd6` (v0.1.1) or earlier and says so. Between `b0fbcd6` and `c28a579` the
product changes are the `notify` command in `desktop/src-tauri/src/lib.rs` (with
its Cargo dependency and the capability's description), the popover's banner
handling in `dashboard/src/compact.js`, and the version strings. None of the
carried sections exercises them except the renewal notification rows under *A
DMG sent to a stranger on macOS 26*, which this pass's section replaces.

Within v0.1.1, rows marked `5672113` ran one change earlier than `b0fbcd6`,
which adds only the menu bar strip's glyph rule
(`dashboard/src/menubar-lib.mjs` and its test). Sections not re-run for v0.1.1
name `cef2ab2`, where they last ran. Between `cef2ab2` and `5672113`, the only
product changes are the Ultra gauge row's column count (`dashboard/index.html`,
`dashboard/src/app.js` and one test), Claude Code added to the demo stack, and
the version strings. None of the carried sections exercises any of them.

The payload is cut from a later commit, and always will be: this document, the
harness it describes and the release tooling all live in the repo, so recording
a run necessarily commits after the run. Here is the claim that matters, and
how to check it:

```sh
git diff --name-only f2192aa $(sed -n 's/^source revision: //p' SOURCE-REVISION) \
  | grep -E '^(local|dashboard|extension|helper|desktop|db)/' | grep -v '^db/examples/'
```

`db/examples/` is left out because the app never carries it:
`desktop/stage-resources.sh` copies only `db/migrations` and `db/seed.sql`. The
demo stack there changed after `b0fbcd6`, to give the screenshots a money side;
*The shipped example* below was re-run on the commit that last changed it
(`git log -1 --format=%h -- db/examples/demo-stack.sql`).

That prints nothing. **No product code differs between the verified tree and
the payload**: only this document, the other docs and the release tooling.

This pass, v0.1.5, on two of Sean's reports (2026-10-03). Clicking Claude's
icon in the centre of Ultra opened nothing, and the popover's tool icons should
open each tool: those icons were refresh controls that opened a page only for
tools with a re-feed page, which Claude has not had since the helper took it
over. TT-098 makes every tool icon open the tool's usage page where known,
otherwise its main page; checking it on macOS 26 found the popover losing its
first click to a redraw, fixed in the same branch. And Fable was not being read:
its only source, the claude command-line tool, had been signed out since
2026-10-01 10:32 UTC, and nothing said so. TT-099 makes the helper's log and
Ultra's Fable bar say so, with the fix (`claude auth login`, which Sean runs).

The v0.1.4 pass: on a slow start the app gave up for good. It waited 30
seconds for its store, showed "did not start" and stopped watching, and the
popover that draws the menu-bar strip loaded against the dead port and stayed
blank; both needed a relaunch, even once the store was serving. Seen once at
41 seconds on a macOS 26 VM logging in after a hard stop, and not reproduced by
a crashed database, a cold file cache or a launch under load (measured below).
`8fefbdd` waits as long as the store process lives, says "still starting" at 30
seconds and opens the dashboard by itself when the store answers, reports a
store that exits at once, and logs how long the database took to open.
`81e5cad` is that and the version at 0.1.4, under *A slow store on macOS 26*.

The v0.1.3 pass: True Cost was shown two ways. Settings divided what a plan
actually cost over the last 30 days; Ultra's dial panel divided today's flat
price, so a $200 plan read $7.98 an active day in one place and $8 in the
other, and the panel added a "$200 effective 30-day cost" line. Credit plans'
Plan Cost was that 30-day accrual labelled "/ mo" ($7.96 for an $8 plan). On
Sean's ruling (TT-096), `4fb17a6` makes a service plan's True Cost per hour and
per active day only, from the 30-day cost on both surfaces, with per active day
leading when no hours are tracked, and makes a credit plan's Plan Cost its
price per month as billed. `ed60443` is that and the version at 0.1.3. Checking
it found the cost window in UTC dates while hours and active days count local
ones, a day apart from 7pm Central; `9d13ff1` puts both on the same local days.
Both are under *True Cost on both surfaces*.

The v0.1.2 pass: on a new install the first renewal review's banner was
lost. macOS showed its one-time notification request in its place and the app
recorded the review as notified anyway, so it never posted (seen at `b0fbcd6`,
below). `a6dfe7d` reads Tokenburn's notification setting before sending and
records only a banner macOS accepted. Its candidate, run on a fresh macOS 26
VM, held the review through the request and stamped it one tick after Allow,
but no banner arrived: once a process has used UNUserNotificationCenter,
`usernoted` refuses the notification plugin's legacy posts ("You can't mix
modern clients with legacy clients"). `c28a579` posts through
UNUserNotificationCenter as well. Its DMG was run on three more fresh clones,
under *The first renewal banner on macOS 26*.

The v0.1.1 pass: taking the README's screenshots on the demo stack found
that Ultra cut off the first dial of a stack with one or two dials whenever
anything was on the credit rail: the row was always three columns wide,
anchored right. `c2dfc26` sizes it to the dials. `5672113` is that fix, the
demo stack with Claude Code added, and the version at 0.1.1. Its DMG was built
from its payload and run on a fresh macOS 26 VM, under *A DMG sent to a
stranger on macOS 26*. That run showed the strip and the popover rating the
same window differently; `b0fbcd6` gives the strip's fallback window its pace,
and its DMG was installed over the tested one on the same VM.

Previous passes: `964d634`, `14a731b`, `494a852`, `66017a8`, `cef2ab2`, `b0fbcd6`. The
`cef2ab2` pass ran a stranger's install on macOS 26 at `40d3b71`, which found six first-run
problems; `2f3b3a5` fixes them, and the stranger's path was run again there on
a fresh machine. Building the release DMG from the payload then found a
seventh: a fresh clone could not build the app at all. `cef2ab2` fixes that and
differs from `2f3b3a5` in nothing else a person runs (`tauri.conf.json` stages
the runtime before the Rust build; one test pins it). The app inside its
release DMG has the same 598 resource files, byte for byte, as the app the
second macOS 26 pass ran, and was itself installed and run there. All three are
under *A DMG sent to a stranger on macOS 26*.

**Date:** 2026-10-03 (the v0.1.5 pass; v0.1.4, v0.1.3 and v0.1.2 ran 2026-10-02; v0.1.1 ran 2026-09-24) · **macOS** 26.7 (Darwin 25.6.0) on this machine, 26.6.2 and 15.7.7 in the VMs · **Node** v24.17.0 · **npm** 11.13.0
**Toolchain for the desktop build:** rustc 1.96.1, cargo 1.96.1, tauri-cli 2.11.4

---

## 0.2.0 on macOS (pre-DMG)

Run on 2026-12-19 on macOS 27.2.1 (arm64, `-0600`, Node v24.17.0, npm 11.13.0,
rustc and cargo 1.96.1, `claude` 2.1.296, `codex-cli` 0.149.0, `agy` 1.6.1,
`gh` 2.103.3) using `release/verify/mac-evidence.sh --no-dmg` at `8024721` and
`2439f7c` (detached temp worktree, throwaway store; installed 0.1.5 app and live
store read-only and untouched).

| Check | Result |
|---|---|
| `dashboard/test` | **687 passed, 0 failed** |
| `local/test` (all 66 migrations) | **347 passed, 0 failed, 2 todo** at `8024721`; at `2439f7c`, one transient port-6520 collision hit 7 tests during parallel run (`helper-endpoints` vs store-client test), verified green on rerun below |
| `extension/test` | **124 passed, 0 failed** |
| `helper/test` | **213 passed, 0 failed, 4 todo** (after isolating `claudeEnterpriseDir` and `antigravityDir` in `helper/test/activity.test.mjs`) |
| `release/test` | **36 passed, 0 failed, 2 skipped** (BSD tar) |
| `cargo test` (`desktop/src-tauri`) | **5 passed, 0 failed** |
| Live payload keys (`payload-keys.mjs`, macOS) | **D3 settled:** `claude get_usage` returned 100 fields (`claude-code`) and 104 fields (`claude-enterprise`) with no reset-credit field. **D4 settled:** `agy usage --json` returned `command.data.groups[].buckets[]` and filled `Gemini · 5-hour`, `Gemini · weekly` and `Partner models` (7-day). `codex account/rateLimits/read` returned 22 fields incl. `rateLimitResetCredits` and `rateLimits.credits.balance`. |
| One real helper run into a throwaway store (`real-run.mjs`) | exit 0; **66 migrations**, **28 of 28** presets, **11 readings written**, **182** extra fields kept in `source_observations` (`antigravity` 12, `chatgpt` 6, `claude-code` 77, `claude-enterprise` 87) |
| `find my tools` on this Mac | Found Claude Code, Claude Enterprise, ChatGPT, Antigravity (automatic), GitHub Copilot (needs key), Gemini (page/Capture this page) |
| Public cut leak scan (`2439f7c`) | exit 0; all 14 leak checks clean; 520 tracked -> 503 published |

Live pricing sweep on 2026-12-19 from macOS: 19 of 23 remaining providers
returned HTTP 200 first-party pricing pages (including Cursor redirecting to
`grok.com/pricing` under The X Subscription, and Devin Desktop Teams flat
$80/mo for up to 100 members). Four remained unreadable without a challenge or
JS rendering (Midjourney 403, `x.ai` / `help.x.com` 403, ElevenLabs challenge
marker, Recraft JS-only) and keep their prior `verifiedOn` dates.

Two owner's calls from Linux are closed: Claude Code's retired wallet stays off
(migration 55), and monthly+ fixed credit pools anchor on `billing_anchor`
(migration 66). Six todo tests remain (2 UI product defects, 4 API poller
doc-mismatch questions).

## 0.2.0 on Linux, from the cut

Run on 2026-12-19 in a Linux cloud container (x86_64, Node v22.23.5, npm
10.9.9, rustc and cargo 1.97.0), not a Mac. The cut was extracted into an empty
folder and made a git repository, as a clone of the public repository would
be, with `npm ci` in `local/`.

| Check | Result |
|---|---|
| two cuts of `9ee7fc5` into separate folders | the same digest, `c1f5fb57a204fc6bdb0d5cd09904c0d6dddd24b894d846ad9d65b29155ddad4d`; 518 tracked files, 501 published; the cut's own leak scan clean |
| an extra scan of the cut for the owner's email domain, absolute home paths and key-shaped strings outside test fixtures | none found |
| `cargo test` in `desktop/src-tauri`, after `stage-resources.sh`, with the webkit2gtk 4.1 and GTK 3 development libraries installed | **5 passed, 0 failed** |
| first start of the store from the cut, empty data folder | `/healthz` answers; **65** migrations, **28** presets, **0** tools; the dashboard is served and Ultra loads in Chromium with **0** console errors and every request to loopback |
| `release/verify/mac-evidence.sh --no-dmg`, run whole on Linux at `b19daec` | all five suites 0 failed and `cargo test` 5 passed inside it; finished, report printed, its worktree and temporary folder removed; with no live account here, every live source reports nothing to read |
| the four README screenshots, retaken from `db/examples/demo-stack.sql` with `release/verify/screenshots.mjs` | **0** console errors; every request outside loopback refused by the script, none attempted |

The five suites, from the cut:

| Suite | UTC | America/Los_Angeles | Asia/Tokyo |
|---|---|---|---|
| `dashboard/test` | 682, 0 failed | 682, 0 failed | 682, 0 failed |
| `local/test` (all 65 migrations) | 344, 0 failed, 4 todo | 344, 0 failed, 4 todo | 344, 0 failed, 4 todo |
| `extension/test` | 124, 0 failed | 124, 0 failed | 124, 0 failed |
| `helper/test` | 211, 0 failed, 2 skipped, 4 todo | the same | the same |
| `release/test` | 37, 0 failed | 37, 0 failed | **36, 1 failed** |

The two skipped tests need a real `claude` login and a real `~/.codex`. The
eight todo tests are known gaps, not failures: two owner's calls (a top-up on
Claude Code; which date a monthly pool resets on), two product defects the
capture checks found (a percent typed in Settings leaves its ring empty;
Mistral's rail has no size to print), and the DeepSeek, xAI, Mistral and Cursor
poller questions in `helper/test/api-pollers.test.mjs`.

The one failure under Asia/Tokyo is `evidence-runs.test.mjs`'s real run: its
scratch store did not answer within 120 seconds during the full parallel
`release/test` run. It passed in three runs of that file alone under Tokyo and
in three further full `release/test` runs under Tokyo at `350c1e1`, which makes
the same failure name the store's last output, so a repeat says why. Earlier
releases record the same kind of single failure in files that start a store of
their own (see *Tests*). The log is not kept in the repository.

Separately, one run of `mac-evidence.sh` at `7873359` saw `local/test`'s
`discovery-e2e.test.mjs` fail all four of its tests; it passed in that file
alone, in a fresh worktree, in the full suite at the checkout, and in the
next whole run of the script.

## Install from nothing

*Carried over from `cef2ab2`: nothing this section exercises changed.*

| Check | Result |
|---|---|
| `npm install` in `local/` | 1 package added (PGlite), 0 vulnerabilities |
| first start against an empty data dir | `applied 59 new migration(s)` |
| `/healthz` | `{"ok":true,"engine":"pglite","migrationsRun":59}` |
| catalog presets seeded | **26** |
| tools / subscriptions / pools on a fresh store | **0 / 0 / 0**: nothing is invented |
| dashboard served | HTTP 200, 42,702 bytes |
| dashboard rendered in a browser (at `2f3b3a5`, whose `dashboard/` differs only in one test) | on the demo stack: the ChatGPT ring with the flame, the credit rail carrying Flow 820, Grok $4, Nimbus 320; 44 requests, all 200; **no console errors** |

## Onboarding, readings, staleness

*Carried over from `cef2ab2`: nothing this section exercises changed.*

| Check | Result |
|---|---|
| `onboard_subscription` (catalog preset) | tools 0 → 1, subscriptions 0 → 1 |
| `onboard_custom_subscription` (invented tool) | tools 1 → 2, subscriptions 1 → 2, pools 2 → 3 |
| dated non-rolling custom shape | `renewing_allotment`/`fixed`, **no opening reading**, as documented |
| manual reading typed in | 320/500 → **36.00% used**, `remaining 320` |
| …and its `alert_level` | `warning`. The pool's intent is `maximize`, which warns on elapsed time rather than on usage: the window was 76.7% gone with 36% used, past a `warn_percent` of 75. This field depends on the day you run it. |
| a custom tool in `bucket_slugs` | **absent**: a custom dial is unaddressable, not merely unfed |
| fresh `measured` reading, window open | 63% used, not stale, 259,200s left |
| the same reading, pipeline last delivered 10 days ago | `is_stale: true`, last number still shown |
| manual reading dated 2026-08-07 | `is_stale: false`: **manual never rots** |

## Backup and restore

*Carried over from `cef2ab2`: nothing this section exercises changed.*

| Check | Result |
|---|---|
| dump the store that is open | **refused**, exit 1, names that directory and its port |
| `run-sql` against the open store | **refused**, exit 1, same message |
| `run-sql` against a different store while one is open | **applied**, exit 0 (the installed app's store on this machine was open throughout) |
| dump a *different* store while one is open | **succeeded**, 5.3 MB, 1s |
| a store killed with `SIGKILL` | lock left behind; the next dump **succeeded**: a stale lock is not a held store |
| restore over an occupied store without `--force` | **refused**, exit 1, "already holds a store" |
| restore into an empty directory | succeeded |
| restart on the restore and re-read | 0 migrations run; **all 5 dials and 5 readings identical** to before the dump |

## Helper

*Carried over from `cef2ab2`: nothing this section exercises changed.*

| Check | Result |
|---|---|
| `helper --dry-run` from the payload against a scratch store | exit 0; reported ChatGPT's weekly cap and Claude Code's three windows; the store still had exactly its **5** readings: **wrote nothing** |

The LaunchAgent, and what the guide says when the node it names goes away, are
under *A DMG sent to a stranger on macOS 26*, run on a clean VM with real
`launchctl`.

## Chrome extension

*Carried over from `cef2ab2`*: only the version in `manifest.json` changed.
Structural only, from that revision's payload. What a browser actually does
with it is in *On a real machine, with real data* and in the macOS 15.7 VM.

| Check | Result |
|---|---|
| `manifest.json` parses | OK, MV3 |
| files the manifest references | 11 unique files, **0 missing** |
| every `src/**/*.js` as an ES module | 18 files, all parse |
| `eval` / `new Function` / remote script URLs | **none**: MV3-clean |

## Desktop app

The release DMG, built from the revision's payload by `release/build-dmg.sh`,
the way every release DMG is built.

At `b0fbcd6`, the v0.1.1 release candidate:

| Check | Result |
|---|---|
| `build-dmg.sh` | payload verified against its manifest (424 files); `npm ci`; `cargo tauri build`; exit 0 |
| the app inside the DMG | `com.seanjosephs.tokenburn` 0.1.1; 59 migrations bundled; signature valid |
| the DMG | 16 MB, sha256 `5fd4b7fa…a29fe1` |

At `5672113`, the first v0.1.1 candidate:

| Check | Result |
|---|---|
| `build-dmg.sh` | payload verified against its manifest (420 files); `npm ci`; `cargo tauri build`; exit 0 |
| the app inside the DMG | `com.seanjosephs.tokenburn` 0.1.1; 59 migrations bundled; 598 resource files |
| bundle size | **42 MB**, of which the staged runtime is 28 MB |
| runtime staged inside the bundle | `dashboard`, `db`, `extension`, `helper`, `local` |
| `codesign --verify --deep --strict` | `valid on disk`, `satisfies its Designated Requirement`; arm64 only |
| the DMG | 16 MB, sha256 `ea46c4da…e330`; not byte-reproducible, as below |

At `cef2ab2`, v0.1.0:

| Check | Result |
|---|---|
| first attempt, at `2f3b3a5` | **failed**: "glob pattern resources/\*\*/\* path not found". tauri's build script checks the bundled resources while it compiles, and they were staged afterwards, so only a checkout that had built before could build. `cef2ab2` stages them first. |
| `build-dmg.sh` at `cef2ab2` | payload verified against its manifest (420 files); `npm ci`; `cargo tauri build`; exit 0 |
| the app inside the DMG | `com.seanjosephs.tokenburn` 0.1.0; 59 migrations bundled |
| bundle size | **42 MB**, of which the staged runtime is 28 MB |
| runtime staged inside the bundle | `dashboard`, `db`, `extension`, `helper`, `local`; no `local-config.js` |
| `codesign --verify --deep --strict` | `valid on disk`, `satisfies its Designated Requirement`; ad-hoc; arm64 only |
| the DMG | 16 MB; **not byte-reproducible** (the image and the signature carry build times), so the `.sha256` beside it identifies it |
| against the app the second macOS 26 pass ran (`2f3b3a5`, built in the checkout) | resources: **598 files, 0 differences**; `Info.plist` identical; the binary differs, built with the new staging order |
| notarization | **absent by design**: ad-hoc signed, the first launch of every download needs approving |

## Tests

Run from the clean export of `f2192aa`, from its root:

| Suite | Tests | Failures |
|---|---|---|
| `dashboard/test` | 648 | 0 |
| `local/test` (applies the real 59 migrations) | 185 | 0 |
| `extension/test` | 58 | 0 |
| `helper/test` | 104 | 0 |
| `release/test` | 11 | 0 |
| **total** | **1006** | **0** |

The desktop shell's own Rust tests (`cargo test` in `desktop/src-tauri`, on
the TT-098 branch): 5, 0 failures, including the store wait's decisions, including the mapping from macOS's notification
setting to what `notify` answers. At `9d13ff1` the five suites gave 994, 0 failures; at `ed60443`, 993, 0 failures; at `c28a579`, 989, 0 failures, and from the export of
`1a66f57`, the v0.1.2 pass's first candidate, the same. No whole-file failure of the
kind described next appeared in either run; logs kept.

One run from this export failed 7 `local/test` tests, the count in
`store-client.test.mjs`, one of the two files that start a store of their own.
Earlier the same day one run in the checkout failed 10: that file and
`extension-client.test.mjs` together. Neither reproduced in 16 further runs from
this export, alone or straight after the dashboard suite, and neither failing
run's log was kept, so the cause is not known. The table is from the reruns.
Separately, those two files could pick port 6601 and, if their own store failed
to bind, run against the installed app's store; since `2f3b3a5` they skip 6601
and refuse any store not keeping its data in their own directory. The installed
store here was checked afterwards and held no test-shaped rows.

## The shipped example

`db/examples/demo-stack.sql` at the commit that last changed it, applied to a
fresh store while the installed app's store on this machine was open.

| Check | Result |
|---|---|
| applied to a fresh empty store | succeeded |
| applied a second time | **refused**: `duplicate key value violates unique constraint "tools_user_catalog_name_key"`, nothing written |
| tools, buckets, charges | **5** tools, **8** buckets, **5** subscriptions for True Cost |
| activity | **22** days for `claude-code` (weekdays), **6** for `codex`, within the last 30 |
| renewal reviews on first load | a 7-day and a 1-day review for each of the 3 subscriptions with a billing date; Claude Max 5x renews in 5 days, so its 7-day review is due |
| ChatGPT weekly cap | 41% used, 14h left → **`underutilized`**, the flame |
| Claude Code: 5-hour, weekly, weekly · Fable | 58%, 64% and 91% used, at 57%, 66% and 66% of their windows → `ok`, `ok`, `ok`: a window meant to be used up alerts only on underuse |
| Grok prepaid | $4.00 → **`warning`** |
| Nimbus Render (the custom tool) | 36% used → `warning`; the `maximize` elapsed-time rule, so this field depends on the day you run it |
| ChatGPT usage credits, Flow | `ok` |
| rendered in a browser at 1440×900 | two dials, Claude Code with the renewal mark and ChatGPT with the flame, both whole, beside a rail of Flow 820, Grok $4, Nimbus 320; **no console errors** |
| Settings, same store | Claude Code: 22 of 30 days, 51.3h, **$1.94 / hr** ($4.52 an active day); ChatGPT: 6 of 30 days, 3.4h, **$5.85 / hr**; Claude Code's review offering Keep, Upgrade, Downgrade, Cancel |
| every request the dashboard made, across Ultra, the popover page and Settings | **131, all to the store on loopback**: nothing from any other host (at `5672113`) |
| the same, before `c2dfc26` | the first dial at x = −320: off the left edge, behind two empty columns |

## The release payload itself

Built by `release/make-public-bundle.sh` from `b0fbcd6`, then unpacked into a
scratch directory and tested from, as a stranger would.

| Check | Result |
|---|---|
| files | 437 tracked → **424 published** (13 excluded, each with a reason in `EXCLUDE.txt`) |
| private files present | **none**: AGENTS/CLAUDE/GEMINI.md, `.claude/`, `docs/superpowers/`, mockups all absent |
| clone path rewritten | `github.com/seanjosephs/tokenburn` |
| self-scans (absolute home paths, private constitution import, private vault pointer, private checkout layout, links into excluded files) | clean |
| `MANIFEST.sha256` verification after unpacking the tarball | **424 of 424 OK** |
| reproducibility: manifest digest across two cuts | identical |
| reproducibility: tarball across two cuts | **byte-identical** |
| `npm install`, first start, `/healthz`, fresh counts, dashboard | the *Install from nothing* rows above, run from the `cef2ab2` export |
| all five suites from the export | the *Tests* table above |
| manifest digest of the `b0fbcd6` cut | `041a593…b882` |
| manifest digest of the `5672113` cut | `adaf950…08f9` |
| manifest digest of the `cef2ab2` cut | `9faafd5…ea9e31` |

## On a real machine, with real data

*Carried over from `cef2ab2`*: v0.1.1 was not installed on this machine.
The opposite kind of evidence, kept separate on purpose: one installed build,
one store with months of readings in it. The build installed on this machine is
`40d3b71`, the one that changed the bundle ID; `cef2ab2` adds the first-run and
build fixes below, none of which change how an existing store opens.

At `40d3b71`:

| Check | Result |
|---|---|
| the new bundle ID, on a Mac where macOS 26 had stopped showing the old one's menu bar item | the strip back in the menu bar, on the main display and the one below it |
| the store the new build opened | **0 migrations run**; row counts in six tables identical before and after |
| settings carried from the old ID's WebKit storage | **20 of 20** saved settings identical under `com.seanjosephs.tokenburn`; the old folder left in place |
| **helper → store**, no `Origin` header, in the 1¾ hours after the reinstall | 71 readings: 11 from local files, 60 from provider APIs |
| **extension → store**, `Origin: chrome-extension://…`, same period | 6 readings |
| **app window → store**, `Origin: http://127.0.0.1:6601` | 200 |
| a page origin, and a rebound `Host` | **403**, both |
| `/auth/v1/token` | **404**: there is no sign-in route |
| extension published on start | *carried over from `c8c9c66`*: copied to `~/Library/Application Support/Tokenburn/extension`, identical to the source apart from its tests, fixtures, README and `package.json` |
| extension options page in Chrome | *carried over from `964d634`*: "Connected to Tokenburn on this Mac" |
| `cannot-start.html` in the real app window | *carried over from `964d634`*: the `no-start` branch, forced with a server stub that never binds |

## A DMG sent to a stranger on macOS 26

A macOS 26.6.2 (25G83) VM cloned from `ghcr.io/cirruslabs/macos-tahoe-base`, at
1920×1200, driven from this machine with `release/vm-test/`. The image ships with
Gatekeeper assessments **disabled**, SIP disabled, passwordless sudo and
Homebrew's Node, which is nobody's first Mac: `strip.sh` turned Gatekeeper back
on and removed Homebrew and every Node the app could find, until a login shell
found no `node`, `npm` or `brew`. SIP stayed off; the image has no recovery
volume to turn it back on from. The DMG reached the guest the way a download
does: Safari fetched it from a server on the guest's own loopback, which is what
puts macOS's quarantine mark on it.

At `5672113`, the v0.1.1 candidate DMG, on its own fresh clone at 1728×1080:

| Check | Result |
|---|---|
| the image, as it shipped | Gatekeeper assessments disabled, SIP disabled, Homebrew's `node@24`; after `strip.sh`, assessments enabled and a login shell finds no `node`, `npm` or `brew` |
| Safari, from the guest's loopback | "Do you want to allow downloads on "127.0.0.1"?" Allow; after the drag to Applications the app carries `com.apple.quarantine` (`0183;…;Safari;…`) |
| the four steps | exactly as at `2f3b3a5` below: **"Tokenburn" Not Opened** with Done; **"Tokenburn" was blocked to protect your Mac.** and Open Anyway; **Open "Tokenburn"?** with Open Anyway; an administrator's name and password |
| the password | not typed; cancelled, and finished with `sudo xattr -d com.apple.quarantine`. A launch while the password prompt was still on screen failed with LaunchServices error −10673 until it was cancelled |
| first launch, no Node | the no-Node screen; "tb —" in the menu bar |
| Node | `node-v24.21.0.pkg` from `nodejs.org/dist/latest-v24.x`, sha256 checked against its `SHASUMS256.txt`, installed with `installer`; v24.21.0 |
| **Try again** | the dashboard and the setup guide at **0 of 3**; `/healthz` 59 migrations; the app `com.seanjosephs.tokenburn` 0.1.1, signature valid; 26 presets, 0 tools |
| Add ChatGPT: Go, $8, monthly, don't know, Provider | **1 of 3**; the card reads renewal not set; ChatGPT's mark in the menu bar |
| Ultra with that one dial, at the app's 1600-point window, nothing on the rail | the dial whole |
| the helper command, typed as the guide shows it | "loaded com.tokentool.helper — runs every 300s and at login"; `helperInstalled: true`; **App Background Activity** names the Node.js Foundation |
| one manual reading, written through the store's API rather than typed in Settings | 30% used; the guide at **3 of 3** and gone; 70% in the menu bar |
| the demo stack, into a fresh store with the first set aside | 5 tools; Ultra at the same window: Claude Code and ChatGPT **both whole beside the rail**, the layout v0.1.0 cut off |
| the menu bar and the popover on the demo stack | the strip: ChatGPT 59% ✓, Claude Code 42% ✓. The popover: ChatGPT's weekly cap ⚠ 59%, resets 13h 56m; Claude Code's 5-hour window ✓ 42%; Flow 820 credits; Nimbus 320 credits; Grok $4.00. The strip rated ChatGPT by headroom alone and the popover by pace, so they disagreed; `b0fbcd6` fixes that, below |

At `b0fbcd6`, the release candidate, installed over the `5672113` one on the
same VM:

| Check | Result |
|---|---|
| Tokenburn quit, the new DMG downloaded in Safari | saved as `Tokenburn_0.1.1_aarch64-2.dmg` beside the first; sha256 identical to the build |
| dragged over the installed copy | "An older item named "Tokenburn" already exists in this location." Replace |
| the replaced app | quarantined by Safari; carries the new strip rule |
| first launch | **"Tokenburn" Not Opened** again: an update takes the four steps again; approved as above |
| the demo stack, reloaded so its readings were fresh | the strip: ChatGPT **59% ⚠ in orange**, Claude Code 42% ✓, **agreeing with the popover** (ChatGPT's weekly cap ⚠ 59%) and with the flame on the dashboard |

On the same VM and app, with this demo stack loaded (the defect v0.1.2 fixes; see *The first renewal banner on macOS 26*):

| Check | Result |
|---|---|
| first renewal review due | the app stamped `notified_at`; macOS showed its first-time **"Tokenburn" Notifications** request instead of a banner |
| Options → Allow, then the demo reloaded into a fresh store | the review stamped again and, in Notification Center, **"Claude Max 5x renews Sep 30 · $100.00. Decide in Tokenburn. Nothing is sent to Anthropic."** |

Not re-run in this pass, and unchanged since `2f3b3a5`: a date picked in the
form, the helper losing its Node, nvm, Quit, backup, and whether a store
survives an update: the update above replaced the store with the demo stack
straight after, so data continuity rests on the `cef2ab2` row.

At `2f3b3a5`, a fresh clone:

| Check | Result |
|---|---|
| the downloaded DMG | byte-identical to the build; quarantined by Safari (`0083;…;Safari;…`) |
| dragged to Applications from the DMG window | the app carries the mark; `spctl --assess`: rejected |
| double-click | **"Tokenburn" Not Opened**, with Move to Trash and Done |
| System Settings → Privacy & Security → Security | **"Tokenburn" was blocked to protect your Mac.** and **Open Anyway** |
| Open Anyway | a second prompt, **Open "Tokenburn"?**, with Move to Trash, Open Anyway and Done |
| Open Anyway again | an administrator's name and password |
| the password | **not typed**: the agent driving the VM does not type passwords. Cancelled, and the approval finished with `sudo xattr -d com.apple.quarantine` on the app; `spctl --add` answers "This operation is no longer supported" |
| first launch, no Node anywhere | the **no-Node screen** in the app's window; "tb —" in the menu bar |
| nodejs.org's download page | leads with a Terminal script that installs nvm, then Node 24.21.0 LTS; the **macOS Installer (.pkg)** is further down |
| `node-v24.21.0.pkg` | 93,781,244 bytes; signed, and notarized by Apple; installed with `installer` (the graphical installer asks for the same password) to `/usr/local/bin/node`; `node --version`: v24.21.0 |
| **Try again** | the dashboard; 59 migrations applied; the store running on `/usr/local/bin/node` |
| the setup guide | **0 of 3**; the Tokenburn mark in the menu bar |
| Add ChatGPT without a date | **Add disabled**, "Still needed: who bills you · when it last charged you, or don't know"; the empty date field dimmed |
| a date from WebKit's calendar, then Provider | Add enabled; `billing_anchor` saved as 2026-09-02; the card reads **renews Oct 2**; **1 of 3** |
| the helper command, typed as the guide shows it | "loaded com.tokentool.helper — runs every 300s and at login"; its node `/usr/local/bin/node`; **2 of 3** |
| macOS's notice | **App Background Activity**: "Software from "Node.js Foundation" can run in the background" |
| Node reinstalled through nvm, the `.pkg`'s node set aside | `/healthz`: `helperInstalled: false`, `helperProblem: {"kind":"node-missing","path":"/usr/local/bin/node"}`; the guide back at **1 of 3**: "The helper is scheduled, but the Node it runs is gone (/usr/local/bin/node), so it has not run since." and the command again |
| that command, in a shell with nvm loaded | "note: scheduling with nvm's node (…/v24.21.0/bin/node)." and no warning; the job exits 0; **2 of 3** |
| a line in Codex's session-log format, written for this test (the VM has no Codex) | the helper "wrote 1 reading(s)"; ChatGPT's weekly cap at 42% used; the guide gone at 3 of 3; **58% ✓** in the menu bar |
| the menu bar, through all of that | "tb —" with no store; the Tokenburn mark on an empty one; the tool and its number once a reading lands |
| the Settings footer, as served | the new text; the Supabase-era one absent |
| Quit | 6601 down; app and store processes gone |
| the documented backup, run from inside the app | 5.3 MB |
| relaunch | 0 migrations; the store on nvm's node; the reading and the billing date intact |

At `cef2ab2`, the release DMG from `build-dmg.sh`, on the same VM:

| Check | Result |
|---|---|
| downloaded in Safari | byte-identical to the build; quarantined |
| dragged over the installed copy | Finder: "An older item named "Tokenburn" already exists in this location." Replace |
| first launch of the update | **blocked again**: every download takes the four steps |
| cancelled at the password | the Open Anyway line disappears from Privacy & Security; opening the app again brings back both the block and the line |
| approved as above, launched | 0 migrations; the helper still installed under nvm's node; the reading and the billing date intact; the dial and 58% ✓ back |

At `40d3b71`, the first pass, on its own fresh clone, which found what `2f3b3a5`
fixes:

| Check | Result |
|---|---|
| Add, with the date the form showed | **no `billing_anchor` saved**: WebKit paints today's date into an empty date field, and the form sent the empty value. The card read **renewal not set** |
| the helper's node removed | launchd exited 78 on every run while `helperInstalled` stayed `true` and the guide stayed ticked |
| `install.sh` in a shell with nvm | "warning: only an ephemeral (…) node was found … Install a stable node (e.g. 'brew install node')", to a user with no Homebrew who had followed nodejs.org |
| the Settings footer | "Adds the tool + its charge as YOUR user (RLS-safe RPC — never the SQL editor)" |
| everything else | as at `2f3b3a5`: the download, the four steps, the no-Node screen, the `.pkg`, Try again, the helper, the dial, Quit, backup, relaunch |

The harness is in this payload at `release/vm-test/`: what the base image ships
with, and what it cannot do (type a password, scroll with the wheel, rewrite a
shared file in place). Re-run it yourself; a fresh VM clones from the base image
in under a second.

## True Cost on both surfaces

`ed60443`'s dashboard, served by a store on a scratch port, in a browser at
1440×900 (2x for the README images) and 1600×1000.

| Check | Result |
|---|---|
| the demo stack, Claude Code (Claude Max 5x, $100/month, 30-day cost $99.78) | the dial panel and Settings both **$1.95 / hr, $4.54 / active day**; before, the panel divided $100 and read $4.55 |
| the same, ChatGPT | both **$5.87 / hr, $3.33 / active day** |
| the dial panel | no "effective 30-day cost" or re-ups line |
| credit plans on the demo stack | Plan Cost **$19.99 / mo** (Google AI Pro, through Flow) and **$12 / mo** (Nimbus Studio): their prices, not the 30-day accrual |
| a copy of Sean's store, restored from that day's backup into a scratch directory and deleted afterwards | Claude Max 20x **$3.39 / hr, $7.98 / active day** on both surfaces; ChatGPT Pro $2.17 / $8.68 on both; Google AI Pro (Gemini, no hours) **$2.49 / active day** leading on both; Opus Pro **$29 / mo** (downgraded from $129 on Sep 6; its 30-day cost is $38.94); HeyGen Creator **$24 / mo** ($288 a year) |
| console errors, every page above | none |
| the README's dial-panel and Settings images | recaptured together from one fresh demo stack, so their figures agree |
| the 0.1.3 candidate DMG (sha256 `d8e30f54…9dc1`) over 0.1.2 on `tokenburn-tahoe-v012-allow` (macOS 26.6.2) | 0 migrations; the served `app.js` carries the change; Settings in the app window: Claude Code $1.95 / hr, $4.54 / active day; ChatGPT $5.87 / $3.33; Flow Plan Cost $19.99 / mo |
| `9d13ff1`: the window's ends at 9pm Central on Oct 2 (02:00 UTC Oct 3), in a test pinned to America/Chicago | Sep 3 through **Oct 2**; the old `toISOString` ends gave Oct 3 |
| `9d13ff1` on the demo stack, in the browser | unchanged figures on both surfaces (local and UTC dates agreed at that hour); no console errors |
| `9d13ff1`'s candidate DMG (sha256 `d6588231…ebe1`) over the first one on the same VM | 0 migrations; the served `app.js` asks for the cost over `windowDays`; Settings in the app window unchanged: $1.95 / $4.54, $5.87 / $3.33, Plan Cost $19.99 / mo |

Seen on the way: that VM had been stopped hard with `tart stop` (a power cut,
in effect). On the next boot, v0.1.2, reopened at login, showed "Tokenburn's
database did not start" after its 30-second wait while the store came up at 41
seconds. v0.1.4 fixes the waiting; see *A slow store on macOS 26*.

## Icons that open their tool, and a word when Fable goes quiet

Where Fable's reading went, on Sean's Mac (read-only):

| Check | Result |
|---|---|
| Claude Code's buckets in the live store | 5-hour and weekly fresh (via `local_file`, the estimate); Fable last read 2026-10-01 10:31:59 UTC via `api_endpoint`, expired |
| the helper's get_usage request, sent by hand to `~/.local/bin/claude` (2.1.222) | `rate_limits_available: false`, `subscription_type: null` |
| `claude auth status` | `"loggedIn": false` |
| the Keychain item "Claude Code-credentials" | modified 2026-10-01 10:32:00 UTC, 28 seconds after the last Fable reading |

| Check | Result |
|---|---|
| the reader run by hand at TT-099, against that signed-out tool | logs "[claude] usage request gave no readings: the claude command-line tool has no plan usage to report: it is signed out, or signed in with an API key rather than a Claude plan. Fable has no other source; run claude auth login" |
| a copy of Sean's store (backup restored to a scratch port, deleted after), Ultra, Claude's Fable bar | "not read since Oct 1", and under the bar "Fable is read only through the claude command-line tool, which has not answered since Oct 1. If it is signed out, run claude auth login in Terminal."; before, "—" and "no current window" |
| a scratch demo store in Chromium, each icon clicked with `window.open` recorded | Ultra's centre icons and rail icons and the popover's row icons: Claude Code `https://claude.ai/new#settings/usage`, ChatGPT `https://chatgpt.com`, Google Flow its Google One credits page, Grok `https://x.ai`; Nimbus Render (no known site) opens nothing; no console errors |
| a reload fired while a click on Flow's popover icon was held, v0.1.4's popover against this one | v0.1.4 redrew once mid-click and lost it; here the redraw waited and the page opened |
| the candidate DMG (sha256 `e969ead5…168b`) over 0.1.4 on `tokenburn-tahoe-v012-allow` (macOS 26.6.2) | 0 migrations; clicking Claude's centre icon on Ultra opened Safari at claude.ai (the VM is not signed in, so its sign-in page); with Safari the active app, one click on Grok's popover icon opened x.ai |
| an earlier candidate, without the redraw hold | the first popover click opened nothing and the second did, with or without the main window under the popover; `accept_first_mouse` alone did not change it |

Not covered: Sean signing the tool in and Fable reading again (his step); the
other tools' usage pages behind their sign-ins.

## A slow store on macOS 26

`tokenburn-tahoe-v012-allow` (macOS 26.6.2, 1920×1200, the demo stack). A slow
store was made on demand: `TOKENBURN_NODE` set through `launchctl setenv` to a
script that answers `--version` at once and otherwise sleeps before running the
real Node, or exits with an error.

Where a 37-second open could come from, measured on the same VM with the app
quit:

| Database open (`PGlite.create`) | Result |
|---|---|
| warm, after a clean close | 0.8 to 1.0s |
| file cache purged (`sudo purge`), after a clean close | 0.4s |
| warm, after the holding process was killed with `kill -9` | 3.0s |
| cache purged, after `kill -9` | 0.6 to 1.2s |
| the whole app launched 2 minutes after a boot that followed a hard stop, load average 35 | listening 4.0s after launch |

| Check | Result |
|---|---|
| v0.1.3, a store that starts after 45s | the store serving at +46s (17:44:24); at 17:45 the window still "did not come up within 30 seconds" and the menu bar "tb —" |
| v0.1.4 (`81e5cad`, DMG sha256 `b30889e2…3f43`), the same 45s store | +20s a blank window; +36s "Tokenburn's database is still starting … Your dashboard opens here by itself as soon as it is ready"; the store serving at +47s; +56s the dashboard, and the menu-bar strip drawing 9% and 59% |
| v0.1.4, a store that exits at once | "Tokenburn's database did not start" on screen by +8s, the first look (v0.1.3 waited 30s to say it) |
| v0.1.4, an ordinary launch | listening 1.3s after launch; the dashboard and the strip as usual; the store's log: "database opened in 0.5s; listening 0.7s after node started" |

Not covered: a real Mac losing power, and a store that never starts while
staying alive (it stays on "still starting", with Try again).

## The first renewal banner on macOS 26

Fresh clones of `ghcr.io/cirruslabs/macos-tahoe-base` (macOS 26.6.2, 25G83) at
1920×1200, none of which had ever decided Tokenburn's notifications. Each got
the candidate DMG through the share folder (the install path itself is the
section above, unchanged in this pass) and `release/vm-test/renewal-install.sh`:
first launch on an empty store, quit, the demo stack, second launch with the
Claude Max 5x 7-day review already due. `renewal-state.sh` read the store's due
reviews and `usernoted`'s log. Times are the guest's, UTC.

At `1a66f57`, the first candidate (permission check, plugin still posting):

| Check | Result |
|---|---|
| second launch | macOS's **"Tokenburn" Notifications** request; the review `notified_at: null` while it was up |
| Options → Allow at 07:37:20 | the review stamped 07:37:32; no banner, and Notification Center read "No recent notifications" |
| `usernoted` at 07:37:32 | "Legacy client com.seanjosephs.tokenburn connecting to modern client. You can't mix modern clients with legacy clients." then "Denying message" |

At `c28a579`, DMG sha256 `02219ed9…a377`:

| Check | Result |
|---|---|
| second launch | "Requesting authorization with options 6" and the request presented; the review **`notified_at: null`** at 07:47:35, two minutes after the request |
| Options → **Allow** at 07:48:02 | "Authorization set for com.seanjosephs.tokenburn to allow: YES"; at 07:48:11.8 the banner request added, "Presenting … as banner"; **"Claude Max 5x renews Oct 7 · $100.00 / Decide in Tokenburn. Nothing is sent to Anthropic."** on screen; stamped 07:48:12.007, after macOS accepted it |
| the stamp cleared, the app relaunched, Tokenburn the frontmost app | the banner shown over it; stamped 07:49:28 |
| a second clone, Options → **Don't Allow** at 07:52:47 | "allow: NO"; nothing added, the review `notified_at: null` after three more ticks |
| System Settings → Notifications → Tokenburn → Allow notifications, at 07:54:28 | the waiting review posted at 07:54:32, presented as a banner, stamped 07:54:32.400 |
| a third clone, driven only by the committed `renewal-install.sh` and `renewal-state.sh` | request presented 07:58:39; unmarked until Allow at 08:02:19; added and presented 08:02:30; stamped 08:02:30.160 |

The update path, with the release DMG built from payload `cf998f2` (sha256
`a9d9453a…3bcb`, its app identical to the `c28a579` candidate's: 599
resource files, Info.plist and binary), on `tokenburn-tahoe-v011`: the VM that
ran v0.1.1 with the demo stack and had allowed notifications through the old
app's first-time request, a week later by its clock.

| Check | Result |
|---|---|
| 0.1.1 quit, the 0.1.2 app copied over it, both due reviews' stamps cleared (test only), relaunched at 10:30:57 | no permission request; the 7-day review added and presented at 10:30:58, the 1-day review at 10:31:00, oldest first; both stamped. An Allow given to 0.1.1 carries over |

Not covered: a review that comes due while the app is running (each run here
had it due at launch, which is the same tick path), Focus modes, and the
Persistent alert style.

## On a machine that had never seen it (macOS 15.7)

A macOS 15.7.7 VM, cloned from `ghcr.io/cirruslabs/macos-sequoia-base`. *Carried
over from `66017a8` and `c8c9c66`*: nothing since changed what these rows
exercise, and the macOS 26 section above covers the same ground at this
revision. One thing learned since, checked on a fresh clone at this pass: that
image also ships with **Gatekeeper assessments disabled** (and SIP off, and
Homebrew's Node), so the "install from the `.dmg`" rows here never had
Gatekeeper look at the app. The macOS 26 section is where it did.

At `66017a8`:

| Check | Result |
|---|---|
| install from the `.dmg` | mounted, copied to `/Applications`, ejected; **signature valid**; 59 migrations bundled |
| first launch, no data | `applied 59 new migration(s)`; `/healthz` ok; app alive |
| the menu bar on an empty store | the **Tokenburn mark**; clicking it opens the popover: "Nothing tracked yet. Open the dashboard, go to Settings, and add the tools you pay for." |
| three tools with readings | the strip draws all three dials |
| after a reboot | 0 migrations; the helper scheduled with the guide's command and reported installed; the strip back with its dials; the **popover opens with the dials in it** |
| Chrome 154.0.8037.58, installed in the VM | the extension **loaded unpacked** from `~/Library/Application Support/Tokenburn/extension` as Tokenburn 0.1.0, service worker active, no errors |
| its options page, **Connect to Tokenburn on this Mac** | Chrome asked once for access to `127.0.0.1`; after Allow, "Connected to Tokenburn on this Mac" |
| its popup | **SYNCED**, showing ChatGPT, Claude Code and Gemini with the app's numbers |
| the strip while Chrome was frontmost | hidden: Chrome's menus left no room on the VM's 1024-pixel-wide screen |

At `c8c9c66`, which differs from `66017a8` only in `dashboard/src/strip.js`:

| Check | Result |
|---|---|
| install and first launch | as above: signature valid, 59 migrations applied, app alive |
| `helperInstalled` on a machine that never scheduled it | **`false`** |
| the setup guide on a real first run | **0 of 3**, every step unticked, with a runnable helper command pointing inside the installed `.app` |
| the extension card on a store with no tools | **absent**: nothing expects the extension yet |
| the menu bar on an empty store | **nothing**, the defect `66017a8` fixes |
| helper LaunchAgent: `install.sh 300`, `plutil -lint`, `launchctl list` | exit 0; OK; loaded. Node baked in: `/opt/homebrew/opt/node@24/bin/node` |
| `./schedule/uninstall.sh` | unloaded and removed |
| the store's lock while running | names the **host** pid (`node`, alive) and port 6601 |
| `backup.mjs` against the held directory | **refused**, exit 1 |
| `run-sql.mjs` against a different store while that one is held | **applied**, exit 0 |
| **every Node on the machine removed, app relaunched** | the **`no-node`** screen; Node restored and **Try again** recovered straight to the dashboard |
| **Quit** | lock cleared, 6601 down, store process gone; a backup straight after **succeeded**, 5.3 MB |

## What was not verified

Stated so the tables above are not read as more than they are.

- **The administrator's password, typed by a person.** Open Anyway was driven to
  the password prompt on macOS 26; the approval was then finished from the
  command line.
- **A Mac with SIP on, and macOS 26.7 in a VM.** Both VM images have SIP off,
  and the macOS 26 image is 26.6.2. This machine runs 26.7 but already has
  Tokenburn installed, so it cannot show a first run.
- **Intel Macs.** The release DMG is Apple silicon only; building on an Intel
  Mac was not attempted.
- **Installing the build toolchain from nothing.** `build-dmg.sh` built from a
  fresh copy of the payload, on a machine that already had Xcode's tools, Rust
  and the Tauri CLI.
- **Homebrew's Node on macOS 26.** The stranger's path there took nodejs.org's
  installer, then nvm.
- **The extension on macOS 26, and its options page at this revision.** The
  macOS 26 VM has no Chrome; the extension rows are from the 15.7 VM and this
  machine, at the revisions they name.
- **The Agent Opus reader.** Reads only while `clip.opus.pro` is open, and has
  not been watched filling from a logged-in page yet. Gemini, Google Flow, and
  HeyGen (including Capture this page on `app.heygen.com`) were verified live on
  macOS in 0.2.1.
- **Windows or Linux.** Not attempted as a place to use Tokenburn. The 0.2.0
  suites, the cut and `cargo test` ran on Linux (*0.2.0 on Linux, from the cut*).

Still not verified on live accounts at 0.2.5:

- **Agent Opus live page read** and Chrome's real site-permission prompt for a
  repeating Capture this page timer.
- **Two macOS-native screenshots** (menu bar popover and renewal banner remain
  from 0.1.x until refreshed).
- **API pollers against live keys.** Every poller is tested against a reply
  built from the provider's documentation. The xAI, Mistral and Cursor readers
  do not call what those providers document today (todo tests name the gap).
- **Four pricing sources unreadable without a browser challenge or JS render:**
  Midjourney (403), `x.ai` / `help.x.com` legacy pages (403; X Subscription
  tiers were read on `grok.com/pricing`), ElevenLabs (challenge marker), and
  Recraft (JS-only shell). Those rows keep their prior `verifiedOn` dates.
