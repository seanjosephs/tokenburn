#!/usr/bin/env bash
# Remove the Tokenburn helper LaunchAgent.
LABEL="com.tokentool.helper"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
launchctl unload "$PLIST" 2>/dev/null || true
rm -f "$PLIST"
echo "unloaded + removed $LABEL"
