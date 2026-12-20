#!/usr/bin/env bash
# Build the public Tokenburn release payload from one fixed revision.
#
#   release/make-public-bundle.sh [REVISION] [OUTPUT_DIR]
#
# Defaults to HEAD and ./dist. Deterministic: the same revision always produces
# the same payload and the same MANIFEST digest, so two people can check they
# are looking at the same thing.
#
# It does four things and then checks its own work:
#   1. exports the tracked files at REVISION (never the working tree)
#   2. drops every path listed in release/EXCLUDE.txt, with a reason
#   3. rewrites the private repo's name to the public one
#   4. writes MANIFEST.sha256 and a reproducible tarball
#   5. re-scans the result for private paths and FAILS if it finds any
#
# It does NOT publish anything. Uploading the payload is a separate, deliberate,
# human step.
set -euo pipefail

REPO_ROOT=$(cd "$(dirname "$0")/.." && pwd)
REV="${1:-HEAD}"
OUT_DIR="${2:-$REPO_ROOT/dist}"

# The private repo slug and the public one it is published under.
PRIVATE_SLUG="token-tool"
PUBLIC_SLUG="tokenburn"
PUBLIC_OWNER="seanjosephs"

cd "$REPO_ROOT"

# shasum is a Perl script: macOS has it, a minimal Linux may not. sha256sum is
# coreutils: Linux has it, macOS does not. Both print "<hex>  <path>", so the
# manifest, and with it the digest, is the same whichever one made it.
if command -v shasum >/dev/null 2>&1; then
  SHA256=(shasum -a 256)
else
  SHA256=(sha256sum)
fi

# --- 1. one fixed, committed revision ---------------------------------------
if ! git diff-index --quiet HEAD -- 2>/dev/null; then
  echo "error: working tree is dirty. Commit or stash first — a release is cut" >&2
  echo "       from a committed revision, never from whatever is on disk." >&2
  exit 1
fi
FULL_SHA=$(git rev-parse --verify "$REV^{commit}")
SHORT_SHA=$(git rev-parse --short "$FULL_SHA")
STAGE="$OUT_DIR/$PUBLIC_SLUG-$SHORT_SHA"

rm -rf "$STAGE"
mkdir -p "$STAGE"
git archive --format=tar "$FULL_SHA" | (cd "$STAGE" && tar xf -)
BEFORE=$(cd "$STAGE" && find . -type f | wc -l | tr -d ' ')

# --- 2. drop what never ships ------------------------------------------------
echo "excluding:"
while IFS= read -r line; do
  case "$line" in ''|\#*) continue ;; esac
  if [ -e "$STAGE/$line" ]; then
    n=$(find "$STAGE/$line" -type f | wc -l | tr -d ' ')
    rm -rf "${STAGE:?}/$line"
    printf '  %-32s %s file(s)\n' "$line" "$n"
  fi
done < "$REPO_ROOT/release/EXCLUDE.txt"

# --- 3. the repo is published under a different name -------------------------
# The private repo is genuinely called token-tool and its README is correct
# about that. Only the clone path changes in public. The internal names that
# still say tokentool (stored-settings keys, extension messages, the helper's
# LaunchAgent label) deliberately keep it, because renaming one would orphan
# settings on machines that already run it.
echo "rewriting clone paths -> $PUBLIC_OWNER/$PUBLIC_SLUG"
find "$STAGE" -type f -name '*.md' -print0 | while IFS= read -r -d '' f; do
  perl -pi -e "
    s{github\\.com/$PUBLIC_OWNER/$PRIVATE_SLUG}{github.com/$PUBLIC_OWNER/$PUBLIC_SLUG}g;
    s{\\bcd $PRIVATE_SLUG/}{cd $PUBLIC_SLUG/}g;
    s{/$PRIVATE_SLUG/}{/$PUBLIC_SLUG/}g;
    s{$PRIVATE_SLUG a-test-clone}{$PUBLIC_SLUG a-test-clone}g;
  " "$f"
done

# The README's opening parenthetical explains the private slug. In public the
# thing that needs explaining is the reverse: why the internals say tokentool.
python3 - "$STAGE/README.md" <<'PY'
import io, sys
p = sys.argv[1]
t = io.open(p, encoding='utf-8').read()
old = """(The GitHub repo keeps its original `token-tool` name: clone paths, catalog
slugs, env vars, and stored-settings keys are deliberately unchanged; only the
product name is new.)"""
new = """(A few internal names still say `tokentool`: the dashboard's stored-settings
keys, the extension's message names, and the helper's LaunchAgent label and log
file. Renaming them would orphan settings and schedules on machines that already
run Tokenburn, so they stay. The app's bundle identifier did change once, to
`com.seanjosephs.tokenburn`; the desktop section below says why.)"""
if old not in t:
    sys.exit("README parenthetical not found: update make-public-bundle.sh")
io.open(p, 'w', encoding='utf-8').write(t.replace(old, new))
PY

