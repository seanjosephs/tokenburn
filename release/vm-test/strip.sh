#!/bin/bash
# Runs INSIDE the guest only: makes the image look like a stranger's Mac.
# Gatekeeper back on; Homebrew and every Node the app could find removed.
set -u
SHARE="/Volumes/My Shared Files/share"
[ "$(id -un)" = admin ] && [ "$(hostname -s)" = Manageds-Virtual-Machine ] && [ -d "$SHARE" ] || { echo "not the VM, refusing"; exit 1; }
exec > "$SHARE/strip.txt" 2>&1
echo "== gatekeeper =="
sudo -n spctl --global-enable 2>&1 | sed 's/^/  /'
echo "  spctl --status: $(spctl --status 2>&1)"
echo "== homebrew and node =="
sudo -n rm -rf /opt/homebrew /etc/paths.d/homebrew
for f in ~/.zprofile ~/.profile; do
  # ~/.profile is a symlink to ~/.zprofile on the Cirrus images; edit files only.
  [ -f "$f" ] && [ ! -L "$f" ] && sed -i '' -e '/brew shellenv/d' -e '/node@/d' "$f" && echo "  cleaned $f: $(wc -l < "$f" | tr -d ' ') lines left"
done
for p in /opt/homebrew /opt/homebrew/bin/node /usr/local/bin/node /usr/bin/node /opt/local/bin/node /usr/local/bin/brew; do
  [ -e "$p" ] && echo "  STILL THERE: $p"
done
for r in "$HOME/.local/state/fnm_multishells" "$HOME/.fnm" "$HOME/.nvm" "$HOME/.asdf" "$HOME/.volta"; do [ -e "$r" ] && echo "  STILL THERE: $r"; done
echo "  login shell: node=[$(zsh -lc 'command -v node' 2>/dev/null)] brew=[$(zsh -lc 'command -v brew' 2>/dev/null)] npm=[$(zsh -lc 'command -v npm' 2>/dev/null)]"
echo DONE
