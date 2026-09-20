#!/bin/sh
# Stage the runtime the app ships with (TT-066).
#
# The app must run on a machine with no checkout, so the local store, its
# migrations, the dashboard it serves and the helper all have to live inside
# the bundle. They are staged here rather than mapped straight out of the repo
# because tauri's `bundle.resources` map takes file globs, not directories —
# and glob-mapping node_modules would flatten PGlite's tree and break it.
#
# The layout below is deliberate: server.mjs and db.mjs resolve their siblings
# with join(HERE, '..', '..'), so preserving the repo's shape means neither
# file needs to know it is running from a bundle.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
OUT="$HERE/resources"

rm -rf "$OUT"
mkdir -p "$OUT/local" "$OUT/dashboard" "$OUT/supabase" "$OUT/helper"

# Local store: source, manifest, and PGlite itself.
cp -R "$REPO/local/src"          "$OUT/local/src"
cp    "$REPO/local/package.json" "$OUT/local/package.json"
[ -d "$REPO/local/node_modules" ] || { echo "stage-resources: local/node_modules is missing. Run: cd local && npm install" >&2; exit 1; }
cp -R "$REPO/local/node_modules" "$OUT/local/node_modules"

# Dashboard, minus the things a shipped app has no use for. local-config.js is
# excluded on purpose: it is gitignored, may hold a personal backend, and the
# server generates its own copy at request time anyway.
cp -R "$REPO/dashboard/." "$OUT/dashboard/"
rm -rf "$OUT/dashboard/test" "$OUT/dashboard/local-config.js" \
       "$OUT/dashboard/local-config.example.js"
rm -f  "$OUT/dashboard"/mockup*.html

# Schema: applied on first start against a fresh data dir.
cp -R "$REPO/supabase/migrations" "$OUT/supabase/migrations"
cp    "$REPO/supabase/seed.sql"   "$OUT/supabase/seed.sql"

# Helper: no dependencies, so source and manifest are most of it — plus the
# scheduling scripts. The dashboard's setup guide hands the user
# `cd <helperDir> && ./schedule/install.sh 300`, and helperDir resolves inside
# the bundle, so without schedule/ that command fails with "no such file or
# directory" for every person who installs from the DMG.
cp -R "$REPO/helper/src"          "$OUT/helper/src"
cp -R "$REPO/helper/schedule"     "$OUT/helper/schedule"
cp    "$REPO/helper/package.json" "$OUT/helper/package.json"
# The optional Claude status line reader the README points at, and the config
# example the store publishes beside the data directory on first start.
cp -R "$REPO/helper/statusline"   "$OUT/helper/statusline"
cp    "$REPO/helper/local-config.example.json" "$OUT/helper/local-config.example.json"

# Browser extension: plain files, no build step. Chrome cannot load it from
# inside the app, so the store copies it out to Application Support on start
# (local/src/user-files.mjs). Tests and fixtures stay behind.
mkdir -p "$OUT/extension"
cp -R "$REPO/extension/src"           "$OUT/extension/src"
cp -R "$REPO/extension/icons"         "$OUT/extension/icons"
cp    "$REPO/extension/manifest.json" "$OUT/extension/manifest.json"

find "$OUT" -name '.DS_Store' -delete 2>/dev/null || true
echo "staged $(du -sh "$OUT" | cut -f1) into $OUT"