# --- 3b. say where this came from --------------------------------------------
# Inside the payload and so inside the manifest: the source revision should not
# live only in whatever commit message a person writes when they upload it.
# (Not named RELEASE: on a case-insensitive disk that is the release/ folder.)
printf 'Tokenburn public source payload\nsource revision: %s\n' "$FULL_SHA" > "$STAGE/SOURCE-REVISION"

# --- 4. manifest + tarball ---------------------------------------------------
AFTER=$(cd "$STAGE" && find . -type f | wc -l | tr -d ' ')
(cd "$STAGE" && find . -type f ! -name MANIFEST.sha256 | LC_ALL=C sort \
   | xargs "${SHA256[@]}" > MANIFEST.sha256)
PAYLOAD_DIGEST=$("${SHA256[@]}" "$STAGE/MANIFEST.sha256" | cut -d' ' -f1)

TARBALL="$OUT_DIR/$PUBLIC_SLUG-$SHORT_SHA.tar.gz"
# Fixed mtime, owner and member order, and a gzip header with no timestamp, so
# the bytes depend only on the revision. macOS tar has no --mtime, hence touch;
# COPYFILE_DISABLE keeps AppleDouble ._ members out.
find "$STAGE" -exec touch -t 202601010000.00 {} +
# The flags that pin the owner are spelled differently by the two tars, and GNU
# tar rejects the BSD ones outright. That used to stop the script here on Linux,
# before the scan below had run. The version is read into a variable first
# because a pipe into grep -q can end early and fail under pipefail.
TAR_VERSION=$(tar --version 2>/dev/null || true)
case "$TAR_VERSION" in
  *"GNU tar"*)
    # GNU tar can pin what touch and the file system cannot: --mtime in UTC, so
    # the time zone of whoever cuts does not matter, and --mode, so their umask
    # (or being root, which keeps the archive's own modes on extract) does not
    # either. --no-recursion because the list already names every member:
    # without it each directory would bring its files in a second time, in
    # whatever order the file system returns them.
    (cd "$STAGE" && find . ! -name . -print0 | LC_ALL=C sort -z \
       | tar --format=gnu --owner=0 --group=0 --numeric-owner \
             --mtime='2026-01-01 00:00:00 UTC' --mode='a+rX,u+w,go-w' \
             --no-recursion --null -T - -cf -) \
       | gzip -9n > "$TARBALL"
    ;;
  *)
    # macOS. Left exactly as it has always run, so the tarball of a revision
    # that is already published still comes out the same.
    (cd "$STAGE" && find . ! -name . -print0 | LC_ALL=C sort -z \
       | COPYFILE_DISABLE=1 tar --uid 0 --gid 0 --numeric-owner --null -T - -cf -) \
       | gzip -9n > "$TARBALL"
    ;;
esac

# --- 5. check our own work ---------------------------------------------------
echo "scanning the payload for private references…"
FAILED=0
# This script's own source necessarily contains the patterns it looks for, so
# it excludes itself. Nothing else is exempt.
SELF=$(basename "$0")
scan() { # pattern, human description
  if grep -rIl --exclude=MANIFEST.sha256 --exclude="$SELF" -- "$1" "$STAGE" >/dev/null 2>&1; then
    echo "  LEAK: $2"
    grep -rIn --exclude=MANIFEST.sha256 --exclude="$SELF" -- "$1" "$STAGE" \
      | sed "s|$STAGE/||" | head -5 | sed 's/^/    /'
    FAILED=1
  else
    echo "  clean: $2"
  fi
}
scan "/Users/$(id -un)/" "no absolute home-directory paths"
# That only knows the home directory of whoever runs the cut. Run by anyone but
# the owner (root in a container, say) it cannot see the path that would
# actually leak, which is the owner's own checkout.
scan "/Users/$PUBLIC_OWNER/" "no path under the owner's home directory"
scan "@~/.agents/" "no private constitution import"
scan "Projects/Tokenburn" "no private vault pointer"
# The rewrite above only knows a few spellings of the private slug. A clone path
# written any other way (cd ~/GitHub/token-tool, /path/to/token-tool) used to
# pass straight through it and through this scan.
scan "GitHub/$PRIVATE_SLUG" "no private checkout layout"
scan "cd [^ ]*/$PRIVATE_SLUG\\b" "no clone path under the private name"
# A markdown link into something EXCLUDE.txt removed is a dead link in public.
while IFS= read -r line; do
  case "$line" in ''|\#*) continue ;; esac
  scan "]($line" "no link into excluded $line"
done < "$REPO_ROOT/release/EXCLUDE.txt"
[ "$FAILED" -eq 0 ] || { echo "REFUSING: payload carries private references." >&2; exit 1; }

cat <<EOF

payload    $STAGE
tarball    $TARBALL
revision   $FULL_SHA
files      $BEFORE tracked -> $AFTER published
digest     $PAYLOAD_DIGEST   (sha256 of MANIFEST.sha256)

Nothing has been published. Review the payload, then upload it deliberately.
EOF
