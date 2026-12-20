# Removing Tokenburn

Tokenburn is not load-bearing for anything else on your machine. Nothing here
needs a reboot, an admin password, or an uninstaller.

Every path below was confirmed on a machine that had actually run all four
pieces. Paths marked *(only if you …)* do not exist otherwise.

**Take a backup first if you might want the history back.** Once the data
directory is gone, the readings are gone, and they are the only record of what
your AI subscriptions actually cost you over time.

```bash
node local/src/backup.mjs dump ~/tokenburn-final.tar.gz
```

With the installed app and no clone, run it from inside the app instead: `cd /Applications/Tokenburn.app/Contents/Resources/resources` first. The same goes for `restore`. Do this before you remove the app.

---

## 1. Stop the scheduled helper

From a clone:

```bash
cd helper && ./schedule/uninstall.sh
```

With the installed app, the same script is inside it, so run this before you
remove the app:

```bash
cd /Applications/Tokenburn.app/Contents/Resources/resources/helper && ./schedule/uninstall.sh
```

```
unloaded + removed com.tokentool.helper
```

That unloads the agent and deletes
`~/Library/LaunchAgents/com.tokentool.helper.plist`. Confirm:

```bash
launchctl list | grep com.tokentool.helper   # no output = gone
```

Its log is left behind on purpose, so a removal never destroys a record you
might still want:

```bash
rm -f ~/Library/Logs/token-tool-helper.log
rm -f ~/Library/Logs/Tokenburn-store.log    # the app's own store log, one run at a time
```

## 2. Quit and remove the app

Quit Tokenburn from the menu-bar drop-down (click the strip, then press `quit`), then:

```bash
rm -rf /Applications/Tokenburn.app
```

The app leaves the usual per-app macOS state behind. None of it is yours and all
of it is safe to delete:

```bash
rm -rf ~/Library/WebKit/com.seanjosephs.tokenburn ~/Library/WebKit/com.seanjosephs.tokentool
rm -rf ~/Library/Caches/com.seanjosephs.tokenburn ~/Library/Caches/com.seanjosephs.tokentool
rm -f  ~/Library/Preferences/com.seanjosephs.tokenburn.plist ~/Library/Preferences/com.seanjosephs.tokentool.plist
rm -rf "$HOME/Library/Saved Application State/com.seanjosephs.tokenburn.savedState" \
       "$HOME/Library/Saved Application State/com.seanjosephs.tokentool.savedState"
```

The app ID was `com.seanjosephs.tokentool` before it became
`com.seanjosephs.tokenburn`, so an upgraded Mac can have both.

(The last two may not exist. `rm -f` and `rm -rf` are quiet about that.)

## 3. Remove the extension

`chrome://extensions` → Tokenburn → **Remove**. Chrome deletes its
`chrome.storage.local` with it, which is where the extension kept your store's
address and its session. Nothing survives the removal.

## 4. Delete the data

This is the irreversible one. It is your usage history, your subscriptions, and
your cost record.

```bash
rm -rf ~/Library/Application\ Support/Tokenburn
```

That directory holds `pgdata` plus any `pgdata.bak-*` copies made before a
schema change, the helper's state files, the copy of the extension Chrome
loads, and `local-config.json` if you made one, which is where any API keys
you gave the helper live. Check what is in it before you delete it:

```bash
du -sh ~/Library/Application\ Support/Tokenburn/*
```

If you set `TOKENBURN_DATA_DIR`, delete that path instead.

## 5. Unwire the statusLine *(only if you wired it)*

Remove the `statusLine` block from `~/.claude/settings.json`. If you added it
for Tokenburn and nothing else uses it, the whole key goes:

```json
{
  "statusLine": { ... }      ← delete this
}
```

Then delete the file it wrote:

```bash
rm -f ~/.claude/rate_limits.json
```

## 6. Remove the Keychain entry *(only if an older version left one)*

```bash
security delete-generic-password -s "tokenburn-supabase"
```

Current versions never create this: there is no account and no password
anywhere in Tokenburn. It is here for anyone upgrading from a version that
could point at a hosted project.

## 7. Delete the clone

```bash
rm -rf /path/to/your/tokenburn
```

This also removes `helper/local-state.json` and `helper/local-config.json` if
you made one: the only files in the clone that ever held anything personal.

---

## What is left afterward

Nothing. Tokenburn has no servers and no accounts, so there is no profile to
close, no data held anywhere else, and nobody to ask. Removing the files above
removes the product.

## Removing one dial instead of everything

You probably want this more often than you want the section above.

- **Stop tracking a subscription**: Settings → Active → click row → **Plan** → **Cancel**.
  This ends the charge and stops the renewal queue raising reviews. It does
  **not** delete anything: the readings and the cost history stay, because
  deleting them would quietly rewrite what that tool cost you. **Reactivate**
  in **Archive** reopens it from today.
- **Hide a tool from the menu-bar strip**: popover gear → uncheck `show` beside that tool. Hiding changes only what is drawn.
- **Delete a reading you typed wrong**: readings and credit grants are the two
  things that *are* hard-deletable, from Settings.

Removal is soft for anything carrying cost, and hard for anything that is just a
measurement. That is deliberate: a cost record you can silently erase is not a
cost record.
