#!/bin/bash
# Undo no-node.sh, using the manifest it wrote. No path is guessed.
set -u
SHARE="/Volumes/My Shared Files/share"
exec > "$SHARE/restore.txt" 2>&1
MAN=~/node-hidden/manifest.tsv
echo "== put node back =="
if [ ! -f "$MAN" ]; then echo "  no manifest at $MAN - nothing was hidden"; echo "DONE"; exit 0; fi
while IFS=$'\t' read -r moved original; do
  [ -n "${original:-}" ] || continue
  mkdir -p "$(dirname "$original")"
  if mv "$moved" "$original"; then echo "  restored $original"; else echo "  FAILED $original"; fi
done < "$MAN"
rm -f "$MAN"
echo "  which node: $(command -v node || echo NONE)  $(node --version 2>/dev/null)"
echo "DONE"
