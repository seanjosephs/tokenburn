#!/usr/bin/env bash
# Put a built payload into the public clone, and refuse if the result is not
# exactly that payload.
#
#   release/publish-payload.sh PAYLOAD_DIR CLONE_DIR
#
# It stages only. Committing and pushing stay a separate, deliberate step, the
# same way make-public-bundle.sh does not publish.
#
# Why this exists rather than an rsync in someone's head:
#
# rsync's default quick-check decides a file is unchanged when its size and
# mtime match. make-public-bundle.sh deliberately normalises every mtime for
# reproducibility, and SOURCE-REVISION is always exactly 90 bytes — a fixed
# name, a fixed length, a fixed mtime and different content every release. So
# `rsync -a --delete` silently skipped it, and the publish carried a payload
# whose own provenance file named the PREVIOUS release. The manifest caught it;
# nothing else would have.
#
# That trap is not special to SOURCE-REVISION. Any edit that preserves a file's
# length has it. So this never compares sizes or times: it empties the tracked
# tree and copies, then verifies every file against MANIFEST.sha256 and stops on
# the first disagreement.
set -euo pipefail

die() { echo "error: $*" >&2; exit 1; }

[ $# -eq 2 ] || die "usage: release/publish-payload.sh PAYLOAD_DIR CLONE_DIR"
PAYLOAD=$(cd "$1" 2>/dev/null && pwd) || die "no such payload directory: $1"
CLONE=$(cd "$2" 2>/dev/null && pwd)   || die "no such clone directory: $2"

[ -f "$PAYLOAD/MANIFEST.sha256" ] || die "$PAYLOAD has no MANIFEST.sha256 — is it a built payload?"
[ -f "$PAYLOAD/SOURCE-REVISION" ] || die "$PAYLOAD has no SOURCE-REVISION"
[ -d "$CLONE/.git" ]              || die "$CLONE is not a git checkout"
[ "$PAYLOAD" != "$CLONE" ]        || die "payload and clone are the same directory"

# A dirty clone means someone has work here. Refuse rather than erase it.
if [ -n "$(git -C "$CLONE" status --porcelain)" ]; then
  die "$CLONE has uncommitted changes. Commit, stash or discard them first —
       this replaces the whole tree and will not decide that for you."
fi

WANT_REV=$(sed -n 's/^source revision: //p' "$PAYLOAD/SOURCE-REVISION")
[ -n "$WANT_REV" ] || die "cannot read a revision out of $PAYLOAD/SOURCE-REVISION"
HAVE_REV=$(sed -n 's/^source revision: //p' "$CLONE/SOURCE-REVISION" 2>/dev/null || true)
echo "payload revision : $WANT_REV"
echo "clone was at     : ${HAVE_REV:-(nothing published yet)}"

# --- replace the tree -------------------------------------------------------
# Every tracked file goes, then the payload is copied in whole. Nothing is
# compared, so nothing can be skipped.
echo "emptying the tracked tree…"
git -C "$CLONE" ls-files -z | (cd "$CLONE" && xargs -0 -r rm -f)
find "$CLONE" -mindepth 1 -type d -not -path "$CLONE/.git" -not -path "$CLONE/.git/*" -empty -delete 2>/dev/null || true

echo "copying the payload…"
(cd "$PAYLOAD" && find . -type f -print0) | (cd "$PAYLOAD" && \
  while IFS= read -r -d '' f; do
    mkdir -p "$CLONE/$(dirname "$f")"
    cp -p "$f" "$CLONE/$f"
  done)

# --- refuse if the result is not the payload --------------------------------
echo "verifying every file against MANIFEST.sha256…"
FAILED=$(cd "$CLONE" && shasum -a 256 -c MANIFEST.sha256 2>&1 | grep -c ': FAILED' || true)
if [ "$FAILED" -ne 0 ]; then
  # `|| true` on both: shasum exits non-zero on a failed check and pipefail
  # would take the whole script down here, exiting 1 without ever saying why.
  (cd "$CLONE" && shasum -a 256 -c MANIFEST.sha256 2>&1 | grep ': FAILED' || true) | sed 's/^/  /' >&2 || true
  die "$FAILED file(s) in $CLONE do not match the manifest. Nothing has been committed."
fi

GOT_REV=$(sed -n 's/^source revision: //p' "$CLONE/SOURCE-REVISION")
[ "$GOT_REV" = "$WANT_REV" ] || die "SOURCE-REVISION in the clone says $GOT_REV, payload says $WANT_REV"

WANT_N=$(grep -c '' "$PAYLOAD/MANIFEST.sha256")
GOT_N=$(cd "$CLONE" && find . -type f -not -path './.git/*' -not -name MANIFEST.sha256 | wc -l | tr -d ' ')
[ "$WANT_N" -eq "$GOT_N" ] || die "manifest lists $WANT_N files, the clone holds $GOT_N"

echo
echo "staged  $GOT_N files + MANIFEST.sha256"
echo "        $CLONE"
echo "revision $WANT_REV"
echo "digest   $(shasum -a 256 "$PAYLOAD/MANIFEST.sha256" | cut -d' ' -f1)"
echo
echo "Nothing is committed and nothing is pushed. Review, then do that yourself."
