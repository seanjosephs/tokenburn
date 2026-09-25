#!/bin/bash
# Runs INSIDE the guest: serves the share folder on the guest's own loopback so
# Safari can download the DMG the way it downloads anything else.
SHARE="/Volumes/My Shared Files/share"
[ "$(id -un)" = admin ] && [ -d "$SHARE" ] || { echo "not the VM, refusing"; exit 1; }
cd "$SHARE" && nohup /usr/bin/python3 -m http.server 8765 --bind 127.0.0.1 > /tmp/http.log 2>&1 &
sleep 2
curl -sI "http://127.0.0.1:8765/$(cd "$SHARE" && ls Tokenburn_*_aarch64.dmg | tail -1)" | head -4 > "$SHARE/serve.txt"
