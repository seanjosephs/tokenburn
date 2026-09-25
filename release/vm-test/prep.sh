#!/bin/bash
# Runs INSIDE the guest only. Records what the base image ships with; changes nothing.
set -u
SHARE="/Volumes/My Shared Files/share"
[ "$(id -un)" = admin ] && [ -d "$SHARE" ] || { echo "not the VM, refusing"; exit 1; }
exec > "$SHARE/prep.txt" 2>&1
echo "MACHINE: $(whoami)@$(hostname -s)  macOS $(sw_vers -productVersion) ($(sw_vers -buildVersion))  $(uname -m)"
echo "== gatekeeper and quarantine, as the image ships =="
echo "  spctl --status: $(spctl --status 2>&1)"
echo "  LSQuarantine default: $(defaults read com.apple.LaunchServices LSQuarantine 2>&1)"
echo "  SIP: $(csrutil status 2>&1)"
echo "  passwordless sudo: $(sudo -n true 2>/dev/null && echo yes || echo no)"
echo "== node and homebrew, as the image ships =="
for p in /opt/homebrew/bin/node /usr/local/bin/node /usr/bin/node /opt/local/bin/node /opt/homebrew/bin/brew /usr/local/bin/brew /opt/homebrew/bin/npm /usr/local/bin/npm; do
  [ -e "$p" ] && echo "  $p -> $(readlink "$p" 2>/dev/null)"
done
for r in "$HOME/.local/state/fnm_multishells" "$HOME/.fnm" "$HOME/.nvm" "$HOME/.asdf" "$HOME/.volta"; do [ -e "$r" ] && echo "  version-manager dir: $r"; done
echo "  login shell says node is: $(zsh -lc 'command -v node' 2>&1)"
echo "  rc lines naming brew/node/managers:"; grep -n -E "brew|node|nvm|fnm|volta|asdf" ~/.zprofile ~/.zshrc ~/.zshenv ~/.bash_profile ~/.bashrc ~/.profile /etc/zprofile /etc/paths /etc/paths.d/* 2>/dev/null | sed 's/^/    /'
echo "  xcode-select -p: $(xcode-select -p 2>&1)"
echo "  /usr/bin/python3: $(/usr/bin/python3 --version 2>&1)"
echo "  rustc/cargo: $(command -v rustc cargo 2>&1 | tr '\n' ' ')"
echo "  display: $(system_profiler SPDisplaysDataType 2>/dev/null | grep -i resolution | head -1)"
echo "  Applications: $(ls /Applications | tr '\n' ',')"
echo DONE
