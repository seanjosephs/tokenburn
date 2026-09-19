#!/usr/bin/env bash
# Install the Tokenburn helper as a macOS LaunchAgent (runs on a schedule + at login).
# Reads config from helper/local-config.json. Requires node on PATH.
set -e

# Resolve a STABLE node path. `command -v node` under a version manager (fnm,
# nvm) points at a per-shell EPHEMERAL dir (e.g. ~/.local/state/fnm_multishells/
# <pid>_<ts>/bin/node) that is garbage-collected when that shell is reaped —
# baking it into a LaunchAgent silently kills the helper later. Prefer a
# stable location when the active node is ephemeral.
NODE="$(command -v node || true)"
case "$NODE" in
  *fnm_multishells*|*/.nvm/versions/*|"")
    for cand in \
      "$(fnm which default 2>/dev/null || true)" \
      /opt/homebrew/bin/node \
      /usr/local/bin/node \
      "$HOME/.nvm/current/bin/node"; do
      if [ -n "$cand" ] && [ -x "$cand" ]; then NODE="$cand"; break; fi
    done
    ;;
esac
case "$NODE" in
  *fnm_multishells*|*/.nvm/versions/*)
    echo "warning: only an ephemeral ($NODE) node was found; the LaunchAgent may" >&2
    echo "         stop working when that shell is reaped. Install a stable node" >&2
    echo "         (e.g. 'brew install node') and re-run this script." >&2
    ;;
esac
HELPER="$(cd "$(dirname "$0")/.." && pwd)/src/index.mjs"
LABEL="com.tokentool.helper"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/token-tool-helper.log"
INTERVAL="${1:-300}"   # seconds; default 5 min

[ -x "$NODE" ] || { echo "node not found on PATH"; exit 1; }
mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>$HELPER</string></array>
  <key>StartInterval</key><integer>$INTERVAL</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict></plist>
EOF

launchctl unload "$PLIST" 2>/dev/null || true
launchctl load "$PLIST"
echo "loaded $LABEL — runs every ${INTERVAL}s and at login."
echo "logs: $LOG"
echo "stop: helper/schedule/uninstall.sh"
