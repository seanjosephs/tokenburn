#!/bin/bash
# Runs INSIDE the guest, from the shared folder. Writes its report beside itself
# so the host can read it without touching the guest's screen.
#
#   bash "/Volumes/My Shared Files/share/clean-install.sh"
set -u
SHARE="/Volumes/My Shared Files/share"
exec > "$SHARE/report.txt" 2>&1

echo "MACHINE: $(whoami)@$(hostname -s)  macOS $(sw_vers -productVersion)  $(uname -m)"
echo
echo "== node on this machine =="
# Every place desktop/src-tauri/src/lib.rs::node_binary looks, in its order.
for p in /opt/homebrew/bin/node /usr/local/bin/node /usr/bin/node /opt/local/bin/node; do
  [ -x "$p" ] && echo "  $p -> $($p --version)"
done
for r in "$HOME/.local/state/fnm_multishells" "$HOME/.fnm/node-versions" \
         "$HOME/.nvm/versions/node" "$HOME/.asdf/installs/nodejs" "$HOME/.volta/tools/image/node"; do
  [ -d "$r" ] && echo "  version-manager dir: $r"
done
command -v node >/dev/null && echo "  on PATH: $(command -v node)" || echo "  NO NODE ANYWHERE"
echo
echo "== install from the dmg =="
hdiutil attach -nobrowse -quiet "$SHARE/Tokenburn.dmg" && echo "  mounted"
cp -R /Volumes/Tokenburn/Tokenburn.app /Applications/ && echo "  copied to /Applications"
hdiutil detach /Volumes/Tokenburn -quiet && echo "  ejected"
codesign -v --strict /Applications/Tokenburn.app 2>&1 && echo "  signature valid"
echo "  migrations bundled: $(ls /Applications/Tokenburn.app/Contents/Resources/resources/supabase/migrations | wc -l | tr -d ' ')"
echo
echo "== first launch, no data =="
open -a /Applications/Tokenburn.app
sleep 50
echo "  6601: $(nc -z -G 3 127.0.0.1 6601 2>/dev/null && echo up || echo down)"
echo "  healthz: $(curl -s -m 8 http://127.0.0.1:6601/healthz 2>/dev/null || echo 'no answer')"
echo "  store log:"; tail -6 ~/Library/Logs/Tokenburn-store.log 2>/dev/null | sed 's/^/    /'
echo "  app alive: $(pgrep -f token-tool-desktop >/dev/null && echo yes || echo no)"
echo
echo "DONE"
