# Tokenburn: start to finish

Ten minutes. Everything below was run on a real Mac, not asserted.

If you have never installed Tokenburn, skip to **2**.

**What you need:** a Mac with Apple silicon, Node 22.5 or newer, and port 6601
free. Building the app yourself also needs Rust and the Tauri CLI. The whole
list, including what each dial needs to fill itself, is in
[REQUIREMENTS.md](REQUIREMENTS.md).

---

## 1. Remove what you have

**Back up first.** This is the only step that can lose anything:

```bash
cd /path/to/tokenburn && node local/src/backup.mjs dump ~/tokenburn-backup.tar.gz
```

With the installed app and no clone, run it from inside the app instead: `cd /Applications/Tokenburn.app/Contents/Resources/resources` first. The same goes for `restore`.

Quit Tokenburn from the menu bar first: the store takes one connection, and
the dump refuses to run while it is up rather than racing it.

Then:

```bash
cd /Applications/Tokenburn.app/Contents/Resources/resources/helper && ./schedule/uninstall.sh
rm -rf /Applications/Tokenburn.app
```

That unloads the scheduled helper and removes the app. **Your data is not
touched**: it lives in `~/Library/Application Support/Tokenburn`.

Only if you want a genuinely blank first run, also clear the app's own state:

```bash
rm -rf ~/Library/Application\ Support/Tokenburn
rm -rf ~/Library/WebKit/com.seanjosephs.tokenburn ~/Library/WebKit/com.seanjosephs.tokentool
rm -rf ~/Library/Caches/com.seanjosephs.tokenburn ~/Library/Caches/com.seanjosephs.tokentool
rm -f  ~/Library/Preferences/com.seanjosephs.tokenburn.plist ~/Library/Preferences/com.seanjosephs.tokentool.plist
```

The first line deletes your usage history. The dump above is how you get it
back (see step 6).

---

## 2. Install the app

