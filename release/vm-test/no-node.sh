#!/bin/bash
# Runs INSIDE the guest. Takes every Node away and relaunches, so the app's
# "Tokenburn needs Node to run" screen can be seen on a machine that genuinely
# has none. Reversible: restore-node.sh puts them back.
set -u
SHARE="/Volumes/My Shared Files/share"
exec > "$SHARE/no-node.txt" 2>&1

echo "== quit the app so the store is not already up =="
osascript -e 'quit app "Tokenburn"' 2>/dev/null
for i in $(seq 1 20); do nc -z -G 1 127.0.0.1 6601 2>/dev/null || break; sleep 1; done
echo "  6601: $(nc -z -G 2 127.0.0.1 6601 2>/dev/null && echo STILL UP || echo free)"
echo
echo "== hide every node =="
# A manifest, so restoring never has to reconstruct a path from a mangled
# filename (node@24 does not survive a tr _ /).
mkdir -p ~/node-hidden
MAN=~/node-hidden/manifest.tsv
: > "$MAN"
n=0
hide() {                       # hide <original-path>
  [ -e "$1" ] || return 0
  n=$((n+1)); dst=~/node-hidden/item-$n
  mv "$1" "$dst" && printf '%s\t%s\n' "$dst" "$1" >> "$MAN" && echo "  moved $1"
}
for p in /opt/homebrew/bin/node /usr/local/bin/node /usr/bin/node /opt/local/bin/node; do hide "$p"; done
for d in /opt/homebrew/opt/node@*/bin /opt/homebrew/Cellar/node*/*/bin; do hide "$d/node"; done
for r in ~/.local/state/fnm_multishells ~/.fnm/node-versions ~/.nvm/versions/node \
         ~/.asdf/installs/nodejs ~/.volta/tools/image/node; do hide "$r"; done
echo "  which node: $(command -v node || echo NONE)"
echo "  login shell sees: $(zsh -lc 'command -v node' 2>/dev/null || echo NONE)"
echo
echo "== relaunch with no node =="
open -a /Applications/Tokenburn.app
sleep 40
echo "  6601: $(nc -z -G 3 127.0.0.1 6601 2>/dev/null && echo up || echo down)"
echo "  app alive: $(pgrep -f token-tool-desktop >/dev/null && echo yes || echo no)"
echo "  -> screenshot the guest now; the window should read 'Tokenburn needs Node to run'"
echo "DONE"
