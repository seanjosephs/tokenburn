# What Tokenburn needs

Everything, in one place. If something here is missing, the app tells you on
screen rather than sitting blank; this page is so you can check first.

## To run it

| Need | Why | Check |
|---|---|---|
| **A Mac with Apple silicon.** Tested on macOS 26 | The downloadable app is built for Apple silicon; an Intel Mac can build its own, untested. The helper's schedule is a LaunchAgent. The store and dashboard are plain Node and a browser, but nothing else is tested | `uname -m` prints `arm64` |
| **Node 22.5 or newer** | The database (Postgres compiled to WebAssembly) runs on it. The app does not carry its own Node | `node --version` |
| **Port 6601 free** on this machine | The store, the API and the dashboard are served there, on loopback only | `lsof -i tcp:6601` prints nothing |
| About 45 MB for the app, plus your data | | |

No account, no API key, no password, no Docker, no hosted service.

Install Node from [nodejs.org/en/download](https://nodejs.org/en/download),
either with the Terminal script the page leads with (it uses nvm) or the macOS
Installer (.pkg) further down, or with `brew install node`. If Node is
somewhere unusual, set `TOKENBURN_NODE` to its full path.

**If Node is missing or too old**, the app opens a screen that says so, with
what it found and where it looked. If Node is fine and the database still does
not start, the same screen points you at its log:

```bash
tail -40 ~/Library/Logs/Tokenburn-store.log
```

## For each dial you want filled automatically

Every dial works without any of these: you type the number in Settings. These
are what let a dial fill itself.

| Dial | Needs |
|---|---|
| Claude Code & Claude Enterprise (5-hour, weekly, weekly · Fable, extra allowance) | The `claude` command-line tool installed and signed in on this Mac (`~/.claude` and optionally `~/.claude-enterprise`), and the helper scheduled |
| ChatGPT (weekly cap, live `codex credits`, reset credits) | The `codex` command-line tool installed and signed in on this Mac, and the helper scheduled. Without the CLI it falls back to Codex's session logs, which only update when you run Codex on this Mac |
| Antigravity (Gemini 5-hour/weekly, Partner models) | The `agy` command-line tool installed and signed in on this Mac (optional; otherwise editable in Settings → Credits) |
| Gemini, Google Flow | Chrome 116 or newer, the Tokenburn extension loaded, and you signed in to Google in that Chrome profile |
| HeyGen, Agent Opus | The same extension, and their page open in Chrome when you want a reading |
| DeepSeek, Runway, Mistral, Grok, Kling via fal.ai, Cursor, GitHub Copilot | An API key (or fine-grained read-only PAT for GitHub Copilot) in the helper's `local-config.json` |
| Any other signed-in usage page (including **+ Custom tool**) | Chrome extension **Capture this page** (uses `activeTab` / `scripting`; optional per-site host permission only if you enable a refresh timer) + **Track** in `Settings → Edit → Also reported` |
| Everything else in the picker | Nothing required; all balance units (credits, dollars, percent, minutes) are editable in Settings |

The extension is Chrome only and is loaded unpacked; it is not in the Chrome
Web Store.

## To build the app yourself

The release DMG needs none of this. Build it yourself for an Intel Mac
(untested), or to run your own changes.

| Need | Get it |
|---|---|
| Xcode command-line tools | `xcode-select --install` |
| Rust | `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \| sh` |
| Tauri CLI, version 2 | `cargo install tauri-cli --locked` |
| The store's dependencies | `cd local && npm install`, before the first build |

Then `cd desktop && cargo tauri build`. The first build takes several minutes.

A copy you build yourself opens normally. The downloaded DMG is blocked on its
first launch because it is not notarized, until you allow it: open it once, then
System Settings → Privacy & Security → Open Anyway, confirm, and enter an
administrator's password. [QUICKSTART.md](QUICKSTART.md) has the four steps.

## To run it without the app

Only Node. `cd local && npm install && node src/server.mjs`, then open
`http://127.0.0.1:6601/`. You lose the menu-bar strip and notifications, and
nothing else.
