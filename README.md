<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/tokenburn-wordmark-readme-dark.png">
  <img src="brand/tokenburn-wordmark-readme.png" alt="Tokenburn" width="480">
</picture>

**A Mac menu bar app that tracks every AI plan you pay for: how much is left,
when it resets, and what it is costing you.**

<p><img src="docs/images/menu-bar-popover.png" width="32%" alt="The menu bar and its popover on macOS 26, on fictional data. The strip shows ChatGPT at 59% with an orange warning and Claude Code at 42% with a check. The popover lists ChatGPT's weekly cap, Claude Code's 5-hour window, Google Flow at 820 credits, a custom tool at 320 credits, and a Grok balance of $4.00."><img src="docs/images/dashboard-ultra.png" width="66%" alt="Tokenburn's dashboard on fictional data. Left, Claude Code's 5-hour, weekly and Fable windows in one dial, marked on pace, with a small orange mark for a renewal coming up. Right, ChatGPT's weekly cap under a flame: 59% left with 14 hours to go. Beside them, three balances: Google Flow credits, a Grok prepaid balance, and a custom tool."></p>

The menu bar is what you see all day; click it for the popover, or open the
dashboard for the whole picture. Tokenburn tracks three things:

- **Windows.** One dial per tool, one ring per window (5-hour, weekly, and so
  on): how much is left, when it resets, and a pace marker. A check means you
  are on pace. A flame means plenty is left and not much time.
- **Balances.** Prepaid credits and dollars as plain numbers on the rail beside
  the dials, with when they expire.
- **Money.** What each plan costs, how many of the last 30 days you used it,
  and a review a week and a day before each renewal, with a macOS notification
  when one comes due.

