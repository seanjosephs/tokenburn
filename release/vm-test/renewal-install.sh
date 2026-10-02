#!/bin/bash
# Runs INSIDE the guest, from the shared folder, on a clone that has never
# decided Tokenburn's notifications. Installs the DMG in the share folder,
# lets the app create its store, puts the demo stack in (its Claude Max 5x
# 7-day review is due on arrival), and launches the app again, which is when
# the first renewal banner is owed. Report: renewal-install.txt.
#
# Needs demo-stack.sql (db/examples/) and one Tokenburn_*_aarch64.dmg beside it.
set -u
SHARE="/Volumes/My Shared Files/share"
[ "$(id -un)" = admin ] && [ -d "$SHARE" ] || { echo "not the VM, refusing"; exit 1; }
exec > "$SHARE/renewal-install.txt" 2>&1
echo "MACHINE: macOS $(sw_vers -productVersion) ($(sw_vers -buildVersion)) $(uname -m)"
DMG=$(ls "$SHARE"/Tokenburn_*_aarch64.dmg | head -1)
echo "dmg: $(basename "$DMG") sha256 $(shasum -a 256 "$DMG" | cut -c1-16)"
hdiutil attach -nobrowse -quiet "$DMG" && cp -R /Volumes/Tokenburn/Tokenburn.app /Applications/ && hdiutil detach /Volumes/Tokenburn -quiet && echo "installed"
codesign -v --strict /Applications/Tokenburn.app 2>&1 && echo "signature valid"
echo "version $(defaults read /Applications/Tokenburn.app/Contents/Info CFBundleShortVersionString)"
NODE=$(command -v node || echo /opt/homebrew/opt/node@24/bin/node)
wait_store() { for i in $(seq 1 60); do curl -s -m 2 http://127.0.0.1:6601/healthz >/dev/null && return 0; sleep 2; done; return 1; }
echo "== first launch: an empty store, nothing due =="
open -a /Applications/Tokenburn.app
wait_store && echo "store up"
osascript -e 'tell application id "com.seanjosephs.tokenburn" to quit'
for i in $(seq 1 30); do nc -z -G 1 127.0.0.1 6601 2>/dev/null || break; sleep 1; done
sleep 3
echo "== demo stack =="
"$NODE" /Applications/Tokenburn.app/Contents/Resources/resources/local/src/run-sql.mjs "$SHARE/demo-stack.sql" 2>&1 | sed 's/^/  /'
echo "== second launch: a review due, notifications never decided =="
open -a /Applications/Tokenburn.app
wait_store && echo "store up at $(date -u '+%H:%M:%S') UTC"
echo DONE
