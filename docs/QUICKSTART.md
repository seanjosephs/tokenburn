# Tokenburn — start to finish

Ten minutes. Everything below was run on a real Mac, not asserted.

If you have never installed Tokenburn, skip to **2**.

**What you need:** a Mac, Node 22.5 or newer, and port 6601 free. Building the
app also needs Rust and the Tauri CLI. The whole list, including what each dial
needs to fill itself, is in [REQUIREMENTS.md](REQUIREMENTS.md).

---

## 1. Remove what you have

**Back up first.** This is the only step that can lose anything:

```bash
cd /path/to/tokenburn && node local/src/backup.mjs dump ~/tokenburn-backup.tar.gz
```

With the installed app and no clone, run it from inside the app instead: `cd /Applications/Tokenburn.app/Contents/Resources/resources` first. The same goes for `restore`.

Quit Tokenburn from the menu bar first — the store takes one connection, and
the dump refuses to run while it is up rather than racing it.

Then:

```bash
cd /Applications/Tokenburn.app/Contents/Resources/resources/helper && ./schedule/uninstall.sh
rm -rf /Applications/Tokenburn.app
```

That unloads the scheduled helper and removes the app. **Your data is not
touched** — it lives in `~/Library/Application Support/Tokenburn`.

Only if you want a genuinely blank first run, also clear the app's own state:

```bash
rm -rf ~/Library/Application\ Support/Tokenburn
rm -rf ~/Library/WebKit/com.seanjosephs.tokentool
rm -rf ~/Library/Caches/com.seanjosephs.tokentool
rm -f  ~/Library/Preferences/com.seanjosephs.tokentool.plist
```

The first line deletes your usage history. The dump above is how you get it
back — see step 6.

---

## 2. Install the app

There is no download yet, so you build the disk image from the source. It needs
Rust and the Tauri CLI (`cargo install tauri-cli --locked`), and takes a few
minutes the first time ([INSTALL.md](INSTALL.md) has the toolchain steps):

```bash
cd /path/to/tokenburn/local && npm install
cd ../desktop && cargo tauri build --bundles dmg
open src-tauri/target/release/bundle/dmg
```

Open the DMG, drag **Tokenburn** to Applications, eject it. A copy you built
yourself opens without the warning below; that is for a DMG someone sent you.

First launch, macOS will refuse to open it: it is ad-hoc signed, not notarized,
because nobody has paid Apple to vouch for it. Open it once and dismiss the
warning, then go to **System Settings → Privacy & Security**, scroll to the
line about Tokenburn, and press **Open Anyway**. Once only. (Before macOS 15,
right-click the app → Open → Open does the same thing.)

**You need Node 22.5+ on the machine.** The app carries its own database,
schema, dashboard and helper, but not a Node runtime — that would add ~110 MB
to a 43 MB app. Without it the app opens a screen telling you so, rather than
a blank window. Check with `node --version`; install with `brew install node`
or from [nodejs.org](https://nodejs.org).

---

## 3. First launch

A flame appears in your menu bar. Click it, then **Open dashboard**.

The dashboard opens on a **Set up Tokenburn** panel with three steps and live
checkmarks. It tracks itself — you do not have to remember where you are.

Nothing else in this document is a surprise: the panel walks you through it.

---

## 4. Tell it what you pay for

**Settings → Add a tool.** 26 presets are already there — they seeded
themselves when the store was created, seconds earlier. There is no template to
load and no import step.

Pick a tool, pick your plan, confirm the price, set the date it last charged
you, say where it is billed. **Add.**

Add only what you actually pay for. A preset you do not pay for is a dial that
can never carry data.

The dial appears reading **"stale · never"**. That is correct — nothing has fed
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
and **Claude Code**'s 5-hour / weekly / per-model windows by reading local files
on this machine. No browser, nothing sent anywhere, no cost.

The setup panel ticks step 2 within 15 seconds. You do not need to reload.

To stop it later: `./schedule/uninstall.sh` in the same folder.

---

## 6. Restoring a backup

```bash
node local/src/backup.mjs restore ~/tokenburn-backup.tar.gz --force
```

Quit Tokenburn first. `--force` **renames** any existing store aside rather
than deleting it, so even the restore is undoable.

---

## What about Supabase?

**There isn't any, and that is the point.** No account, no project, no key, no
password, no login. Your data is a Postgres database in your own home directory,
reachable only on loopback, and from a browser only by Tokenburn's own dashboard
and extension.

A hosted Supabase is a legacy escape hatch that still works if you go out of
your way to configure it. You do not need it and should not start there.

---

## Optional: the Chrome extension

Worth it if you track **Gemini**, **Google Flow**, **HeyGen** or **Agent Opus** —
those four are the dials it feeds, each when you visit that tool's own page.
Everything else is the helper or typed in by hand.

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

It stays load-unpacked — it is not in the Chrome Web Store, so it never
auto-updates.

---

## If something is wrong

**The dashboard will not load.** The app is not running. Only the app (or
`node local/src/server.mjs`) serves that port.

**A dial says "stale · never".** Nothing has fed it. Type a reading in Settings,
or install the helper if it is a ChatGPT or Claude Code dial.

**A tool you added by hand never updates.** Expected, permanently. The helper
and the extension find a dial by its catalog slug, and a tool you invented has
none. Its balance is whatever you type.

**The app opens an old version.** You have two copies. Keep exactly one — the
one in `/Applications`.

Now that it runs: **[USING-IT.md](USING-IT.md)** explains what you are looking
at — every glyph, colour and click, the menu bar, and the Settings drawer.

Longer answers: [FAQ.md](FAQ.md) · [KNOWN-LIMITS.md](KNOWN-LIMITS.md) ·
[UNINSTALL.md](UNINSTALL.md)