**[Download for Mac (Apple silicon)](https://github.com/seanjosephs/tokenburn/releases/latest)**
· [Install in three steps](#install) · [What was tested](release/EVIDENCE.md) ·
MIT licensed · Free, no account

*Every screenshot on this page is of made-up data: the demo stack in
[`db/examples/demo-stack.sql`](db/examples/demo-stack.sql).*

## The problem

Most AI plans give you capacity on a clock. Claude has a 5-hour window and a
weekly cap. ChatGPT has a weekly cap. Google Flow grants monthly credits that
do not roll over, and HeyGen's roll over only once. Whatever is left when the
clock runs out is gone, and none of these tools tells you beforehand that a
window is about to close with plenty still in it. Finding out means opening
each tool's usage page, one at a time.

The plans themselves renew on their own, month after month, and a billing page
shows the price but not how much you actually used what you paid for.

Tokenburn puts all of those clocks in one place. Each window gets a dial: how
much is left, when it resets, and a pace marker showing where you would be if
you spread your use evenly. The state it exists to catch is the one that is
easy to miss: **plenty left, not much time.** That dial gets a flame, so you
know to reach for the bigger model or the longer job while it still counts.
Alongside the dials it keeps what each plan costs next to how much you used
it, and asks you before each renewal whether to keep it.

## Who it is for

- You pay for more than one AI subscription or credit pack, and some of them
  reset.
- You use a Mac with Apple silicon.
- You would rather glance at the menu bar than open five usage pages.
- You are fine pasting one command into Terminal during setup.

It is a tool for one person: your accounts, on your Mac. There is no team mode
and no sync between machines.

## What it looks like

**Plenty left, not much time.** Click a dial for the detail. Here ChatGPT's
week is 92% gone and only 41% used, so 59% of it is still available for the
next 14 hours:

![ChatGPT's weekly cap in detail on fictional data: 59% left, 41% used, 92% of the week elapsed, 51 points behind pace, about 14 hours left. Below, its last 30 days: 3.4 hours over 6 days, True Cost $5.76 an hour and $3.27 an active day.](docs/images/dashboard-chatgpt-focus.png)

**One plan, several clocks.** Claude Code's 5-hour, weekly and Fable windows
share one dial, and each gets its own line against its own pace:

![Claude Code's three windows in detail on fictional data: 5-hour 42% left, weekly 36% left, Fable 9% left, each with a pace marker. Below, its last 30 days: 50.4 hours, True Cost $1.94 an hour and $4.66 an active day, and a small orange mark for the renewal coming up.](docs/images/dashboard-claude-focus.png)

**What each plan is worth to you.** Settings keeps one row per plan: the last
30 days of use, how many of those days you used it, and, where Tokenburn can
see hands-on hours, what the plan cost you per hour. Five days before Claude Code renews, its review
lays out the numbers and asks Keep, Upgrade, Downgrade or Cancel. Tokenburn
records your answer and never contacts the provider; you change the plan
where you bought it.

![Claude Code's row in Settings on fictional data: renews in 5 days, 30 days of activity squares totalling 50.4 hours, 21 of 30 days used, True Cost $1.94 an hour and $4.66 an active day, and a renewal review with Keep, Upgrade, Downgrade and Cancel.](docs/images/settings-renewal.png)

**Renewals reach you.** When a review comes due, macOS shows one notification:

<img src="docs/images/renewal-notification.png" width="348" alt="A macOS notification from Tokenburn: Claude Max 5x renews Sep 30, $100.00. Decide in Tokenburn. Nothing is sent to Anthropic.">

## What fills itself

28 plans ship as presets, and **Find my tools**, **+ Custom tool**, and
**Capture this page** give you a zero-code path for adding any tool you pay for
without waiting on a built-in reader:

1. Run **Find my tools** in Settings → Add a tool to spot local CLIs, or pick a
   preset / click **+ Custom tool**.
2. Open that tool's signed-in usage or billing page in Chrome, click the
   Tokenburn extension icon, and press **Capture this page**, then **Save**.
3. Open that tool's **Also reported** tab in Settings → Active and click
   **Track** on the numbers you want on your board.

Every dial can also be typed in by hand. These presets have built-in readers:

| Dial | How Tokenburn reads it |
|---|---|
| Claude Code & Claude Enterprise: 5-hour, weekly, weekly · Fable, extra allowance | The helper asks the `claude` CLI every 5 minutes (no prompt cost). A second Enterprise/Team login lives in `~/.claude-enterprise` via `CLAUDE_CONFIG_DIR`. Both show the extra allowance (pay-as-you-go dollars drawn only once a plan cap is hit) when your account has it switched on. |
| ChatGPT weekly cap, Codex credits & Reset Credits | The helper asks `codex app-server` (`account/rateLimits/read`) every 5 minutes for your weekly limit, live `codex credits` balance, and available Reset Credits + expiration dates. Session logs remain the fallback. |
| Antigravity: Gemini 5h/weekly, Partner models | The helper reads `agy usage` when the Antigravity CLI is on `PATH`, or you can update balances in Settings → Credits. Can be attached directly to an existing Google AI Pro subscription. |
| Gemini, Google Flow | The optional Chrome extension reads the usage page you would otherwise open yourself (with a post-reset wake for Gemini's 5-hour window). |
| HeyGen, Agent Opus | Passive Chrome extension capture when you visit their credits page (plus **Capture this page**, verified live on `app.heygen.com`), and manual balance and rollover controls in Settings → Credits. |
| DeepSeek, Runway, Mistral, Grok, Kling via fal.ai, Cursor, GitHub Copilot | Best-effort API pollers built from provider docs (untested against live keys; DeepSeek skips non-USD balances). For any account these do not read, use **Capture this page** instead. |
| Any other tool, including one you added yourself | **Capture this page** in the extension reads its usage page when you press it; **Track** a number it found and that number becomes the dial's reading. |

chatgpt.com itself is not read, so ChatGPT's wallet is typed in. The hours
behind True Cost come from the same local session logs, for Claude Code and
ChatGPT (through Codex); Gemini gets days used, from its usage readings, but
no hours. The full picture, source by source, is in
[What feeds each dial](#what-feeds-each-dial).

## Why you can trust it with your accounts

- **It has no server and no account.** No sign-up, no password, no key to
  paste. Your data is a Postgres database in your own home folder, served only
  to your own Mac on `127.0.0.1:6601`.
- **It sends nothing to us, and there is no "us" to send it to.** The dashboard
  loads nothing from the internet: every script, font and logo ships inside it.
  The readers only talk to tools you already use: the `claude` and `codex`
  CLIs, those tools' own usage pages in your Chrome, and, if you add a key,
  that provider's own API.
- **It only watches.** It never cancels, changes, renews or pays for anything.
  Before a renewal it names the price and shows what the plan cost and how
  much you used it; the decision stays yours.
- **All of the source is here**, under the MIT license, and the app you
  download is built from this repository by
  [`release/build-dmg.sh`](release/build-dmg.sh).
- **What was tested is written down.** [release/EVIDENCE.md](release/EVIDENCE.md)
  records what was run before each release, on what, and what came back,
  including a stranger's install on a fresh macOS 26 machine. It also lists
  what was not tested.

## Install

1. **Download** `Tokenburn_<version>_aarch64.dmg` from the
   [latest release](https://github.com/seanjosephs/tokenburn/releases/latest),
   open it, and drag **Tokenburn** to Applications.
2. **Allow the first launch.** The app is not notarized by Apple, so macOS
   blocks the first launch of each download until you say otherwise. On
   macOS 26 that takes four steps, once:
   1. Double-click **Tokenburn**. When macOS says **"Tokenburn" Not Opened**,
      press **Done** (not Move to Trash).
   2. Open **System Settings → Privacy & Security**, scroll to **Security**, and
      press **Open Anyway** beside "Tokenburn" was blocked.
   3. macOS asks **Open "Tokenburn"?** Press **Open Anyway** again.
   4. Enter your Mac's administrator name and password.
3. **Follow the setup panel.** Tokenburn opens its window on a panel with
   three live checkmarks that walks you through the rest: tell it what you pay
   for, install the helper (one command, with a copy button), and watch a dial
   fill.

Updating later means downloading again, and macOS asks for the four steps
again. The long version, with backup and restore, is
[docs/QUICKSTART.md](docs/QUICKSTART.md).

### What you need

- **A Mac with Apple silicon.** Tested on macOS 26. An Intel Mac can build the
  app from source; that has not been tested.
- **Node 22.5 or newer.** The app carries its own database, dashboard and
  helper but not Node. If Node is missing, the app opens a screen that says so.
  Get it from [nodejs.org](https://nodejs.org/en/download) or with
  `brew install node`, then press **Try again**.
- **Port 6601 free** on your Mac.
- **Chrome**, only if you want the extension's dials (Gemini, Flow, HeyGen,
  Agent Opus).

Everything, dial by dial, is in [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md).

## Questions

**Does it spend my usage to read it?** No. The Claude reader asks the CLI for
its usage figures without sending a message, and the CLI reports a cost of
zero. The other readers read logs, pages or balances.

**Why does macOS block it the first time?** macOS opens a downloaded app
without asking only when Apple has notarized it, which takes a paid Apple
developer account. This one is not notarized. The four steps above are Apple's
own way to open it anyway, and a copy you build from source opens without
them.

**Why does it need Node?** The database is Postgres compiled to WebAssembly,
and it runs on Node. Bundling Node would add about 110 MB, more than twice
the size of the app itself.

**My tool is not in the list.** Settings → Add a tool → **+ Custom tool**: seven questions,
and the answers are shown back to you before anything is saved. Feed it by hand
in Settings → Credits, or open its signed-in usage page in Chrome and use
**Capture this page** plus **Track** so the extension feeds the dial with no code.

**Where is my data, and how do I back it up?** In
`~/Library/Application Support/Tokenburn`. Quit Tokenburn and run the one-line
backup in the [FAQ](docs/FAQ.md#how-do-i-back-it-up); it writes a single file you
can keep anywhere.

**Does it work on Windows or Linux?** Not as an app. The store, dashboard and
helper are plain Node and a browser, but only macOS is tested.

**How do I remove it?** [docs/UNINSTALL.md](docs/UNINSTALL.md). It is short, and
nothing is left behind.

More in [docs/FAQ.md](docs/FAQ.md), and everything it cannot do, up front, in
[docs/KNOWN-LIMITS.md](docs/KNOWN-LIMITS.md).

---

## Reference

Everything below is the full manual: how it works, what feeds each dial, the
dashboard, privacy in detail, the desktop app, and what is next.

(A few internal names still say `tokentool`: the dashboard's stored-settings
keys, the extension's message names, and the helper's LaunchAgent label and log
file. Renaming them would orphan settings and schedules on machines that already
run Tokenburn, so they stay. The app's bundle identifier did change once, to
`com.seanjosephs.tokenburn`; the desktop section below says why.)

> This README is the canonical, always-current guide to what Tokenburn is, how to
> install and use it, and what's next. If it's out of date, that's a bug.

## Architecture and customizing Tokenburn

Tokenburn runs entirely on one Mac with no build step for the dashboard, helper,
or extension:

```
  local helper (CLIs + API keys) ──┐
  Chrome extension (usage pages) ──┼──▶ local store (PGlite on 127.0.0.1:6601)
  Settings UI (manual + plans)   ──┘       │
                                           ├──▶ dashboard (Ultra + Settings)
                                           └──▶ desktop app (menu bar + window)
```

| Folder | What lives there |
|---|---|
| [`db/`](db/README.md) | Postgres schema (67 migrations), 28 catalog presets, RPCs, views, and `demo-stack.sql` |
| [`local/`](local/README.md) | Loopback HTTP + PostgREST-compatible REST/RPC server wrapping PGlite |
| [`helper/`](helper/README.md) | Zero-dependency Node reader for local CLIs (`claude`, `codex`, `agy`), session logs, discovery, and API pollers |
| [`extension/`](extension/README.md) | Plain MV3 Chrome extension: Gemini/Flow/HeyGen/Agent Opus readers, popup, and Capture this page |
| [`dashboard/`](dashboard/README.md) | No-build React + Tailwind UI (`Ultra`, `Settings`, and the menu-bar popover `compact.html`) |
| [`desktop/`](desktop/README.md) | Tauri v2 macOS shell: menu-bar strip, popover, native window, and renewal notifications |
| [`prompts/`](prompts/README.md) | Copy-paste prompts for wiring a new API poller, browser connector, or fixture with a coding agent |
| [`release/`](release/README.md) | Deterministic public bundle builder, signed DMG script, verification tools, and test evidence |

**Which path to use when adding or changing a tool:**

| Goal | Path |
|---|---|
| Track a new tool with zero code | Open its usage page in Chrome → **Capture this page** → **Save**, then click **Track** under `Settings → Edit → Also reported` |
| Poll a read-only billing API with your own key | Add a poller in `helper/src/readers/api-pollers.mjs` using [`prompts/new-api-poller.md`](prompts/new-api-poller.md) |
| Read an authenticated browser usage page automatically | Add a content script under `extension/src/content/` using [`prompts/new-connector.md`](prompts/new-connector.md) |
| Add or update a catalog preset, plan, or price | Edit `dashboard/src/catalog.js` and add a migration in `db/migrations/` |

To preview dashboard edits without rebuilding the desktop app, run a scratch
store on a separate port so your real data stays untouched:

```bash
TOKENBURN_DASHBOARD="$PWD/dashboard" TOKENBURN_DATA_DIR=/tmp/tb-dev TOKENBURN_PORT=6699 node local/src/server.mjs
```

## Status

| Tier | Scope | Status |
|---|---|---|
| 1 | Postgres schema (tool → buckets → readings, 67 migrations) + burn-history + unused-history views + confidence-aware reading selection + the subscription/cost layer (`subscriptions` → `subscription_tools`, so a shared charge is counted once; `credit_grants` for dated top-ups that each carry their own expiry, `overage_charges` for usage billed in arrears) + the renewal queue (`renewal_reviews`, raising a 7-day and 1-day review before each renewal, plus `restate_subscription_plan`, migration 52, and orphaned/canceled review dismissal in migrations 56 and 60) + transactional lifecycle RPCs (`onboard_subscription`, `onboard_tool_on_subscription`, `onboard_custom_subscription`, `cancel_subscription`, `reactivate_subscription`, `retire_tool`, `reactivate_tool`) + the notification lifecycle (migration 51: `renewal_reviews.notified_at`, `mark_review_notified`, and the `strip_alerts` view the menu-bar strip reads) | ✅ built + verified |
| 2 | Ingestion: local helper + browser extension | 🔨 helper works end-to-end for **ChatGPT** (`measured` `account/rateLimits/read` from `codex app-server` for weekly cap, live `codex credits` balance, and `rateLimitResetCredits` + expiry, TT-101, with local rollout logs as fallback), **Claude Code** & **Claude Enterprise** (`measured` `get_usage` control request for 5h/weekly/Fable and the extra allowance across both `~/.claude` and `~/.claude-enterprise`, TT-073), **Antigravity** (`agy usage` CLI when installed), and read-only API pollers including **GitHub Copilot** PAT billing; the [browser extension](#browser-extension) reads **Gemini** (hourly + post-reset wake) and **Flow** (hourly, and on a visit) and **HeyGen** / **Agent Opus** passively while their page is open; Claude accounts are helper-fed, not read by the extension; chatgpt.com DOM reading is not shipped yet; the [connector kit](#build-your-own-connector) lets you wire any source yourself. A tool you added by hand is fed through Capture this page plus Track: see [Custom tools](#custom-tools-anything-not-in-the-catalog) |
| 3 | Dashboard: no-build React instrument cluster: **Ultra** daily cockpit with window dials, prepaid pool rings, a credit rail, focused availability + value detail, and in-place **Edit layout** (drag to reorder, flip dual-view pools, hide/show active tools), plus **Settings** (`Active`, `Add a tool`, `Archive`) with locked outer viewport and inner scrolling list, 15x2 30-day activity heatmap beside live resetting quota window bars, 5 drawer tabs (`Plan`, `Credits`, `Timeline`, `Notes`, `Also reported`), catalog picker with feed badges and shared-subscription attachment, and **+ Custom tool** | ✅ built + verified, served by the local store |

What works out of the box today: start the store, pick your tools in Settings,
run the helper on a schedule so ChatGPT, Claude Code, Claude Enterprise, and
Antigravity readings accrue, load the extension unpacked so Gemini, Flow,
HeyGen, and Agent Opus feed themselves as you browse, and watch the dials in the
dashboard. Anything the catalog doesn't carry you can add with **+ Custom tool**
and feed either by hand or through **Capture this page** plus **Track**. Every
other automatic feed in the table below is planned, not built.

## Setup

Everything Tokenburn needs, to run, per dial, and to build, is listed in
[docs/REQUIREMENTS.md](docs/REQUIREMENTS.md).

**The app** (a menu-bar strip and a window, Macs with Apple silicon): see
[Install](#install) above, or [docs/QUICKSTART.md](docs/QUICKSTART.md) for the
long version.

**Without the app**, or to work on it, run the store from a clone:

You need Node 22.5+ and, on macOS, nothing else. (That's the floor this is
developed and tested against. `helper/package.json` declares `>=18`, and the
store's only dependency (PGlite) declares no engine range at all, so lower may
work; it isn't verified here.)

```bash
git clone https://github.com/seanjosephs/tokenburn
cd tokenburn/local && npm install && node src/server.mjs
```

Open **http://127.0.0.1:6601/**. That is the whole setup: the same command
starts the database, the API, and the dashboard, and the dashboard connects to it
with no configuration at all.

There is no account to create, no project to provision, no anon key to paste, and
no password. Your data lives in
`~/Library/Application Support/Tokenburn/pgdata` (override with
`TOKENBURN_DATA_DIR`). See [`local/README.md`](local/README.md) for what the store
is and how to back it up.

### Tell it what you track

Open **Settings** and use **Add a tool**: the catalog picker. It lists all 28
presets with feed badges (`CLI`, `Extension`, `API Key`, `Manual`), counts what's
already on the board, and turns one on with its plan, price, billing day and
billing channel in a single transaction (or attaches a bundled tool like
Antigravity or Google Flow to an existing subscription for the same provider).
There is no "add them all" button on purpose: a preset you don't pay for is a
ring that can never carry data.

For the extension dials, turn on **Gemini** and **Google Flow** —
the extension routes readings to those buckets and drops them (with a log line,
not an error) if they don't exist yet. (Claude Code is helper-fed via the `claude` CLI, not the extension.)

**Find my tools.** At the top of Settings → Add a tool, one press checks what is
already on this machine (the `claude`, `~/.claude-enterprise`, `codex`, `agy`,
`cursor`, `windsurf`/`devin`, `gh`, `opencode`, `wrangler`, and `supabase`
command-line tools, their login folders, and the names of API keys saved in the
helper config), says how each one's dials get filled, and puts **Add** beside
anything not on the board yet. It checks that these things exist and reads the
contents of none of them; no path, account name or key is reported, and nothing
is added until you press Add and fill in the plan.

The same thing from the command line, if you prefer it:

```bash
cd helper
node src/index.mjs --discover              # what is on this machine, per preset (adds nothing)
node src/index.mjs --list-catalog          # the slugs you can instantiate
node src/index.mjs --instantiate chatgpt   # [--plan <plan>] optional
```

`--instantiate` creates the tool and its buckets but no plan or cost; the picker
records the charge too. Ultra only lights a **window dial** for a tool that's
enabled, active, **has a plan set**, and owns a bucket with something to be a
fraction of: so a tool instantiated from the CLI won't get one until you tell
Settings what you pay. A prepaid pool ring and the credit rail don't ask about
the price; they only need the tool to be active: usually reading "stale · never"
until its first reading lands.

**A dial is a window, not a wallet.** Buckets denominated in **credits, tokens
or dollars** are balances, and a balance reads as a **number on the credit rail**
— never a ring, whether or not it states a ceiling. Rings are for units that are
a share of a window (`percent`, `minutes`, `messages`, `requests`). The reason is
arithmetic, not taste: a balance that carries forward is not a fraction of one
period's grant, so drawing it as one produces a fraction over 1: Agent Opus
reading 1,579 against a 1,500 ceiling, Google Flow 1,050 against 1,000: which
clamps to "100% left · 0% used" and then earns a pace verdict scored against that
clamped zero. The rail prints the number it actually has.

**One tool, one surface.** A tool that draws a dial does not also put numbers on
Ultra's rail. Claude Code owns the three named windows *and* a pay-as-you-go usd
wallet, so Ultra shows the dial and leaves the money out. This is the one case
where a number is not on Ultra at all: every tool *without* a dial still puts
everything it has on the rail.

**An overflow wallet is not a balance to watch.** ChatGPT's `usage credits` is
pay-as-you-go money drawn only once a plan cap is hit, and the balance never
expires (migration 50); it does not factor into anything until it is used.
(Claude Code had one too; it retired in migration 55, TT-088, once claude.ai
stopped showing its balance.) So the balance renders nowhere as a number, by design. What matters is
the money actually drawn from it, and that enters **True Cost** on the day it was
drawn, in place of the purchase that funded it: see [Dashboard](#dashboard) below.

### Custom tools: anything not in the catalog

In Settings → Add a tool, **+ Custom tool** onboards a platform Tokenburn has never heard
of. Seven answers: what is it, who bills you, how many and of what, the date it
refills (leave blank if it never does), whether unspent balance carries over, what
you pay, and **how often it charges** (once, monthly, or yearly). Everything
underneath is derived and shown back to you before anything is written:

| You answer | You get |
|---|---|
| no refill date | a prepaid balance with no clock, and the number you typed recorded as today's balance |
| a date, unspent balance **is forfeited** | a monthly renewing allotment: the use-it-or-lose-it shape |
| a date, unspent balance **carries over** | a monthly balance that stacks, so nothing is ever at risk of expiring |

Whether the balance **refills** and whether the **charge repeats** are two separate
questions, asked separately: a pool you pay for every month that never resets is a
real shape (and reports its real monthly cost, not free). The charge question is
asked outright rather than guessed: once a price is on the card you say once,
monthly, or yearly, so True Cost counts what the tool actually costs.

The unit you pick decides where it reads. The card defaults to **credits**, which
is a balance, so a custom tool lands on the **credit rail** as a number: see
[A dial is a window, not a wallet](#tell-it-what-you-track) above. Pick `minutes`,
`messages`, `requests` or `percent` and it draws a ring instead.

It writes the tool, one bucket, its manual ingestion source and the charge in one
transaction (`onboard_custom_subscription`, migration 44). Only the no-refill
shape records an opening reading: on a dated shape a made-up "0% used" against a
cycle that's already half over would badge a ring USE IT OR LOSE IT on day one,
so it stays blank until you type a real number.

**Built-in readers cannot match a custom tool by slug**, because it has no
catalog row. Use **Capture this page** in the extension and click **Track**
under `Settings → Edit → Also reported` to bind a captured number straight to
the bucket by id with no code change. Otherwise the balance you type in Settings
**is** the measurement, and the app says so rather than letting you find out: a
stale custom row reads "enter its balance in Settings", never "run the helper".
If the tool *is* in the catalog, add it from the picker instead: the card
refuses a catalog name and points you back up, because a preset can carry
built-in readers and a hand-named copy of it never can.

### Claude, automatically (no setup)

If the `claude` CLI is installed and signed in, the helper already reads your
real 5-hour/weekly/Fable numbers: nothing to wire up. It asks the CLI's own
`get_usage` control request each tick (TT-073): no cost, no session left
behind, and the only source that sees Fable's own weekly cap at all. Override
where it finds the binary with `"claudeSdk": { "binPath": "/ABS/PATH/claude" }`
in `helper/local-config.json` if a LaunchAgent's minimal `PATH` can't find it;
opt out with `"claudeSdk": { "enabled": false }`. When the CLI gives no
readings, the helper's log names the reason (signed out or on an API key, not
installed, no answer, a failed request), and Ultra's Fable bar reads "not read
since" a date with the fix (`claude auth login`) once an hour has passed with
nothing (TT-099); the other two windows fall back to the JSONL estimate.

**Where that file lives.** Running from a clone, it is `helper/local-config.json`,
as written throughout this README. Running the installed app, the helper reads
`~/Library/Application Support/Tokenburn/local-config.json` instead, because a
file inside a signed app cannot be edited. The app puts a
`local-config.example.json` in that folder on first start; copy it, keep what
you need, and the next helper run picks it up. `TOKENBURN_HELPER_CONFIG` points
it anywhere else. A rejected API key is named in the helper log.

### Wire the Claude statusLine (optional: for a terminal workflow)

A statusLine only ever fires when you run `claude` from a terminal, so this is
worth wiring up only if that's how you use Claude Code; it fills the same
dials the section above already covers automatically otherwise. Add a
`statusLine` to `~/.claude/settings.json` pointing at the shipped script. **Use an
absolute path to `node`, not the bare command**: under a version manager
(fnm/nvm) that path is often only visible to your interactive shell, not to
however Claude Code spawns the statusLine process, so `"command": "node ..."` can
silently never run. Use the absolute path to your clone too:

```json
{
  "statusLine": {
    "type": "command",
    "command": "/ABS/PATH/TO/node /ABS/PATH/tokenburn/helper/statusline/tokenburn-statusline.mjs"
  }
}
```

On your next Claude Code turn it writes `~/.claude/rate_limits.json`. The helper's
`measured` reading then outranks the reconstructed estimate automatically.
Requires a Claude Pro/Max session. Confirm the field shape on your version with
`TOKENBURN_STATUSLINE_DEBUG=1`. Opt out with `"claudeStatusline": { "enabled":
false }` in `helper/local-config.json`.

### Keep it fed

```bash
cd helper
node --test                     # helper unit tests
node src/index.mjs --dry-run    # print your live ChatGPT/Codex + Claude windows (no write)
node src/index.mjs              # write once
./schedule/install.sh 300       # run every 5 min + at login (./schedule/uninstall.sh to stop)
```

The helper only writes when a reading actually changed (state lives in the
gitignored `helper/local-state.json`), so a dormant tool produces zero rows.

The LaunchAgent names an absolute node and script. If either goes away (that
node version uninstalled, the app moved), the store reports the helper as not
installed and the setup guide says which one is missing and shows the command
again; `install.sh` rewrites the job with whatever node you have now.

⚠️ **If you ever repoint the helper at a different store, delete
`helper/local-state.json` first.** It's a change-detection cache keyed only by
tool/day with no idea which backend it last wrote to, so against a fresh store it
will silently skip rewriting readings that no longer exist ("skipped N unchanged"
in its log is the tell). Deleting it costs nothing.

### There is no hosted mode

Tokenburn reads the store on this machine and nothing else. No account, no
project, no key, no password, nothing to rotate and nothing to leak.

A `url` in `helper/local-config.json` may name a different loopback port: a
scratch store on 6699, say: and the helper refuses anything that is not on
this machine rather than sending your readings to it.

## How it works

- **A Postgres in your home directory** holds your data: real Postgres
  (PGlite/WASM) against a local file, with the schema in `db/`. Tokenburn has
  no server and needs no account. See
  [`local/README.md`](local/README.md).
- A **local helper** (`helper/`, zero-dependency Node) reads local-file dials —
  ChatGPT's live account limits from the `codex` app server (rollout logs as a
  fallback); Claude's real 5-hour/weekly/Fable numbers
  from the CLI's own `get_usage` control request (see below), with a
  statusLine-file fallback and a JSONL-reconstruction fallback below that —
  and writes readings to your store over loopback. Planned: API pollers
  (HeyGen, DeepSeek, …) with keys that stay on your machine.
- **Claude, the accurate way (no browser, no cost).** The helper asks the
  installed `claude` CLI directly: it spawns it with the stream-json control
  protocol, sends one `get_usage` control request, and reads back the plan's
  5-hour, weekly, and per-model (e.g. Fable) rate-limit windows straight from
  claude.ai's own usage endpoint (`confidence: measured`); no user message is
  ever sent, so it costs nothing (`total_cost_usd: 0`) and, run with
  `--no-session-persistence`, leaves no session behind. This is the only
  source, local or extension, that sees Fable's own weekly cap. It's
  deliberately not the `@anthropic-ai/claude-agent-sdk` package (the helper
  stays zero-dependency); just the same newline-delimited JSON protocol that
  package speaks, hand-rolled over `child_process`. Two fallbacks sit under it,
  each filling only a window the one above didn't cover: a **statusLine**
  command (`helper/statusline/tokenburn-statusline.mjs`) that Claude Code
  refreshes every turn into `~/.claude/rate_limits.json` (useful if you run
  Claude Code from a terminal, since a statusLine only fires there), and a
  JSONL reconstruction of `~/.claude/projects` transcripts (an estimate, never
  higher than `confidence: reconstructed`) for whatever's left uncovered.
- The helper also mines those same local logs for **engagement receipts**
  (migration 13, `activity` table): per tool per day: sessions, turns,
  hands-on minutes, distinct projects. No consumer usage API exists for
  Claude Max / ChatGPT Plus / Google AI Pro, so the local session logs ARE the
  API; the files that are only estimates for rate limits are exact for
  activity. Feeds Settings and Ultra detail's $/active-day and worth-it verdicts.
  Reliability is judged per plan: a plan none of whose tools have activity rows
  reads "collecting" rather than being scored on a zero it never measured.
  Gemini has no local log, so the helper DERIVES its `gemini-app` rows from the
  extension's scraped readings: a window's used_percent can only rise when you
  used Gemini, so each rise is a turn and rising days are active days (hourly
  resolution, hands-on minutes stay 0: "hours collecting").
  If the table only has recent rows, run `node src/index.mjs
  --activity-backfill-days 30` from `helper/` to re-emit the local 30-day
  activity cache into the store.
  Disable via `local-config.json { "activity": { "enabled": false } }`.
- **Token volume** lands in migration 17's `token_usage` table. Codex feeds it
  automatically: each helper run sums the per-call counts (`last_token_usage`
  on every `token_count` event) in `~/.codex/sessions` and
  `~/.codex/archived_sessions`, one row per local day for the last 35 days,
  source `codex_rollout`. A repeated emission of the same running total is not a
  new call, and a forked thread's opening replay of its parent's history is
  skipped (the parent's own file already counted those calls). It is a floor,
  not Codex's own figure: usage from other machines or cloud tasks never reaches
  these files, and Codex's usage hover buckets by UTC day, so the two will not
  match exactly. Per-file sums are cached in `local-state.json`; only a changed
  file is re-read (the first run reads the whole 35-day window, ~10s). Disable via
  `local-config.json { "codexTokens": { "enabled": false } }`.
  Claude Code's side is still manual: put first-party hover/export rows in
  gitignored `helper/local-token-usage.json`, then run `node src/index.mjs
  --import-token-usage` from `helper/`. When a manual row and an automatic row
  cover the same tool and day, the automatic one counts. Settings and Ultra
  detail display 30-day daily token totals when available, and label
  overview-only snapshots separately.
- A **browser extension** (`extension/`, plain MV3 JS, no build step) reads the
  web tools you're logged into first-party: Gemini and Flow when you visit
  their usage surfaces. Claude Code isn't one of them since TT-073: the
  helper reads it directly. See [Browser extension](#browser-extension).
- When two readers feed the same dial (e.g. Claude Code's helper-side
  `measured` get_usage/statusLine reading and its own `reconstructed`
  fallback), the **highest-confidence fresh reading wins**: measured >
  scraped > reconstructed > manual within the freshness window, newest within
  a rank; if
  everything is stale, latest wins and the dial is marked stale. Staleness is
  **tool-level** (migration 12): stale means the pipeline stopped checking the
  TOOL, so an idle 5-hour window between sessions never flags a tool whose
  weekly feed is heartbeating, a never-fed dial is stale on its own, and
  manual entries never rot.
- **A rolled-over window shows its last reading, not a blank** (migration 29).
  When a reading's window ends, `bucket_status` stops surfacing its live metrics
 : correct, since the number no longer describes the current window, but it
  left visit-fed dials (Claude's 5-hour above all) simply empty until the next
  visit. The view now also publishes `reading_expired`, `last_used_percent` and
  `last_remaining`, so a surface can draw the last real reading dimmed and dated
  ("5-hour · 2h ago") instead of nothing. The live columns are unchanged, so
  anything that hasn't opted in behaves exactly as before. An expired window is
  never *assumed* to have reset to zero: nothing measured that.
- Everything writes *readings*; the dashboard renders a live dial per pool with
  its reset countdown. Views difference the readings into history:
  `reading_deltas` (per-reading consumption, resets clamped), `daily_burn`
  (per-day rollup), and `cycle_waste` / `cycle_waste_summary` (per-reset-cycle
  expired capacity: what fraction of each window closed unused). They feed the
  prepaid days-remaining estimate and the Settings value report.
  Percent-only dials need an `allotment` set to appear there.
- **A tool doesn't have to be in the catalog.** Settings' **+ Custom tool** card calls
  `onboard_custom_subscription` (migration 44), which writes the tool, one bucket,
  its manual ingestion source and the charge in one transaction: the shape
  derived from two answers rather than asked as ten enum columns nobody can
  answer off a receipt. A tool with no catalog row cannot be addressed by the
  built-in readers, so its dial is typed in, or fed by a page you capture and
  track in the extension. See
  [Custom tools](#custom-tools-anything-not-in-the-catalog).
- Any coding agent can build you a **new connector** for a tool we don't read
  yet: see [Build your own connector](#build-your-own-connector).

## What feeds each dial

| Tool | How it's read | Needs your API key? | Status |
|---|---|---|---|
| ChatGPT | the `codex` app server's `account/rateLimits/read` for the weekly quota (helper, TT-101; local Codex rollout logs as fallback), and those logs for daily token volume, main allowance only: a sub-model quota never feeds a whole-tool bucket, and the 5-hour and 3-hour windows are retired since OpenAI's payload carries only the weekly cap (migration 53, TT-062); chatgpt.com DOM reading is still planned | no | ✅ local quota works today, scheduled |
| Claude Code / claude.ai | **the CLI's `get_usage` control request (helper, `measured`: 5-hour + weekly + per-model Fable, straight from claude.ai's usage endpoint, no cost, no session left behind; TT-073)**, falling back to statusLine → `~/.claude/rate_limits.json` (`measured`, terminal-only) and then a local JSONL `reconstructed` estimate. The extension no longer reads Claude at all as of TT-073: its SSE `message_limit` capture and usage-panel scrape (which used to be the only source, TT-088/TT-089) were retired in the same change; usage credits stays retired regardless (migration 55) | no | ✅ works today |
| Claude Enterprise | the same `get_usage` request, run against a second Claude login kept in `~/.claude-enterprise` (`CLAUDE_CONFIG_DIR`): 5-hour, weekly, weekly · Fable, extra allowance. Adding it attaches it to the Claude Code charge, so its cost is not counted twice | no | ✅ works today |
| Google Flow | extension (DOM of `one.google.com/ai/activity` (the labeled "Google Flow credits" counter) hourly and on visit), or manual balance entry in Settings | no | ✅ works today |
| Gemini | extension (`gemini.google.com/usage` page text, hourly, on visit, and 60s after a 5-hour window reset); active days derived by the helper from those readings' rises | no | ✅ works today |
| Antigravity | helper (`agy usage` CLI when installed on `PATH`: Gemini 5h/weekly + separate Partner models pool), or manual balance entry in Settings → Credits; can attach to an existing Google AI Pro subscription | no | ✅ CLI + manual |
| HeyGen | **passive extension scrape on app.heygen.com** (never opens background tabs), plus manual balance, grant, reset date, and rollover controls in Settings → Credits | no | ✅ works: **no API poller**, see note below |
| DeepSeek · Runway · Kling (fal.ai) | API balance | yes | ✅ helper poller (key required). Reads the field each provider documents; tested against a sample of that documented reply, not yet against a live key |
| GitHub Copilot | GitHub REST billing API (fine-grained read-only PAT) | yes | ✅ helper poller (PAT required). Adds up the month's usage items the way GitHub documents the reply; tested against a sample of that documented reply, not yet against a live key |
| Grok · Mistral · Cursor | API balance/usage | yes | ⚠️ helper poller present, unconfirmed: the request it sends does not match what the provider documents today (Grok and Mistral document a different endpoint or key type; Cursor documents none). It writes a reading only if the reply carries the number, and says so in the helper log when it does not. Type the figure in Settings until a live key confirms it |
| Agent Opus | extension scrape of the credits panel on `clip.opus.pro` (visit-driven), plus manual balance entry in Settings | no | 🔬 wired; awaiting first light on the real page |
| The other 13 catalog presets: Perplexity API (dashboard-only, no free read-only balance endpoint), ElevenLabs, Suno, Luma Dream Machine, Recraft, Descript, Midjourney, OpusClip, Supabase, Cloudflare, Replit, Windsurf, v0 | manual balance entry in Settings → Credits (all units including minutes and percent), a captured page you track, or your own connector | no | ✅ manual today; Capture this page awaiting first light on real pages |
| **Anything you added yourself** (+ Custom tool) | manual balance entry in Settings, or **Capture this page** plus **Track**: a tracked number is bound by bucket id, not by catalog slug, so it reaches a tool with no catalog row | no | ✅ manual; 🔬 Capture awaiting first light on real pages |

"Planned" means the catalog preset exists (so you can instantiate the dial and
feed it manually or with your own connector) but no shipped code reads that
source yet. "Wired; awaiting first light" means the scraper + parser + tests
exist but a reading from the real logged-in page hasn't been confirmed —
treat the dial as dark until it isn't. You don't have to wait for us: see
[Build your own connector](#build-your-own-connector).

**How a custom tool gets fed.** The built-in readers resolve a reading to a
bucket through the string key `<catalog slug>::<bucket label>`, built from the
`bucket_slugs` view, which inner-joins `tool_catalog`
(`db/migrations/20260701000037_flat_lookup_views.sql:32`). A tool you added by
hand has no catalog row, so no built-in reader can address it. Since 0.2.0,
**Track** binds a found number to a bucket by its id instead
(`track_observation`, migration 63), so a page you capture for that tool, or a
field a reader reports, becomes its reading with no code change.

Two other ways, if you want a custom tool fed from a source of your own:

1. **Add it to the catalog first**, then instantiate it: a real slug, a real
   template, and the helper can route to it. See §4.2 of the
   [connector contract](docs/CONNECTOR-CONTRACT.md).
2. **Write a connector that resolves the bucket id itself** instead of going
   through the slug map, and posts readings straight to `readings`. See §4.4 of
   the same document.

Otherwise a custom dial is a hand-fed dial, and the app says so on the row rather
than letting you find out.

Fable note: claude.ai reports two separate weekly pools: the all-models
weekly cap and a Fable-specific weekly cap. Migration 14 adds
`claude-code::weekly cap · Fable` as its own bucket (the scraper already
emitted this reading; it had nowhere to land before the bucket existed) —
it shows as its own row in a Claude Code card's detail panel, alongside the
all-models weekly row.

Flow note: `google-flow::monthly credits` is snapshot-fed (migration 9); the
extension writes the remaining-credits counter it reads off the page, and the
dial follows it. That counter is the source of truth. Logging generation
events into `transactions` remains possible as a supplement (e.g. per-project
attribution), but events no longer drive the dial. Earlier versions seeded
this bucket event-style, so the dial ignored the extension's snapshots;
migration 9 flips both the template and any bucket you'd already instantiated.

## Browser extension

`extension/` is a plain-JS Chrome MV3 extension: no bundler, no framework,
same no-build philosophy as the dashboard. Four content scripts, one per site:
gemini.google.com/usage (usage-limits page text), the Google One AI activity
page (`one.google.com/ai/activity`, the labeled "Google Flow credits"
counter), the credits panel on `app.heygen.com`, and the credits readout on
`clip.opus.pro`. All four write readings straight to **your own store** on
this Mac, through one shared `handleReadings` path. There is nothing to sign
in to: connecting the extension saves the store's loopback address. The Google scrapers run in all frames: Google account surfaces often
render the numbers inside an embedded frame. Gemini and Flow dials refresh
from the page view alone.

Claude Code isn't read here at all. It used to be: claude.ai's `message_limit`
SSE event plus a usage-panel scrape, kept live by an hourly background-tab
wake, because no passive local source survived investigation at the time
(statusLine and Claude Desktop's own cache were both ruled out) and a bare
claude.ai visit refreshed nothing. TT-073 (2026-09-19) replaced all of that:
the helper now asks the CLI's own `get_usage` control request directly: no
browser, no tab, and it also covers Fable's own weekly cap, which the
scraper's own fallback (the JSONL reconstruction) never could. See
[the helper section above](#how-it-works) and
[extension/README.md](extension/README.md) for what's left.

Gemini and Flow's dials only refresh from a page visit: there's no passive
local source for either: so the extension keeps them live itself:

- **What it opens** (TT-034): `gemini.google.com/usage` and the Flow credits
  deep link on `one.google.com/ai/activity`, in a brief background tab. The
  content scrapers read the numbers on render: Gemini carries current +
  weekly usage, Flow carries the labeled credits counter. **Nothing is typed,
  nothing is sent, no chat is saved**, so there's no sidebar clutter (this
  replaced an earlier wake that typed "hi" into a pinned chat). The tab is
  never focused and closes itself a few seconds later.
- **Automatic, on by default**: the scheduled wake runs **once an hour**, matched
  to the dials' 3-hour staleness horizon so they stay live continuously. The
  extension's options page says whether the last refresh worked, and you can
  turn it off there. See
  [extension/README.md](extension/README.md#hourly-refresh-on-by-default)
  for the full mechanics.

Setup is load-unpacked: turn on the tools it feeds first: Gemini, Google Flow,
HeyGen, Agent Opus (see
[Tell it what you track](#tell-it-what-you-track); Claude Code is turned on
too, but the helper feeds it, not this extension), then follow
[extension/README.md](extension/README.md); `chrome://extensions` →
Developer mode → Load unpacked (the `extension/` folder of a clone, or
`~/Library/Application Support/Tokenburn/extension` with the installed app) → press **Connect to Tokenburn on this Mac** on
the options page. There is no account and no password. Chrome asks once for
permission to reach `127.0.0.1:6601`; the extension ships with no other access
beyond the capture sites above.

**Capture this page** (any tool, 0.2.0). On a tool's usage or billing page,
open the extension and press **Capture this page**. It reads that one open
tab, because the click grants it, and lists what looks like usage: credits
left, percent used, resets on, renews on, plan, price. Pick the tool it
belongs to and press **Save**. The numbers land in Tokenburn under **Also
reported** for that tool, and **Track** turns one into a gauge or a rail
number. A saved page stays on manual refresh: capture it again to update it.
A timer (every 30 minutes, 1, 2 or 4 hours) is opt-in per page under
**Captured pages**, and Chrome asks you to allow that one site before it
starts. A page that looks signed out writes no reading and shows "signed out"
on its row. **forget** removes the page and gives the site permission back.

The extension popup and the macOS menu-bar drop-down share the same layout
and 4-state pace legend: brand logos (including Antigravity, HeyGen, and Claude
Enterprise), tool name and plan subtitle on the left, side-by-side `5-hour` and
`weekly` (or credit `balance`) columns on the right, and a 4-state legend at
the bottom matching Ultra: green check `on pace`, blue/cyan bolt `burn`, purple
warning triangle `over pace`, and orange flame `use it or lose it`.

The same selection rule that used to arbitrate extension vs. helper for
Claude Code now arbitrates entirely within the helper's own three-tier Claude
chain: **a fresh `measured` reading (get_usage, then statusLine) beats a
`reconstructed` one while fresh** (migration 8; full selection rule in
[db/README.md](db/README.md)). It's the same mechanism, just with
both competing readers now living in one process instead of two.

## Build your own connector

Every dial is just rows in **your** `readings` table, written to **your** store
on this machine: so any script that
can measure a quota can feed a dial. The full spec lives in
[docs/CONNECTOR-CONTRACT.md](docs/CONNECTOR-CONTRACT.md): the row contract, the
`slug::label` bucket addressing (and its failure modes), the confidence ladder,
staleness/heartbeat rules, every tool-registration path, and a
definition-of-done checklist.

You don't even have to read it. [prompts/](prompts/README.md) ships copy-paste
prompts for a coding agent (Claude Code, Codex, whatever you use):
[new-connector.md](prompts/new-connector.md) is the master prompt, with
variants for [API pollers](prompts/new-api-poller.md) (key stays on your
machine) and [local-file readers](prompts/new-local-file-reader.md), plus
[capture-a-fixture.md](prompts/capture-a-fixture.md) for grabbing redacted test
data first. Fill in the blanks, hand it to your agent, and it wires *your* tool
into *your* store: nothing routes through anyone else.

## Dashboard

`dashboard/` is a React + Tailwind app that runs with **no build step** (React
and Tailwind are vendored under `dashboard/vendor/` and served locally). Decision
logic lives in `src/derive.js` and `src/ultra-lib.mjs`: pure, importable, and
unit-tested; `src/app.js` imports React and is therefore only ever a renderer.

**You do not need to serve it yourself.** `node local/src/server.mjs` already
serves it at http://127.0.0.1:6601/ from the same process that holds the data.
The page talks to its own origin, so there is no URL to paste, no key, no
login and no config file. `src/store-client.mjs` is the whole client: a few
dozen lines of `fetch` against the store's `/rest/v1` API.

`Tokenburn.app` bundles its own copy of `dashboard/`, so edits in this checkout
stay invisible to the menu bar until the app is rebuilt. To preview the
checkout against a store without rebuilding, start that store with
`TOKENBURN_DASHBOARD` naming this folder:

```bash
TOKENBURN_DASHBOARD="$PWD/dashboard" TOKENBURN_DATA_DIR=/tmp/tokenburn-scratch \
  TOKENBURN_PORT=6799 node local/src/server.mjs
```

That is a scratch store, not your real one; see
[Testing your own changes](#testing-your-own-changes).

Every surface answers two questions: what's **left**, and what happens **next**
in clock time: no consumed-framing, no bare percents of abstractions.

Two tabs:
- **Ultra: the default daily cockpit.** The real Tokenburn wordmark and a
  quiet two-tab header frame three huge, unframed production split-ring gauges
  on the black canvas in a saved order. Its layout model already supports one or
  two rows so a later Settings density choice or carousel does not need new
  selection logic. Each center provider icon opens its tool: the usage page when
  one is known (Claude Code: claude.ai's), otherwise the main page, and still
  runs the helper and reloads (TT-098). The popover's row icons and the credit
  rail's do the same.
  A subscription with a renewal review to decide wears a small orange Tokenburn
  mark at the bottom-right of its dial, pool ring, or rail row (TT-083);
  clicking it opens that subscription's Settings drawer, where the decision
  is made, and the mark stays until one is recorded. On ChatGPT's dial, the
  reset-credit badge sits above the center mark and the credit balance chip sits
  beneath it; on Antigravity's dial, Flow credits sit as a compact badge in the
  top-right corner.
  The separate state symbol (check/lightning/caution) opens the focused view: the
  other gauges fade, the selected gauge stays visible, and a compact detail
  surface flips open beside it. That fixed, no-scroll inspection puts the wide
  availability bars first: the 5-hour and weekly windows for a tool that has
  them, and for every other dial the windows it actually owns, named by their own
  labels, then a single 30-day output strip with Hours, Conversations, Projects,
  Token Snapshot, and effective True Cost per active hour, including logged
  re-ups and, for a tool with a usd overflow wallet, the money drawn from it,
  the same figure Settings shows. The output strip is omitted when there is no
  30-day activity. Credit pools animate away during focus so the gauge and its
  detail use the whole canvas. Click outside or press Escape to return to the
  cockpit. Cash overage/re-up capacity stays out of Ultra and remains in
  Settings.

  **You choose what Ultra shows.** Use **Edit layout** directly on Ultra to
  drag dials to reorder, flip dual-view credit pools between ring and rail, or
  hide and show active tools. Until you save a layout, Ultra runs the automatic
  placement below. Once saved, that list is the whole of Ultra: a tool that is
  off, or one you add later, stays off until you place it. One tool, one surface
  still holds: a dial on the stage puts nothing on the rail. The layout lives in
  the store (`ultra_placement`, migration 54, written whole by
  `set_ultra_placement`), not in the webview, and **Back to automatic** clears
  it.

  **Every balance lands on one surface.** Ultra partitions your buckets three
  ways:

  | Surface | What lands there | How it draws |
  |---|---|---|
  | **stage dial** | a window with something to be a fraction of (a ceiling, or a `percent` reading that is already the fraction) | a split-ring gauge, with its pace cursor |
  | **pool ring** | a prepaid balance with a stated ceiling and no clock at all (when shown on stage via Edit layout) | one continuous band (no segments, no pace cursor: a balance that never expires has no clock to be behind), the balance printed inside it |
  | **credit rail** | everything else: any credits, tokens, or dollars bucket with no dial | the far-right rail: real icon, balance, live reset/expiry countdown, `*` for an automatically refreshed reading |

  The stage sizes itself to what there is to draw inside a locked viewport whose
  inner panel scrolls without outer rubber-band bounce. Whether a dial is
  *capable* of drawing is decided from the bucket's own metadata (`allotment`,
  `unit`, `reset_kind`) and never from whether a reading exists, so a tool you
  just added draws its dial immediately, dimmed, instead of disappearing until
  something feeds it.

  **When nothing draws, it says which nothing it is.** The four empty states are
  distinct because the remedies are: nothing tracked yet, everything tracked but
  marked inactive, tracked and active but no amount recorded anywhere, or dials
  bare while the rail is full (with the reason: no ceiling, or no plan cost).
  None of them tells you to use a control that doesn't exist.
- **Settings: the full-screen subscription workspace (v5).** Settings locks its
  outer viewport and header summary bar (`Active`, `Add a tool`, `Archive`) with
  no rubber-band bounce, while the active tab list scrolls inside its own inner
  frame (`settings-resting-scroll`). **Active** lists one row per subscription
  charge (keyed on the immutable `subscriptions` id, TT-058), naming bundled
  siblings directly (for example `Google AI Ultra 20× · + Google Flow`), showing
  feed freshness (`Auto-fed · 3m ago`), billing channel (`Provider direct`), a
  compact 15x2 30-day activity heatmap beside **live resetting quota window
  bars** (`5-hour`, `Weekly`, `Partner`, `Fable`), and right-aligned True Cost.
  **Add a tool** holds **Find my tools**, the 28-preset catalog picker with feed
  badges and shared-subscription attachment, and **+ Custom tool**. **Archive**
  holds canceled subscriptions with their full Timeline and Notes intact.
  Clicking **Edit** opens the row's drawer in place inside the scrolling frame;
  closing restores the list position.

  **Add Credits** appears only for a pool you can actually top up with money
  (`purchasable`); Google Flow's bundled credits and percent rate-limit windows
  don't offer it. It requires the cash **Cost** and accepts an optional credit
  **Value**. Enter Value when a purchase bought more credit than it cost, so the
  discount is reflected in True Cost without pretending cash and credit value
  are the same number. Date defaults to the computer's local calendar day,
  supports backdating and future entries, and uses the native calendar picker.
  Every purchase is stored durably in `credit_grants`; when Value is blank, the
  row records the cash amount in USD without inventing a credit quantity. After
  a successful Add, Cost and Value clear and Date returns to today. Legacy
  ledger purchases imported by migration 27 are reconciled one-for-one against
  their server rows, so True Cost and Timeline never count them twice.

  **A usd overflow wallet counts what was spent, not what was bought.** For
  ChatGPT's `usage credits` (unit `usd`), purchases *fund* the
  wallet and do not enter True Cost; the dollars drawn from it (`daily_burn`,
  migration 7) count on the day drawn, valued at the effective purchase rate —
  two $250 packs at $213.20 each made a dollar of Claude's balance cost $0.8528,
  so the $23.74 it drew when the Fable cap hit 100% on 2026-08-27 was a real
  $20.25: or at face value when no costed purchase exists. Since Claude's
  wallet retired (migration 55), Claude's True Cost carries no overflow spend. Credits-unit pools (HeyGen, Agent
  Opus, Flow) are unchanged: their grants cost what they cost, because nothing
  measures their consumption in dollars. The two never double-count.

  **Where plan identity and cost live:** a plan edit calls the owner-scoped
  `update_subscription_plan` RPC (migration 34). It updates `subscriptions` and
  every linked `tools.plan` in one transaction; the existing period trigger
  records either a coherent new plan period or an in-place correction. The UI
  stages the draft immediately and keeps it visible if the server write fails.
  A charge shared by two tools is stored once, so Google AI Pro
  funding both Gemini and Flow counts $20, not $40; an edit on a pool that is
  billed through another plan is refused rather than reaching the funding
  charge. The plan's "starting" date is stored as `billing_anchor`, which is
  what renewal reviews need. Partial edits are completed from the current
  server row before the full-field RPC runs, preserving every untouched field.
  Notes and row order remain local to that dashboard origin, but their
  persistence keys use immutable subscription/tool IDs rather than mutable plan
  labels, so a plan rename cannot orphan them or the legacy ledger.

  **Editing the plan (TT-060).** **Adjust** opens the plan fields seeded from
  the server row, with anything typed locally layered on top: so what the
  editor shows is what a save would send. Before this, those fields read the
  browser draft alone (`tokentool.subCost`), which is absent on any profile
  that never edited a plan there; after the local-first cutover that is a fresh
  profile, so every field rendered blank underneath a drawer that was reading
  the real charge off the server. An annual plan showed Monthly lit with Yearly
  disabled, and a typed price was discarded on save because the write path
  reads the yearly figure for an annual row.

  Editable in place: **called** (the plan label), **paying** (the charge, in
  that plan's own billing period), **billed via** (`managed_via`), plus plan,
  cadence and starting date. Typing stages; blur saves. A rename amends the
  open period rather than forking it: the period trigger counts `label` as
  material, so left to the default intent a rename recorded a `price_change`
  period at a price that never moved. `managed_via` is written with a narrow
  `PATCH` because `update_subscription_plan` has no parameter for it and it is
  not in the trigger's materiality list, so it cannot fork or gap the chain.

  **Restating a plan after a renewal decision (TT-084).** Deciding a renewal
  review as **Downgrade** or **Upgrade** keeps the card up and opens the
  restate step: plan (the provider's purchasable tiers, defaulting to the
  adjacent one in the direction you chose, or custom), cycle, price and an
  effective date. Apply calls `restate_subscription_plan` (migration 52). A
  date that is today or past writes through `update_subscription_plan` with
  that effective date, so the old price closes the day before and the new one
  opens on that date; a future date is scheduled in `subscriptions.pending_*`
  and settles on every refresh once it is due. The drawer's Plan tab shows the
  same step for any acknowledged downgrade/upgrade that was never restated,
  and a small line in the renewal cell names a scheduled change until it
  rolls. Later leaves the decision recorded and the ledger unchanged. The app
  records and never contacts a provider; every message says so. Restating
  again overwrites a schedule; there is no separate forget control yet.

  **The drawer is one tab at a time (v5).** The drawer uses a five-tab strip:
  **Plan · Credits · Timeline · Notes · Also reported**, showing one module at a
  time across the full width. Opening a different subscription starts on Plan,
  because a tab is a view of that row rather than a stored preference.

  Each tab lays its details out **horizontally**. The plan editor is a single
  labelled band: plan, name (custom rows only), cycle (`MO` / `YR` / `Prepaid`),
  paying, via (`Provider`, `Apple App Store`, `Google Play`, `Work / expensed`),
  start, and renewal. Every field is live in place. Picking a plan fills the
  label with brand plus tier and keeps the row's cycle when the preset offers it
  (TT-082). Renewal copy, the macOS banner, and tooltips all read the stored
  name, never the dropdown's price-list text (TT-092).
  Every active row's Plan band carries **Renew**, **Downgrade**, and **Cancel**,
  in or out of the review window. Renew and Downgrade record a decision on the
  reviews already raised for the row's next renewal (`decide_renewal_review`),
  so a renewal answered early never raises a mark; Downgrade then opens the
  restate step. The band shows what is recorded for that renewal.
  **Cancel** ends the plan in this ledger from today behind an **End it** step
  (the review's also records the decision); it never contacts the provider.
  Bundled tools inside a shared charge can be toggled individually with
  `retire_tool` / `reactivate_tool` (**Deactivate** / **Restore**).
  The Credits tab records a dated purchase on any row you can buy credits for,
  including one with no live pool (Claude): the purchase lands on the tool's
  retired purchasable pool, shows in the Timeline, and brings no dial back.
  Under Plan, `subscription_periods` is drawn as a horizontal ribbon of segments
  whose widths are proportional to the days each period covers, the open one
  flagged and outlined. When the chain breaks, the caption below names the fault
  (`gap 2026-08-25 → 2026-09-01`).

  **Credits speaks the same language.** Each pool is one labelled band: pool,
  balance, grant, resets (or *rolls to*, when the pool carries forward); with
  the cycle drawn underneath as a horizontal track, the way the Plan tab draws
  its period chain. `allotment` is genuinely absent on a prepaid or rollover
  pool, so a pool with no grant renders as a single full segment carrying the
  balance and says so, rather than a bar implying a ceiling nobody set: migration
  41 exists because an earlier version invented that denominator. A pool above
  its grant (rollover stacking on the monthly refill) caps the bar at full and
  labels it *over grant* instead of drawing past the end of its own track.

  **Credits is always a tab**, because it is the only place a pool can be
  created. It used to appear only for a subscription that already owned a
  credits- or dollar-denominated bucket, which made the first top-up impossible
  to record: a tool metered purely by percentage windows (ChatGPT's 5-hour and
  weekly caps) had no pool, so it had no tab, so no pool could ever be added. A
  row with no pool now says so and still offers the entry, and recording that
  first top-up creates the bucket it lands in: `credit_grants.bucket_id` is NOT
  NULL, so the grant needs one. What gets created follows what was entered: a
  drawn-down `prepaid_balance` with no cycle reset, denominated in credits when a
  quantity was given and in dollars when the entry is cost alone.

  **Available Credits is the only required field.** Nothing feeds these pools
  automatically: HeyGen has no usable API, Agent Opus and Google Flow are read
  by hand or on a page visit: so the balance you type IS the measurement, not a
  hint for some collector to refine. It leads the band, carries the pool's accent
  colour, and saving it writes a `manual` reading that the row's Credits figure
  reads back immediately. Grant and reset are refinements and are marked
  optional; a blank grant is never written, so filling in a balance can never
  silently rewrite a plan's terms. Credits render as whole numbers everywhere —
  a numeric column hands back `1119.0000`, and seeding an editor with that put
  four meaningless zeros in front of the figure the user is there to correct.
  Dollar-denominated pools keep their cents, because there a fraction is real
  money. Each pool is one row: identity, balance, grant, reset and the cycle bar
  on the same line, with the bar's explanation on hover and only the states worth
  interrupting for (*over grant*, *no grant set*) promoted into the label.

  **Whose number the price is.** The plan band states whether the charge is the
  catalog's or yours, under the field where that number is actually edited. (It
  was tried in the resting hero's True Cost zone as well and clipped there: that
  zone is a big figure and its unit, with nowhere for a sentence to sit.)
  `subscriptions.is_override` cannot answer this alone: `onboard_subscription`
  and `update_subscription_plan` both derive it as "no catalog plan id was
  supplied", so it records whether a plan was picked from the catalog, not
  whether the figure is yours: a hand-typed price on a catalog-linked plan
  still reports `false`. (`onboard_custom_subscription` sets it `true`
  unconditionally, which is the one case where it is honest: there is no catalog
  plan to compare against.) The dashboard therefore compares
  the stored charge against what the catalog publishes for that plan and
  period: **catalog price · verified `<date>`** when they agree, **your price**
  when no catalog plan backs it or the catalog publishes none, and **your price
  · catalog says $X as of `<date>`** when a catalog plan is linked but the
  figures differ. A `priceUnpublished` plan never fabricates a comparison, even
  though its label may quote a figure.

  **Two ways to put a tool on the board**, inside **Settings → Add a tool**.
  The catalog picker splits all 28 presets into what isn't tracked yet and a
  dimmed "Already tracked" strip so the grid never empties as you turn things
  on, with the count of both halves in the header. Opening one asks for plan,
  price, cadence, last-billed date and billing channel, then writes the tool and
  its charge in one transaction. **+ Custom tool**, beside the picker, handles
  any platform that has no preset: see
  [Custom tools](#custom-tools-anything-not-in-the-catalog). **Cancel**, on the
  row's Plan band, is the charge-level removal (behind an **End it** step); it
  is soft so past True Cost stays computable, and **Reactivate** in **Archive**
  reopens the charge from today. Individual bundled tools inside a shared charge
  can also be toggled off and back on with **Deactivate** / **Restore**
  (`retire_tool` / `reactivate_tool`).

Current credit-pool conventions:
- **ChatGPT `usage credits` is an overflow wallet** (migration 50).
  Non-expiring `prepaid_balance`, no cycle, manual-fed: no chatgpt.com scrape
  exists: so the balance is typed in Edit > Credits and topped up via Add
  Credits. It renders nowhere as a number and feeds True Cost through its burn.
- **Claude Code's `usage credits` is retired** (migration 55, TT-088). In
  September 2026 claude.ai's usage panel stopped showing a balance; the card
  now carries only month-to-date spend ("$24.71 this month · No spend limit").
  The extension no longer reads the card, the bucket is inactive, and its
  readings and credit grants stay as history. So Claude's True Cost carries no
  overflow spend, and the strip's overflow flash can fire for ChatGPT only.
- **Agent Opus is ONE credit number** (migration 58), the figure Opus labels
  "Recurring credits". The catalog used to offer a daily and an annual pool that
  match nothing on Opus's page, and the reader wrote to a third name no install
  had, so its readings were dropped. The grant and its renewal date depend on
  the plan; set them in Settings → Credits.
- **HeyGen is ONE credit number** (migration 45). HeyGen's panel shows a monthly
  grant and a rollover pool as a breakdown under a combined headline —
  `13 used · 1,706 remaining`: and the headline is the only figure the content
  script can read. Migration 42 had modelled the breakdown as two buckets and put
  both into the shared catalog preset, from one account's annual arrangement. The
  split was unfillable: the scraper wrote the *combined* total into the bucket
  meant to hold the smaller monthly slice, so any scrape after a manual entry
  counted the rollover twice. One bucket, `credits`, holds the running balance.
  Existing stores fold the two into one reading and **retire** the emptied bucket
  rather than deleting it, so its readings stay as cost history.
- **HeyGen has no API poller, on purpose** (2026-08-11). One existed and was
  removed after testing it live. `GET /v3/users/me` returns only the
  pay-as-you-go **wallet** balance: for a subscription holder that reads `0`
  while the actual credit pool is full, and the poller wrote that zero to the
  dial as `measured`. An empty dial on a three-quarters-full account is a false
  signal, not a degraded one. The real figure is on `GET
  /v2/user/remaining_quota` as `details.plan_credit`, but HeyGen's own response
  marks that endpoint Legacy with a **2026-10-31 sunset** and points migrators
  at the v3 endpoint that lacks the field. Until an endpoint reports plan
  credits, HeyGen stays manual. See the note in
  `helper/src/readers/api-pollers.mjs`.

Plus, across the app:
- Prepaid credit rows show **"≈ N days at"** with **"your pace"** on the next
  line: remaining balance ÷
  recent daily burn from the `daily_burn` view (needs migration 7 and some
  accrued history; hidden otherwise).

If the store never answers (in the app it starts with the window, so this means
it failed to start), both pages say so, name the address they tried, and offer
**Try again**. There is nothing to configure.

Semantic colors: green = ready/on pace, cyan = burn/behind, purple = over pace,
**orange `#FC8000` = use-it-or-lose-it heat**, red `#ef4444` = failures only,
and grey = stale or pooled-credit context.

## Privacy

Tokenburn has no servers and no accounts. Your usage data and your API keys live
**only on your own machine**, in a database file in your own home directory, and
the API that reads it is bound to loopback. Nothing is ever sent to us or
centralized. It's a mechanism you run against your own accounts.
The store has no login at all, so there is no password or session anywhere to
leak. API keys you give the helper for its pollers sit in
`local-config.json` in plain text; treat that file like any local credential.

**Find my tools** (Settings) looks only at this Mac: which command-line tools
are on your `PATH` (`claude`, `codex`, `agy`, `cursor`, `windsurf`/`devin`,
`gh`, `opencode`, `wrangler`, `supabase`), whether their own config folders
(including `~/.claude-enterprise`) exist, and which API key names are filled in
your helper config. It checks that those exist; it does not read what is in
them, and it sends nothing anywhere. The button calls the store on loopback,
which refuses any page that is not Tokenburn's own.

**Also reported** keeps the fields a source sent that no dial uses yet (a plan
name, a second window, a flag), in your store, so you can track or ignore them.
They come from the same replies the helper already reads; nothing extra is
fetched.

**Capture this page** reads a web page only when you press it in the extension
popup, and only the tab that is open. Email addresses, names, links and
anything shaped like a key are blanked before anything is read, and only the
numbers it proposes are kept; the page text is never stored or sent. A timer
on a captured page is off until you choose one, and Chrome then asks you to
allow that one site. **forget** gives the permission back.

Everything the dashboard needs: React, Tailwind, fonts —
is vendored under `dashboard/vendor/` and served locally, so a running dashboard
makes **no third-party requests at all**: the only host it talks to is the store
on your own machine. It works fully offline. (Tool logos are
committed SVGs and PNGs under `dashboard/vendor/logos/`, never fetched at
runtime; a monogram is the fallback for a tool with no mark.) Refresh the pinned
vendor files with `node dashboard/vendor/logos/update.mjs`: the only thing in
the repo that fetches a logo, pinned per-mark against Simple Icons (CC0), and it now emits the
`-color`/`-white` variants too rather than leaving them hand-cut.
Marks are drawn bare, with no tile, border or tinted plate behind them
(TT-052); `dashboard/test/logos.test.mjs` fails any mapped PNG whose corners
are opaque, which is what a baked-in background looks like in the pixels.
Tokenburn's own brand mark and wordmark live under `brand/` (source PNGs) and
are vendored per-surface: the macOS app icon (`desktop/src-tauri/icons/`), the
Chrome extension icon + toolbar action (`extension/icons/`), and the small
header glyph in the dashboard and popup (`dashboard/vendor/brand/`,
`extension/src/popup/icons/`). The macOS app icon is `brand/tokenburn-app-icon-1024.png`: the flat
mark `brand/tokenburn-mark-flat-1024.png` (cropped from the wordmark) on a
dark rounded plate so the white arc survives a light Dock. The Chrome
extension's icons are the same flat mark, unplated. `brand/` holds only those
two sources plus this README's header image and its dark-theme copy (the same
image with the lettering light, as the app's own dark header draws it); the
earlier coin render and its variants are gone, along with the unused wordmark
crops.

The extension is capture-only: it sees only what the pages you visit already
show you, sends nothing anywhere except your own store, and `service_role`
appears nowhere in it. **Capture this page** reads a page only when you press
it, keeps only the numbers it proposes (email addresses, names, links and
anything shaped like a key are dropped before anything is read), and never
stores or sends the page text. A timer on a captured page needs you to allow
that one site in Chrome, and it can be taken back any time. Details in [extension/README.md](extension/README.md).

The renewal banner is the only notification the app posts, and the app posts
it itself through macOS's notification center: it names the subscription and
its price so you can decide in Tokenburn, and nothing leaves the machine.
Tokenburn records the decision you make; it never contacts a provider.

## Desktop app (macOS)

A native shell under `desktop/` (Tauri v2, ~750 lines of Rust) wraps the same
`dashboard/` files: no separate frontend, no build step for the web code:

- **Window**: the full dashboard as a real app.
- **Menu bar**: a live strip next to the clock where each tool wears its own
  brand-colored logo (Claude Code orange starburst, Claude Enterprise white
  starburst in an orange badge with a small `E` beside it, Antigravity blue `A`,
  ChatGPT white OpenAI knot) so neighboring services stay distinct at a glance,
  followed by `%` left and a state glyph on the same pace ladder the popover
  and the window use: ✓ on pace, ⚡ behind, purple ⚠ over pace, orange ⚠ use it
  or lose it, ✕ empty. The percentage and glyph carry the pace color; the logo
  keeps its brand identity. When the strip falls back to a tool's most
  constrained reading (ChatGPT has had no 5-hour window since TT-062, so it
  always does), that window keeps its pace, so the strip and the popover never
  disagree about it; only a no-clock pool is rated on balance alone. Stale tools
  keep a full-brightness mark; the last-known percentage dims beside a hollow
  ring. With nothing to show (no tools yet, only prepaid pools, or every tool
  hidden) it shows the Tokenburn mark alone, so there is always something to
  click. Rendered by the popover webview, handed to the tray as two frames that
  differ only while something is flashing; Rust alternates them.
- **Interruptions** (TT-053). Exactly two things interrupt, and nothing else
  does. *Overflow*: while a plan cap reads 100% and the last scrape showed
  money leaving that tool's usd overflow wallet, the tool's glyph in the strip
  becomes the Tokenburn mark and flashes, popover hidden or not. A tool you
  hid from the strip still flashes: it rides at the end as a standalone purple
  mark, the same never-invisible rule the renewal badge has (TT-086). It stops on
  its own once the cap resets. There is nothing to acknowledge, because it is
  a state of the strip, not a message. *Renewal*: a renewal review coming due
  posts one macOS notification, naming the subscription and its price, and
  puts a small orange Tokenburn mark on that tool's Ultra dial and its Settings
  panel, with the menu-bar strip echoing it on the tool's glyph. The mark clears only when
  Renew or Cancel is recorded for that review in Settings; opening the queue
  changes nothing, and an overdue review stays marked until it is answered.
  Stale feeds and critical dials never escalate past what the strip already
  draws. The mechanism (Rust keeps the beat, the popover paints the frames,
  the store remembers `notified_at` so a banner never repeats across restarts)
  is exercised in `local/test/notification-lifecycle.test.mjs`.
- **Popover**: clicking (left or right) the menu-bar strip opens the
  extension-style drop-down panel on your current Desktop Space: brand logo,
  tool name and plan subtitle, side-by-side `5-hour` and `weekly` (or credit
  `balance`) columns, the 4-state pace legend, and a compact bottom bar with
  `dashboard →`, `kiosk`, and `quit`. Tray mode, wake stale web dials on
  launch, and per-tool menu-bar visibility live under the gear icon. The
  refresh button re-reads the store now, kicks the local helper (the bundled
  one, or `TOKENTOOL_HELPER`), and opens every known visit-fed usage surface it
  can refresh.
- **Pin**: a pushpin button in the popover header. Pinned, the popover stops
  hiding on focus loss and becomes an always-present mini dials window you can
  drag anywhere by its header: separate from the full dashboard. Unpinned
  (the default), it's a classic popover: anchored under the tray icon, gone on
  click-away.
- **Stale-dial wake**: clicking a stale Gemini or Flow row opens its usage
  page; the browser extension's scraper reads it on render: no typing,
  nothing sent (see [Browser extension](#browser-extension)). Mostly a manual
  top-up now that the extension wakes them hourly on its own. A stale Claude
  Code row is different since TT-073: it's helper-fed, so there's no web page
  a click could usefully open: the row says "hit refresh (runs the helper)"
  instead, with no visit link. An **opt-in** popover checkbox, "wake stale web
  dials on launch" (default off), does the Gemini/Flow version once per app
  launch; it only ever runs inside the app, never in a plain browser, and
  skips Claude Code the same way.
- **Kiosk**: `compact.html?kiosk=1` fullscreen, for a small dedicated status
  display (also works in any browser without the app).
- **Fresh by construction**: launch, window focus, popover open, and
  wake-from-sleep all re-query immediately ("you looked" is the refresh
  gesture), and if helper-fed dials are stale at load the app kicks the local
  helper right then (rate-limited) instead of waiting for the next scheduled
  run. Stale web-fed dials are one click from their site.

Download it from the
[latest release](https://github.com/seanjosephs/tokenburn/releases/latest) (Apple
silicon; `release/build-dmg.sh` builds that DMG from the published source), or
build it yourself: install Xcode CLT + [rustup](https://rustup.rs) +
`cargo install tauri-cli --locked`, then `cd desktop && cargo tauri build`
(ad-hoc signed `.app` in `desktop/src-tauri/target/release/bundle/macos/`).
Dev loop: `cargo tauri dev`. The bundle `identifier` in `tauri.conf.json` is
`com.seanjosephs.tokenburn`. It keys the webview's storage (hidden-card,
row-order and strip settings), so changing it is never casual. It was
`com.seanjosephs.tokentool` until macOS 26 poisoned that ID's menu bar state on
a real machine: Control Center stopped hosting any menu bar item for it, through
reinstalls, reboots and the Allow in the Menu Bar switch, while any other ID
showed at once. On first launch the app copies the old ID's WebKit storage to
the new one, so settings carry over; the old folder is left in place. The
LaunchAgent label and the `tokentool.*` localStorage keys did not change.

The renewal banner is posted through macOS's UNUserNotificationCenter under
the app's own bundle ID, so the ad-hoc signature is enough (TT-095). Before
each post the app reads Tokenburn's notification setting. The first due review
raises macOS's one-time request instead of posting, and a review is recorded as
notified only once macOS has accepted its banner, so after Allow it posts on the
next refresh. With notifications off, nothing is posted and due reviews wait
until they are turned back on. A banner shows even while Tokenburn is the
frontmost app. `tauri-plugin-notification` (granted as `notification:default`
in `capabilities/default.json`) remains only for a binary run outside a `.app`
bundle, such as `tauri dev`, where UNUserNotificationCenter is unavailable; the
plugin's own permission calls answer "granted" on desktop without asking macOS,
and once a process has used UNUserNotificationCenter macOS refuses its legacy
posts, which is why the bundled app does not use it. The strip mark does not
wait on any of this; it reads from the store.

**Waiting for the store (TT-097).** The window and the popover that draws
the menu-bar strip both wait for the store as long as the process the app
started is alive; there is no fixed deadline. A store that exits is reported at
once on the cannot-start page. One still starting after 30 seconds gets a
"still starting" page, and the window switches to the dashboard the
moment the store answers, without a relaunch. A fixed 30-second wait once turned
a 41-second start (a macOS 26 VM logging in after a hard stop) into "did not
start" for good, with a blank menu bar. The store's log records how long the
database took to open and how long after Node started it began listening.

**The app ships its own runtime (TT-066).** `beforeBuildCommand` runs
`src-tauri/stage-resources.sh` before the Rust build, because tauri's build
script refuses to compile while `resources/` is empty: staged at bundle time,
as it once was, it worked only in a checkout that had built before, and a fresh
clone could not build at all. `cargo tauri dev` does not run it, so in a fresh
clone run the script once (or build once) first. It stages the local store, its
`node_modules` (PGlite), all of `db/migrations` + `seed.sql`, the
dashboard, and the helper into `src-tauri/resources/`; `bundle.resources` then
copies that into `Contents/Resources/resources/`. The repo's directory shape is
preserved on purpose, because `server.mjs` and `db.mjs` find their siblings
with `join(HERE, '..', '..')`: so neither file needs to know it is running
from a bundle. `local_server_entry()` and `run_helper()` resolve from the
resource dir, with an env override ahead of it and, in a debug build only, the
checkout it was compiled from behind it, so `cargo tauri dev` still works and a
release binary carries no path to anyone's checkout. Adds ~28 MB, for a ~43 MB
app.

The bundle also carries the browser extension and the helper's config example.
Chrome cannot load an extension from inside an app, so on every start the store
copies the extension to `~/Library/Application Support/Tokenburn/extension`
(`local/src/user-files.mjs`), which keeps a loaded extension in step with the
app. `/healthz` reports that folder as `extensionDir`, and the dashboard hands it
over with a copy button: on its own card, not inside the three-step setup
guide, which stops rendering once those steps are done. The card appears when
some pool in the store expects a `browser_extension` feed and none of them has
had a reading from it in the last day, and it goes away again as soon as one
does.

Both webviews load **from** the running store (`http://127.0.0.1:6601`) rather
than from embedded assets. WKWebView treats the `tauri://localhost` origin as a
secure context and silently refuses cleartext `http://` fetches from it: no
socket is opened and the only symptom is `TypeError: Load failed`: so serving
page and API from one plain-http origin is what makes the local store reachable
at all (TT-070). `Info.plist` carries an ATS exception for loopback, required
once the top-level document itself loads over cleartext.

The pages read no config file: their own origin is the store. The staging step
still excludes a checkout's gitignored `dashboard/local-config.js`, which an
older dashboard read and which may name a personal backend.
On the first launch of this asset revision, the macOS shell reloads embedded
assets from their origin so WKWebView cannot reuse a prior build's modules.
The cache-only eviction is then marked complete, so later launches skip it. It
does not clear local ledgers, notes, or row order.

The helper has no password to read: the store is on loopback, so there is
nothing to prove to it. It used to look one up in the macOS Keychain, and
`docs/UNINSTALL.md` still says how to delete that entry if an older version
left you one.

Build with `--bundles app` unless you actually want a `.dmg`. A DMG is a
shareable artifact, and anything embedded in the bundle travels with it.

Install by copying the bundle to `/Applications` and keeping exactly one copy
on disk. A build leaves a second `Tokenburn.app` in
`desktop/src-tauri/target/release/bundle/macos/`, Spotlight indexes both, and
whichever one you happen to pick may be months older than the other: which is
how you end up "running Tokenburn" and seeing a version that predates the work
you just shipped. `desktop/src-tauri/target/.metadata_never_index` keeps
Spotlight out of the build directory; **`cargo clean` deletes it**, so
recreate it (`touch desktop/src-tauri/target/.metadata_never_index`) and delete
the leftover bundle after installing.

## Testing your own changes

The unit suites need nothing running. Run them **from the repo root**: the
paths inside are repo-relative, so running from a package directory gives
`ENOENT`:

```bash
node --test dashboard/test/*.test.mjs    # derive logic, Ultra, Settings, the setup guide, logos
node --test local/test/*.test.mjs        # real PGlite, all 67 migrations + seed (~2 min); restate-plan.test.mjs covers migration 52, ultra-placement.test.mjs migration 54, usd-overflow-wallets.test.mjs migration 55, orphaned-renewal-reviews.test.mjs migration 56, cancel-and-lifecycle.test.mjs migration 60, declared-feeds-match-readers.test.mjs migration 62, source-observations.test.mjs migration 63, page-recipes.test.mjs migration 64, renewal-and-credit-fixes.test.mjs migration 65, monthly pool billing anchors migration 66, plan-label-sync.test.mjs migration 67, capture-paths.test.mjs every bucket's path to Ultra, catalog-onboarding.test.mjs every plan's price and renewals, helper-endpoints.test.mjs the store running the helper, discovery-e2e.test.mjs the real helper against stand-in command-line tools
node --test extension/test/*.test.mjs
node --test helper/test/*.test.mjs
node --test release/test/*.test.mjs      # the publish step, incl. the stale-file regression
```

`local/test/` is the only suite that applies the real migrations: it boots a
throwaway PGlite store, stubs `auth.uid()`, applies `db/migrations/*` in
filename order and then `seed.sql`. Copy that `before()` block for any new SQL
test: the `pglite` package resolves only from `local/`, so SQL tests live there.

Cutting and publishing a release is its own procedure, written down in
`release/README.md`: including why the publish step is a script rather than an
`rsync`, which once shipped a payload whose `SOURCE-REVISION` named the previous
release.

None of that exercises a clean *machine*. Your Mac has Node, a helper
LaunchAgent and a store with history, so it cannot show what someone else's
first run looks like, and it cannot show the "no Node" screen at all.
`release/vm-test/` drives a throwaway macOS VM for that: install from the
`.dmg`, first launch against an empty store, and the cannot-start screen with
every Node on the machine moved aside. See `release/vm-test/README.md`.

For an end-to-end run against a store that isn't yours, point the store at a
scratch directory:

```bash
TOKENBURN_DATA_DIR=/tmp/tokenburn-scratch TOKENBURN_PORT=6799 node local/src/server.mjs
```

That's a full first-run install: 67 migrations, 28 catalog presets, zero tools
on http://127.0.0.1:6799/, leaving your real store untouched. Delete the
directory to start over. The helper's `--dry-run` and reader logic still read
your **real local files** (`~/.claude/projects`, `~/.codex/sessions`) whichever
store you point it at, so this is a genuine end-to-end test, not a mock.

## What's next

- **The renewal queue: surfacing it.** The schema is live: `renewal_reviews`
  raises a 7-day and a 1-day review before each renewal, derived from
  `subscriptions.billing_anchor` (the last date a subscription *actually*
  billed: user-asserted, never invented, and a subscription with no anchor is
  skipped rather than guessed at). Deciding **keep** rolls the anchor forward
  one cycle, but only once that renewal date has actually arrived, so the stored
  date never claims a charge that has not happened. A due review marks Ultra,
  Settings and the menu-bar strip and posts one banner (TT-053, TT-083); the
  mark opens the subscription's drawer, where the decision heads the Plan tab
  (TT-087): signals, then Keep, Upgrade, Downgrade or Cancel. There is no
  separate renewals list; Settings is active tools plus the picker. Downgrade and upgrade now have a
  follow-through (TT-084): the restate step applies the new plan to the ledger
  from an effective date, or schedules it. Keep is still the only decision that
  rolls the anchor; a dated plan change leaves `billing_anchor` alone. Reviews
  record what you decided and nothing else —
  Tokenburn never cancels, downgrades, or contacts a provider on your behalf.
  Where a subscription is billed through the App Store, the review points you at
  iOS Settings → Subscriptions rather than the provider's website, because that
  is the only place the cancellation actually exists.
- **Settings: subscription economics.** Continue expanding dated provider
  terms and capture interfaces beyond the shipped full-screen workspace. Read:
  [billing matrix](docs/provider-billing-matrix.md) (the six tracked services),
  [expanded matrix](docs/provider-billing-matrix-expanded.md) (eleven more), and
  the proposed
  [subscription-state schema](docs/subscription-state-schema.md). Provider terms
  are a **dated snapshot** (refreshed 2026-12-09) and you can override any of them
  with your own contract.
- **`is_override` cannot say "this plan, my price".** `onboard_subscription` and
  `update_subscription_plan` both derive the flag
  as "no catalog plan id was supplied", so the only way to raise it is to null
  `catalog_plan_id`: which also severs the catalog link the provenance display
  reads, and makes the period trigger record the edit as a `plan_change` rather
  than a `price_change`. Keep the link and the flag stays `false` on a
  hand-typed number. The dashboard works around this by comparing the charge
  against the catalog rather than trusting the flag, which is honest but
  leaves the column narrower than its name suggests. Whether to widen it: a
  real boolean set independently of the catalog id: is an open call.
- **Removal with an undo.** Migration 43 landed the semantics: `cancel_subscription`
  closes the open period instead of deleting anything, `retire_tool` stops a tool
  drawing without touching what it cost, readings and credit grants stay hard
  deletable, and the keep-last-period guard now checks *coverage* rather than
  counting rows, so removing a middle period no longer leaves a hole True Cost
  integrates across. **Cancel** on a row's Plan band is the charge-level removal,
  and **Reactivate** in **Archive** reopens the charge from today via
  `reactivate_subscription`. Inside a shared charge, **Deactivate** / **Restore**
  call `retire_tool` / `reactivate_tool` for individual bundled tools.
- **Tier 2: ingestion.** A ChatGPT extension reader, plus more helper API pollers
  for the key-based tools (Copilot, additional credit APIs, …). (Impatient? The
  [connector kit](#build-your-own-connector) covers all of these today.)
- **Extension polish.** Replace the synthetic Gemini/Flow fixtures with
  redacted real captures; the extension stays load-unpacked for now.
- **Tier 3: dashboard.** Burn-history charts on the `daily_burn` view. (One
  dial per pool shipped: a prepaid balance with a ceiling now draws its own
  ring, and anything the stage can't fit keeps its number on the rail.)
- **Desktop polish.** Notarized builds, so a downloaded copy opens without the
  Open Anyway steps; a light-menu-bar template-icon mode (mono logo variants are
  already vendored).

## License

MIT: see [LICENSE](LICENSE). Copyright (c) 2026 Sean Josephs.

## More

- **[What it needs](docs/REQUIREMENTS.md)**: one page: to run, per dial, and to
  build. Check it first.
- **[Start to finish](docs/QUICKSTART.md)**: ten minutes, from removing an old
  copy to a filling dial. Read this one.
- **[Install, step by step](docs/INSTALL.md)**: the long version: all four
  pieces, the real output of every command, a first-run checklist, and what to
  do when something is wrong.
- **[Using it](docs/USING-IT.md)**: what you are looking at once it is open.
  Every dial, glyph, colour and click, the menu bar, the Settings drawer, where
  the numbers come from, and how renewals reach you.
- **[FAQ](docs/FAQ.md)**: the questions this thing actually raises.
- **[Known limits](docs/KNOWN-LIMITS.md)**: everything it cannot do, up front.
- **[Where the numbers come from](docs/PROVENANCE.md)**: the confidence ladder
  for readings, and the dated provenance model behind every catalog price.
- **[Uninstalling](docs/UNINSTALL.md)**: short, and nothing is left behind.
- **[Capture paths](docs/CAPTURE-PATHS.md)**: every preset's capture path and
  what each provider exposes today.
- **[Build your own connector](docs/CONNECTOR-CONTRACT.md)**: the full row
  contract, plus [copy-paste prompts](prompts/README.md) for a coding agent.
- Subfolder guides: [db/README.md](db/README.md),
  [local/README.md](local/README.md), [helper/README.md](helper/README.md),
  [extension/README.md](extension/README.md),
  [dashboard/README.md](dashboard/README.md),
  [desktop/README.md](desktop/README.md),
  [prompts/README.md](prompts/README.md), and
  [release/README.md](release/README.md).

`Bible #N` and `TT-NNN` markers in code comments point at the author's own
decision log and backlog, which live outside this repo. They are provenance —
they record that a line exists because of a specific ruling, so nobody reverses
it by accident. You do not need either document to read, build, run or change
anything here.
