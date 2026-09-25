#!/usr/bin/env bash
# Build the release disk image from a cut payload, so the app people download is
# built from exactly the source the release publishes.
#
#   release/build-dmg.sh PAYLOAD_DIR [OUT_DIR]
#
# PAYLOAD_DIR is the directory make-public-bundle.sh wrote (not its tarball).
# OUT_DIR defaults to the directory holding the payload.
#
# It refuses a payload that no longer matches its own MANIFEST.sha256, in either
# direction: a changed file, or a file the manifest does not list (the bundle
# copies dashboard/ wholesale, so a stray file there would ship). Then it builds
# in a scratch copy, never inside the payload, installing the store's locked
# dependencies with npm ci, checks the app's signature, and writes the .dmg and
# its .sha256 side by side. It publishes nothing.
#
# Set CARGO_TARGET_DIR to reuse compiled Rust between builds; otherwise the
# first build compiles everything and takes several minutes.
set -euo pipefail

usage() { echo "usage: release/build-dmg.sh PAYLOAD_DIR [OUT_DIR]" >&2; exit 1; }
[ $# -ge 1 ] || usage
[ -d "$1" ] || { echo "error: $1 is not a directory" >&2; exit 1; }
PAYLOAD=$(cd "$1" && pwd)
OUT_DIR="${2:-$(dirname "$PAYLOAD")}"

# --- 1. the payload is the cut, untouched ------------------------------------
[ -f "$PAYLOAD/SOURCE-REVISION" ] && [ -f "$PAYLOAD/MANIFEST.sha256" ] || {
  echo "error: $PAYLOAD has no SOURCE-REVISION or MANIFEST.sha256." >&2
  echo "       Pass the directory make-public-bundle.sh wrote." >&2
  exit 1
}
REV=$(sed -n 's/^source revision: //p' "$PAYLOAD/SOURCE-REVISION")
[ -n "$REV" ] || { echo "error: SOURCE-REVISION names no revision" >&2; exit 1; }

listed=$(sed 's/^[0-9a-f]\{64\}  //' "$PAYLOAD/MANIFEST.sha256" | LC_ALL=C sort)
present=$(cd "$PAYLOAD" && find . -type f ! -name MANIFEST.sha256 | LC_ALL=C sort)
if [ "$listed" != "$present" ]; then
  echo "error: the files in $PAYLOAD differ from its manifest (< listed, > on disk):" >&2
  diff <(printf '%s\n' "$listed") <(printf '%s\n' "$present") | grep '^[<>]' | head -10 >&2 || true
  exit 1
fi
if ! (cd "$PAYLOAD" && shasum -a 256 -c --quiet MANIFEST.sha256 >/dev/null 2>&1); then
  echo "error: a file in $PAYLOAD no longer matches MANIFEST.sha256:" >&2
  (cd "$PAYLOAD" && shasum -a 256 -c --quiet MANIFEST.sha256 2>&1 | head -10) >&2 || true
  exit 1
fi
echo "payload verified: source revision ${REV:0:7}, $(printf '%s\n' "$listed" | wc -l | tr -d ' ') files"

# --- 2. build in a scratch copy ----------------------------------------------
WORK=$(mktemp -d "${TMPDIR:-/tmp}/tokenburn-dmg.XXXXXX")
MNT="$WORK/mnt"
# Under set -e a failing command inside the trap becomes the exit status, and on
# a clean run the image is already detached.
trap 'hdiutil detach "$MNT" -quiet 2>/dev/null || true; rm -rf "$WORK"' EXIT
cp -R "$PAYLOAD/." "$WORK/src"
TARGET="${CARGO_TARGET_DIR:-$WORK/src/desktop/src-tauri/target}"
rm -rf "$TARGET/release/bundle/dmg"      # a reused target keeps older images
(cd "$WORK/src/local" && npm ci --no-audit --no-fund)
(cd "$WORK/src/desktop" && cargo tauri build --bundles dmg)

DMGS=("$TARGET"/release/bundle/dmg/*.dmg)
[ ${#DMGS[@]} -eq 1 ] && [ -f "${DMGS[0]}" ] || { echo "error: expected one .dmg, found: ${DMGS[*]}" >&2; exit 1; }
DMG=${DMGS[0]}

# --- 3. check what ships, and hand it over -------------------------------------
# Tauri deletes the .app once the image is made, so the app checked is the one
# inside the image: the one people get.
mkdir -p "$MNT"
hdiutil attach -nobrowse -readonly -mountpoint "$MNT" "$DMG" >/dev/null
APP="$MNT/Tokenburn.app"
codesign --verify --deep --strict "$APP"
echo "signature valid: $(defaults read "$APP/Contents/Info" CFBundleIdentifier)" \
     "$(defaults read "$APP/Contents/Info" CFBundleShortVersionString)," \
     "$(ls "$APP/Contents/Resources/resources/db/migrations" | wc -l | tr -d ' ') migrations bundled"
hdiutil detach "$MNT" -quiet
mkdir -p "$OUT_DIR"
NAME=$(basename "$DMG")
cp "$DMG" "$OUT_DIR/$NAME"
(cd "$OUT_DIR" && shasum -a 256 "$NAME" > "$NAME.sha256")
echo "built $OUT_DIR/$NAME from source revision ${REV:0:7}"
cat "$OUT_DIR/$NAME.sha256"
