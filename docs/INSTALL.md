# Installing Tokenburn

Every step below was run start to finish against a clean export of this repo and
an empty data directory. The outputs quoted are the real ones.

> In a hurry? [QUICKSTART.md](QUICKSTART.md) is the ten-minute version, and the
> app itself now walks you through setup on first launch. This document is the
> long form: every command, its real output, and what to do when one fails.

Tokenburn is four pieces. **You only need the first one.** The rest are
optional and independent: add them in any order, or never.

| # | Piece | What it gives you | Required? |
|---|---|---|---|
| 1 | **Local store** | the database, the API, and the dashboard, from one command | **yes** |
| 2 | **Desktop app** | a menu-bar strip and a real app window | no |
| 3 | **Chrome extension** | Gemini, Flow, HeyGen, and Agent Opus readers, plus Capture this page | no |
| 4 | **Helper LaunchAgent** | Claude Code, Claude Enterprise, ChatGPT, Antigravity, and API pollers on a schedule | no |

There is no account, no sign-up, no project to provision, no API key to paste
and no password. Nothing is sent anywhere. See [Secrets](#secrets) for the one
optional path that has any credentials at all.

---

## Before you start

The full list of what Tokenburn needs, per dial and for building, is in
[REQUIREMENTS.md](REQUIREMENTS.md). The two that stop you at the door:

**macOS.** Pieces 2 and 4 are macOS-specific (a `.app` bundle and a
LaunchAgent). Piece 1 and the dashboard are plain Node and a browser, so they
are not, but nothing else is tested.

**Node 22.5 or newer.**

```bash
node --version
```

If that prints nothing, or a version below 22.5, install Node: `brew install
node`, or from [nodejs.org](https://nodejs.org). (`helper/package.json` declares
`>=18` and the store's one dependency declares no engine range at all, so older
may work. It is not tested here.)

---

## 1. The local store: the only required step

```bash
git clone https://github.com/seanjosephs/tokenburn
cd tokenburn/local && npm install && node src/server.mjs
```

`npm install` fetches exactly one package (PGlite, Postgres compiled to
WebAssembly). Everything else in the project has zero dependencies.

The first start creates the database and applies the schema. It takes about
20 seconds and prints:

```
Tokenburn local store  ->  /Users/you/Library/Application Support/Tokenburn/pgdata
applied 67 new migration(s)
API + dashboard        ->  http://127.0.0.1:6601/
```

Later starts skip the migrations they have already applied and come up fast.

### Verify it

Open **http://127.0.0.1:6601/**. You should get the dashboard: a dark page with
the Tokenburn wordmark, an empty stage, and **ULTRA / SETTINGS** in the corner.
Empty is correct: you have not told it what you pay for yet.

From another terminal:

```bash
curl -s http://127.0.0.1:6601/healthz
```

```json
{"ok":true,"engine":"pglite","dataDir":"/Users/you/Library/Application Support/Tokenburn/pgdata","migrationsRun":67, …}
```

The real body carries a few more fields after those (where the helper and the
extension live). `migrationsRun` is 67 on a first start and 0 on every start after.

### Where your data lives

`~/Library/Application Support/Tokenburn/pgdata`. Override with
`TOKENBURN_DATA_DIR`; override the port with `TOKENBURN_PORT`. The server binds
to `127.0.0.1` only: nothing outside your machine can reach it.

### Tell it what you track

In the dashboard, open **Settings → Add a tool** and pick the platforms you
actually pay for. 28 presets ship. Anything the catalog has never heard of goes
in through **+ Custom tool** in the same tab, in seven questions.

Only add what you pay for. A preset you do not pay for is a dial that can never
carry data.

### Want to see it populated first?

There is a demo stack of entirely fictional tools, prices and balances:

```bash
# stop the server first (Ctrl-C): the store takes one connection
node local/src/run-sql.mjs db/examples/demo-stack.sql
node local/src/server.mjs
```

It creates five tools (Claude Code, ChatGPT, Google Flow, Grok / xAI API, and a
made-up "Nimbus Render" by "Placeholder Labs") with invented readings that put
one dial in each state the instrument can show. To remove it:

```sql
delete from activity where tool_slug in ('claude-code', 'codex');
delete from tools where name in ('Claude Code', 'ChatGPT', 'Google Flow', 'Grok / xAI API', 'Nimbus Render');
```

---

## 2. The desktop app (optional, macOS)

A menu-bar strip, a popover, and the dashboard as a real window. **The app ships
its own runtime**: it bundles the store, the schema, the dashboard and the
helper, so once it is built it needs no checkout. It still needs Node on the
machine, which it finds by searching known paths rather than inheriting `PATH`.

### Download it

`Tokenburn_<version>_aarch64.dmg` is attached to every release:
[github.com/seanjosephs/tokenburn/releases/latest](https://github.com/seanjosephs/tokenburn/releases/latest).
It is built from the source that release publishes (`release/build-dmg.sh`),
for Macs with Apple silicon. Open it, drag **Tokenburn** to Applications, and
eject it.

Its first launch takes four steps, once per download (an update you download
later takes them again), because it is ad-hoc signed and not notarized; nobody
has paid Apple to vouch for it. On macOS 26:

1. Double-click **Tokenburn**: **"Tokenburn" Not Opened**. Press **Done**.
2. **System Settings → Privacy & Security**, scroll to **Security**, and press
   **Open Anyway** beside **"Tokenburn" was blocked to protect your Mac**.
3. **Open "Tokenburn"?** Press **Open Anyway** again.
4. Enter an administrator's name and password.

Cancel at step 4 and the Open Anyway line disappears; double-click the app
again to bring it back.

### Or build it yourself

For an Intel Mac (untested), or to run your own changes:

```bash
xcode-select --install                    # if you have never installed it
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
cargo install tauri-cli --locked
cd desktop && cargo tauri build --bundles app
```

The first build compiles the whole Rust dependency tree and takes several
minutes. It finishes with:

```
Finished 1 bundle at:
    .../desktop/src-tauri/target/release/bundle/macos/Tokenburn.app
```

That is a 43 MB, ad-hoc-signed app. Verify it before you move it:

```bash
codesign --verify --deep --strict --verbose=2 \
  desktop/src-tauri/target/release/bundle/macos/Tokenburn.app
```

```
...Tokenburn.app: valid on disk
...Tokenburn.app: satisfies its Designated Requirement
```

Install it by copying it to `/Applications`, and then **delete the one left in
the build directory**:

```bash
cp -R desktop/src-tauri/target/release/bundle/macos/Tokenburn.app /Applications/
rm -rf desktop/src-tauri/target/release/bundle/macos/Tokenburn.app
```

Keeping exactly one copy on disk is not fussiness. Spotlight indexes both, and
months later you will open the wrong one and wonder why your changes are
missing.

A copy you build yourself is not blocked.

> Leave `identifier` in `desktop/src-tauri/tauri.conf.json` alone. It keys the
> webview's storage (hidden cards, row order, strip settings), so a new one
> starts with none of them. It changed once, from `com.seanjosephs.tokentool` to
> `com.seanjosephs.tokenburn`, and the app copies the old storage forward on
> first launch; README explains why.

---

## 3. The Chrome extension (optional)

Feeds the **Gemini**, **Google Flow**, **HeyGen** and **Agent Opus** dials from
the pages you are already logged into: one content script per site, each
reading the number that page already shows you. It also provides **Capture this
page** for any other signed-in usage page you want to track without writing code.
It reads only what those pages already show you, and writes only to your own
store.

**Turn those tools on in Settings first.** The extension routes readings to
buckets by name; if the tool is not on the board, the reading is dropped with a
log line.

Then:

1. Open `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. **Load unpacked** → select the extension folder. From a clone that is
   `extension/`. With the installed app it is
   `~/Library/Application Support/Tokenburn/extension`: press ⌘⇧G in the file
   dialog and paste that path. The app has it with a copy
   button
4. Open the extension's **options page** and press **Connect to Tokenburn on
   this Mac**, with Tokenburn.app open

It stays load-unpacked. It is not in the Chrome Web Store.

Chrome will show the folder's path and the permissions it asks for: storage,
alarms, and read access to the Google and HeyGen usage pages. There is no
bundler and no build step: the folder you select is the extension.

The extension refreshes those dials once an hour by opening a brief background
tab on the usage page and reading the number off it. Nothing is typed, nothing
is sent, no chat is saved, and the tab closes itself. The options page says
whether the last refresh worked, and you can turn it off there.

---

## 4. The helper on a schedule (optional, macOS)

Reads **ChatGPT**'s weekly quota (by asking the `codex` CLI for your account's
live limits, plus live `codex credits` and Reset Credits, with Codex's local
logs as fallback), **Claude Code** and **Claude Enterprise**'s 5-hour / weekly /
per-model windows (by asking the `claude` CLI directly), **Antigravity** (when
`agy` is installed), and any configured read-only API pollers, and writes them
to your store. The CLIs ask their own provider for your usage; no message is
sent, no browser opens, and it costs nothing.

See what it would write, without writing anything:

```bash
cd helper && node src/index.mjs --dry-run
```

Write once:

```bash
node src/index.mjs
```

Run it every five minutes and at login:

```bash
./schedule/install.sh 300
```

```
loaded com.tokentool.helper: runs every 300s and at login.
logs: /Users/you/Library/Logs/token-tool-helper.log
stop: helper/schedule/uninstall.sh
```

The argument is the interval in seconds; 300 is the default. Check it is loaded:

```bash
launchctl list | grep com.tokentool.helper
tail -f ~/Library/Logs/token-tool-helper.log
```

`install.sh` resolves Node under `nvm`, Homebrew, or the system `PATH`, and
warns if it cannot find a stable binary. Avoid ephemeral per-shell temporary
directories that disappear when a shell exits.

> **The agent runs the helper from this clone.** Moving or deleting the folder
> breaks it; re-run `install.sh` afterward. Switching branches changes what it
> runs.

---

## Secrets

**There are none.** Nothing signs in to the store and no request carries a key.
There is nothing to rotate and nothing to leak. The only secrets are API keys
you choose to give the helper's pollers, in `local-config.json`.

There is no other path. Tokenburn reads the store on this machine over
loopback: no account, no project, no key, no password. A `url` in
`local-config.json` may name a different loopback port, and the helper refuses
anything that is not on this machine rather than sending your readings to it.

`TOKENTOOL_SUPABASE_URL`, `TOKENTOOL_SUPABASE_ANON_KEY`, `TOKENTOOL_EMAIL` and
`TOKENTOOL_PASSWORD`, which earlier versions read, are ignored; unset them if
your shell profile still exports them.

`service_role` is never used, never asked for, and appears nowhere in this
project.

---

## Backing it up

Your store is a Postgres data directory: many files plus a write-ahead log.
Copying it while the store is running, or letting Dropbox / iCloud / Drive copy
it in the background, produces something that looks fine and fails on restore.

Take a dump instead: one file, written once and closed, safe to put anywhere:

```bash
# quit Tokenburn / stop the server first
node local/src/backup.mjs dump ~/Backups/tokenburn-2026-09-19.tar.gz
```

With the installed app and no clone, run it from inside the app instead: `cd /Applications/Tokenburn.app/Contents/Resources/resources` first. The same goes for `restore`.

```
dumped /Users/you/Library/Application Support/Tokenburn/pgdata
     -> /Users/you/Backups/tokenburn-2026-09-19.tar.gz  (5.3 MB)
```

Restore it onto an empty machine:

```bash
node local/src/backup.mjs restore ~/Backups/tokenburn-2026-09-19.tar.gz
```

If a store is already there, restore refuses until you add `--force`, and even
then it **renames** the existing directory aside rather than deleting it. Both
commands refuse to run while the store is up, rather than racing it.

---

## First-run checklist

| Check | How | Expect |
|---|---|---|
| store is up | `curl -s localhost:6601/healthz` | `"ok":true`, `"engine":"pglite"` |
| schema applied | same response | `"migrationsRun":67` on a first start |
| presets loaded | `curl -s 'localhost:6601/rest/v1/tool_catalog?select=slug'` | 28 rows |
| dashboard serves | open http://127.0.0.1:6601/ | the Tokenburn wordmark, ULTRA / SETTINGS |
| a dial exists | add one tool in Settings | a ring or a rail number appears |
| helper reads | `cd helper && node src/index.mjs --dry-run` | your live windows, nothing written |
| helper scheduled | `launchctl list \| grep com.tokentool.helper` | one line |
| extension loaded | `chrome://extensions` | Tokenburn, no errors |
| app built | `codesign --verify --deep --strict …Tokenburn.app` | `valid on disk` |

---

## When something is wrong

**The dashboard is blank and the page never loads.** The store is not running.
Only `node local/src/server.mjs` (or the app) serves that port.

**A dial says "stale · never".** Nothing has fed it yet. That is honest, not
broken: a dial is never given an invented starting number. Type a reading in
Settings, or wire the feed for it.

**A dial you added by hand never updates.** You can type updates in Settings →
Credits, or open its signed-in usage page in Chrome and use **Capture this
page** → **Save**, then click **Track** under `Settings → Edit → Also
reported`. See [KNOWN-LIMITS.md](KNOWN-LIMITS.md).

**The helper logs "skipped N unchanged" and nothing lands.** It caches the last
reading it wrote per tool per day, with no idea which store it wrote to. Point
it at a different store and it will skip rewriting readings that store has never
seen. Delete its state file and run it again: `helper/local-state.json` when the helper runs from a checkout, or `~/Library/Application Support/Tokenburn/helper-state.json` when it runs from inside the installed app.

**The LaunchAgent worked and then stopped.** Its Node path went away: either a
version manager reaped it, or you moved the clone. Re-run `./schedule/install.sh`.

**The app opens an old version.** You have two copies. See step 2.

**Tests.** From the repo root, not from a package directory:

```bash
node --test dashboard/test/*.test.mjs
node --test local/test/*.test.mjs        # real migrations (~2 min)
node --test extension/test/*.test.mjs
node --test helper/test/*.test.mjs
node --test release/test/*.test.mjs
sh desktop/src-tauri/stage-resources.sh && cargo test --manifest-path desktop/src-tauri/Cargo.toml
```

---

## Removing it

See [UNINSTALL.md](UNINSTALL.md). Nothing about Tokenburn is load-bearing for
anything else on your machine, and the removal is short.
