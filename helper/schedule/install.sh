#!/usr/bin/env bash
# Install the Tokenburn helper as a macOS LaunchAgent (runs on a schedule + at login).
# Reads config from helper/local-config.json. Requires node on PATH.
set -e

# Resolve the node the LaunchAgent will run, preferring one that outlives the
# shell this is typed in. Under fnm, `command -v node` is a per-shell EPHEMERAL
# dir (~/.local/state/fnm_multishells/<pid>_<ts>/bin/node) that is deleted when
# that shell is reaped, so baking it in would kill the helper later. nvm's
# ~/.nvm/versions/node/<v>/bin/node is not ephemeral: it lasts until that
# version is uninstalled. A system node (Homebrew, or nodejs.org's installer at
# /usr/local/bin) is still preferred over either, the same order the app itself
# searches, and Tokenburn's setup guide says so if the node the job names ever
# goes away.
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
  *fnm_multishells*)
    echo "warning: the only node found is fnm's copy for this shell ($NODE)," >&2
    echo "         which is deleted when the shell closes. Install Node from nodejs.org" >&2
    echo "         (or 'brew install node') and run this again." >&2
    ;;
  */.nvm/versions/*)
    echo "note: scheduling with nvm's node ($NODE)."
    echo "      If you uninstall that version, run this again; Tokenburn's setup guide will ask."
    ;;
esac
HELPER="$(cd "$(dirname "$0")/.." && pwd)/src/index.mjs"
LABEL="com.tokentool.helper"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/token-tool-helper.log"
INTERVAL="${1:-300}"   # seconds; default 5 min

[ -x "$NODE" ] || { echo "node not found. Install Node 22.5 or newer from nodejs.org (or 'brew install node') and run this again."; exit 1; }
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
