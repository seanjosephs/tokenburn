#!/bin/bash
# Runs INSIDE the guest. What the store and usernoted say about the renewal
# banner right now: the due reviews with their notified_at, and usernoted's
# lines for Tokenburn over the last MINUTES (default 5): the permission
# request, the Allow or Don't Allow, each banner added and presented.
#
#   bash ".../renewal-state.sh" LABEL [MINUTES]   -> renewal-state-LABEL.txt
#
# Write each run under a new LABEL: the guest keeps serving a shared file's old
# contents after the host rewrites it.
set -u
SHARE="/Volumes/My Shared Files/share"
[ "$(id -un)" = admin ] && [ -d "$SHARE" ] || { echo "not the VM, refusing"; exit 1; }
exec > "$SHARE/renewal-state-$1.txt" 2>&1
echo "== $1 at $(date -u '+%H:%M:%S') UTC =="
echo "app: $(defaults read /Applications/Tokenburn.app/Contents/Info CFBundleShortVersionString 2>/dev/null), running: $(pgrep -x token-tool-desktop >/dev/null && echo yes || echo no)"
echo "due reviews:"
curl -s -m 8 "http://127.0.0.1:6601/rest/v1/renewal_queue?select=label,kind,status,due_at,notified_at&status=eq.pending&is_due=eq.true"; echo
echo "usernoted, last ${2:-5}m:"
log show --last "${2:-5}m" --style compact --info \
  --predicate '(process == "usernoted" AND eventMessage CONTAINS "com.seanjosephs.tokenburn") OR (process == "token-tool-desktop" AND subsystem == "com.apple.UserNotifications" AND NOT eventMessage CONTAINS "notification settings")' 2>&1 \
  | grep -E "Requesting authorization|Presenting|Authorization set|Adding notification request|Added notification request|Denying|Legacy client" | cut -c1-240
echo DONE