Download `Tokenburn_<version>_aarch64.dmg` from the latest release:
[github.com/seanjosephs/tokenburn/releases/latest](https://github.com/seanjosephs/tokenburn/releases/latest).
It is built for Macs with Apple silicon.

Open the DMG, drag **Tokenburn** to Applications, eject it.

The first launch takes four steps, once per download: an update you download
later takes them again. The app is ad-hoc signed and not notarized, because
nobody has paid Apple to vouch for it, so macOS stops it until you say
otherwise. On macOS 26:

1. Double-click **Tokenburn**. macOS says **"Tokenburn" Not Opened**. Press
   **Done**, not Move to Trash.
2. Open **System Settings → Privacy & Security** and scroll down to
   **Security**. Beside **"Tokenburn" was blocked to protect your Mac**, press
   **Open Anyway**.
3. macOS asks **Open "Tokenburn"?** Press **Open Anyway** again.
4. Enter an administrator's name and password.

If you cancel at step 4, the Open Anyway line disappears from Privacy &
Security; double-click Tokenburn again and it comes back. On macOS 14 and
earlier, right-click the app → Open → Open is Apple's documented route; it has
not been run here.

**You need Node 22.5+ on the machine.** The app carries its own database,
schema, dashboard and helper, but not a Node runtime (that would add ~110 MB
to a 43 MB app). Without it the app opens a screen telling you so, rather than
a blank window. Get Node from [nodejs.org/en/download](https://nodejs.org/en/download):
the page leads with a Terminal script that installs it through nvm, and has a
**macOS Installer (.pkg)** further down. Either works, and so does
`brew install node`. Then press **Try again** on that screen.

### Or build it yourself

For an Intel Mac (untested), or to build from source. It needs Rust and the
Tauri CLI (`cargo install tauri-cli --locked`), and takes a few minutes the
first time ([INSTALL.md](INSTALL.md) has the toolchain steps):

```bash
cd /path/to/tokenburn/local && npm install
cd ../desktop && cargo tauri build --bundles dmg
open src-tauri/target/release/bundle/dmg
```

Open the DMG, drag **Tokenburn** to Applications, eject it. A copy you built
yourself opens without the four steps above.

---

## 3. First launch

The Tokenburn mark appears in your menu bar and the app's window opens on a
**Set up Tokenburn** panel with three steps and live checkmarks. Later, to
bring the window back, right-click the menu bar item and choose **Open
dashboard**; a left click opens the popover. It tracks itself, so you do not have to remember where you are.

Nothing else in this document is a surprise: the panel walks you through it.

---

## 4. Tell it what you pay for

**Settings → Add a tool.** 28 presets are already there: they seeded
themselves when the store was created, seconds earlier (67 migrations total).
There is no template to load and no import step. If your tool is not in the
catalog, click **+ Custom tool** in the same tab.

Pick a tool, pick your plan, confirm the price, set the date it last charged
you (or tick **don't know**), say where it is billed. **Add.** The button waits
until both are answered, and says what is still needed.

Add only what you actually pay for. A preset you do not pay for is a dial that
can never carry data.

The dial appears reading **"stale · never"**. That is correct: nothing has fed
it yet, and Tokenburn will not invent a starting number.

---

## 5. Install the helper

Step 2 of the setup panel shows the exact command with a **copy** button.
It is:

```bash
cd /path/to/tokenburn/helper && ./schedule/install.sh 300
```

The panel fills in the real path for you, whether you are running from a clone
or from the app bundle. Paste it in Terminal.

It runs every 5 minutes and at login, and it fills **ChatGPT**'s weekly quota
(plus live `codex credits` and Reset Credits), **Claude Code**'s and **Claude
Enterprise**'s 5-hour / weekly / per-model windows (and extra allowance when
enabled), **Antigravity** (when `agy` is installed), and any configured
read-only API pollers. No message is sent, no browser opens, and it costs
nothing.

The setup panel ticks step 2 within 15 seconds. You do not need to reload.

macOS then posts **App Background Activity**, naming whoever signed your Node
rather than Tokenburn: with Node from the nodejs.org installer it reads
"Software from Node.js Foundation can run in the background". That is this
helper, because it runs on Node. It is listed under System Settings → General →
Login Items & Extensions.

If you later remove the Node it was scheduled with, the setup panel un-ticks
step 2, says which Node went missing, and shows the command again. Running it
again schedules the helper with the Node you have now.

To stop it later: `./schedule/uninstall.sh` in the same folder.

---

## 6. Restoring a backup

```bash
node local/src/backup.mjs restore ~/tokenburn-backup.tar.gz --force
```

Quit Tokenburn first. `--force` **renames** any existing store aside rather
than deleting it, so even the restore is undoable.

---

## What about an account or a server?

**There isn't any, and that is the point.** No account, no project, no key, no
password, no login. Your data is a Postgres database in your own home directory,
reachable only on loopback, and from a browser only by Tokenburn's own dashboard
and extension. There is no hosted option.

---

## Optional: the Chrome extension

Worth it if you track **Gemini**, **Google Flow**, **HeyGen**, or **Agent Opus**,
or if you want to capture any other signed-in usage page with zero code via
**Capture this page** and **Track** (`Settings → Edit → Also reported`).

1. `chrome://extensions`
2. **Developer mode** on, top right
3. **Load unpacked** → select the extension folder. From a clone that is
   `extension/`. With the installed app it is
   `~/Library/Application Support/Tokenburn/extension`: press ⌘⇧G in the file
   dialog and paste that path. The app has it with a copy
   button
4. Chrome shows the extension. Click **Details → Extension options**
5. On that page, press **Connect to Tokenburn on this Mac**

Turn those tools on in Settings *before* doing this, or readings arrive with
nowhere to land and are dropped with a log line.

It stays load-unpacked. It is not in the Chrome Web Store, so it never
auto-updates.

---

## If something is wrong

**The dashboard will not load.** The app is not running. Only the app (or
`node local/src/server.mjs`) serves that port.

**A dial says "stale · never".** Nothing has fed it. Type a reading in Settings,
or install the helper if it is a ChatGPT or Claude Code dial.

**A tool you added by hand never updates.** You can update it manually in
Settings → Credits, or open its signed-in usage page in Chrome and press
**Capture this page** → **Save**, then click **Track** under
`Settings → Edit → Also reported`. That binds a captured number by bucket id
with no code change.

**The app opens an old version.** You have two copies. Keep exactly one: the
one in `/Applications`.

Now that it runs: **[USING-IT.md](USING-IT.md)** explains what you are looking
at: every glyph, colour and click, the menu bar, and the Settings drawer.

Longer answers: [FAQ.md](FAQ.md) · [KNOWN-LIMITS.md](KNOWN-LIMITS.md) ·
[UNINSTALL.md](UNINSTALL.md)
