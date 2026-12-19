#!/usr/bin/env bash
# The Mac run: one report of facts about this machine and this revision, for
# the 0.2.0 release evidence. Run it from your own checkout:
#
#   release/verify/mac-evidence.sh               the full run (about 15 minutes)
#   release/verify/mac-evidence.sh --no-dmg      skip the disk image build
#   release/verify/mac-evidence.sh --extension   the extension check (quit Tokenburn first)
#
# Everything runs from a detached worktree of the revision your checkout is on,
# in a temporary folder, so your checkout, its node_modules and its files are
# never touched. The store tests and the real helper run use a throwaway store
# on a spare port. Your own store is only read, never written, and only when
# it is running: the dials it has and how old each reading is.
#
# The report holds facts only: present or absent, pass or fail, ages, field
# names, digests. No balance, percentage, reset time, account name, key or home
# path; every line goes through release/verify/lib.mjs --scrub on the way in.
# It is printed and copied to the clipboard to paste back.
set -uo pipefail

MODE=full
DMG=1
for a in "$@"; do
  case "$a" in
    --extension) MODE=extension ;;
    --no-dmg) DMG=0 ;;
    *) echo "unknown option: $a (use --no-dmg or --extension)" >&2; exit 64 ;;
  esac
done

CHECKOUT=$(cd "$(dirname "$0")/../.." && pwd)
command -v node >/dev/null || { echo "Node is not installed, so nothing can run. Install Node 20 or newer, then run this again." >&2; exit 1; }
command -v git >/dev/null || { echo "git is not installed." >&2; exit 1; }
REV=$(git -C "$CHECKOUT" rev-parse HEAD) || exit 1

WORK=$(mktemp -d "${TMPDIR:-/tmp}/tokenburn-evidence.XXXXXX")
WT="$WORK/tree"
REPORT="$WORK/report.txt"
cleanup() {
  git -C "$CHECKOUT" worktree remove --force "$WT" >/dev/null 2>&1
  git -C "$CHECKOUT" worktree prune >/dev/null 2>&1
  rm -rf "$WORK"
}
trap cleanup EXIT
trap 'exit 130' INT

git -C "$CHECKOUT" worktree add --detach --quiet "$WT" "$REV" || { echo "could not make a worktree at $REV" >&2; exit 1; }
cd "$WT" || exit 1

# Everything reaching the report goes through the scrubber first.
scrubbed() { node "$WT/release/verify/lib.mjs" --scrub; }
say() { printf '%s\n' "$*" | scrubbed >> "$REPORT"; }
section() { say ""; say "== $* =="; printf '\n== %s ==\n' "$*" >&2; }
# The readers find the helper config of your checkout, not of the worktree.
export TOKENBURN_EVIDENCE_CHECKOUT="$CHECKOUT"

say "Tokenburn evidence, ${MODE} run"
say "revision: $REV"
say "run on: $(date -u +%Y-%m-%d) (UTC date only)"
say "macOS: $(sw_vers -productVersion 2>/dev/null || uname -sr), $(uname -m), time zone offset $(date +%z)"
DIRTY=$(git -C "$CHECKOUT" status --porcelain 2>/dev/null | wc -l | tr -d ' ')
say "checkout: ${DIRTY} uncommitted change(s), not part of this run"

if [ "$MODE" = extension ]; then
  section "extension check"
  (cd "$WT/local" && npm ci --silent >/dev/null 2>&1) || say "  could not install the store's dependencies"
  # The tick list and prompts go to the terminal; only the facts are kept.
  node "$WT/release/verify/extension-check.mjs" < /dev/tty 2>/dev/tty | scrubbed >> "$REPORT"
  say "  exit ${PIPESTATUS[0]}"
else
  section "tool versions"
  ver() {
    local name="$1"; shift
    if command -v "$1" >/dev/null 2>&1; then
      say "  $name: $("$@" 2>&1 | head -1)"
    else
      say "  $name: not installed"
    fi
  }
  ver node node --version
  ver npm npm --version
  ver git git --version
  ver cargo cargo --version
  ver rustc rustc --version
  ver claude claude --version
  ver codex codex --version
  ver agy agy --version
  ver gh gh --version
  if [ -d "/Applications/Tokenburn.app" ]; then
    say "  Tokenburn.app: $(defaults read /Applications/Tokenburn.app/Contents/Info CFBundleShortVersionString 2>/dev/null || echo present)"
  else
    say "  Tokenburn.app: not in /Applications"
  fi

  section "test suites (this Mac's time zone)"
  (cd "$WT/local" && npm ci --silent >/dev/null 2>&1) && say "  store dependencies: installed (npm ci)" || say "  store dependencies: npm ci failed"
  suite() {
    local name="$1" glob="$2" out
    out=$(node --test --test-reporter=tap $glob 2>&1)
    local s
    s=$(printf '%s\n' "$out" | grep -E '^# (pass|fail|todo|skipped) ' | sed 's/^# //' | tr '\n' ' ')
    say "  $name: ${s:-no summary}"
    # Each real failure with its first error line; a todo is not a failure.
    printf '%s\n' "$out" | awk '
      /^not ok / && !/# (TODO|SKIP)/ { print "    " $0; want = 1; n++; if (n > 20) exit; next }
      want == 2 { sub(/^ +/, "      "); print substr($0, 1, 200); want = 0; next }
      want == 1 && /^ +error: *[|>]-? *$/ { want = 2; next }
      want == 1 && /^ +error:/ { sub(/^ +/, "      "); print substr($0, 1, 200); want = 0 }
    ' | scrubbed >> "$REPORT"
  }
  suite dashboard "dashboard/test/*.test.mjs"
  suite store "local/test/*.test.mjs"
  suite extension "extension/test/*.test.mjs"
  suite helper "helper/test/*.test.mjs"
  suite release "release/test/*.test.mjs"
  if command -v cargo >/dev/null 2>&1; then
    # tauri's build wants the bundled runtime staged first, as a real build does.
    CT=$( (cd "$WT/desktop/src-tauri" && sh stage-resources.sh >/dev/null 2>&1 && CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$WORK/cargo-target}" cargo test 2>&1) )
    CR=$(printf '%s\n' "$CT" | grep -E '^test result:' | sed 's/; finished in.*//' | tr '\n' ' ' | sed 's/ $//')
    say "  cargo test: ${CR:-did not reach the tests}"
    printf '%s\n' "$CT" | grep -E '^error(\[|:)' | head -5 | sed 's/^/    /' | scrubbed >> "$REPORT"
  else
    say "  cargo test: cargo not installed"
  fi

  section "what each live source returns (field names only)"
  node "$WT/release/verify/payload-keys.mjs" 2>&1 | sed 's/^/  /' | scrubbed >> "$REPORT"

  section "one real helper run into a throwaway store"
  node "$WT/release/verify/real-run.mjs" 2>&1 | sed 's/^/  /' | scrubbed >> "$REPORT"

  section "your store, read only"
  node --input-type=module -e '
    import { fetchStoreFacts, storeFactLines, observationLines, answers } from "./release/verify/lib.mjs";
    if (!(await answers(6601))) { console.log("  not running (open Tokenburn to include it)"); process.exit(0); }
    const f = await fetchStoreFacts("http://127.0.0.1:6601");
    const lines = storeFactLines(f);
    console.log(`  ${f.health.migrationsRun ?? "?"} migrations; ${lines.filter((l) => l.startsWith("  lit")).length} of ${lines.length} active dials lit`);
    for (const l of lines) console.log(l);
    console.log("  also reported (counts only):");
    for (const l of observationLines(f.observations)) console.log(l);
  ' 2>&1 | scrubbed >> "$REPORT"

  section "find my tools on this Mac"
  CFG=$(node --input-type=module -e 'import { findHelperConfig } from "./release/verify/lib.mjs"; console.log(findHelperConfig({ repoRoot: process.cwd() }).path ?? "")')
  if [ -n "$CFG" ]; then
    TOKENBURN_HELPER_CONFIG="$CFG" node helper/src/index.mjs --discover 2>&1 | sed 's/^/  /' | scrubbed >> "$REPORT"
  else
    node helper/src/index.mjs --discover 2>&1 | sed 's/^/  /' | scrubbed >> "$REPORT"
  fi

  section "the public cut, made here"
  CUT="$WORK/cut"
  CUTLOG=$(bash release/make-public-bundle.sh "$REV" "$CUT" 2>&1); CUTEXIT=$?
  say "  exit $CUTEXIT"
  printf '%s\n' "$CUTLOG" | grep -E '^(files|digest)|clean:|LEAK|REFUSING|error' | sed 's/^/  /' | scrubbed >> "$REPORT"

  if [ "$DMG" = 1 ] && [ "$CUTEXIT" = 0 ]; then
    section "disk image from that cut"
    PAYLOAD=$(find "$CUT" -mindepth 1 -maxdepth 1 -type d | head -1)
    DMGLOG=$(bash release/build-dmg.sh "$PAYLOAD" "$WORK/dmg" 2>&1); DMGEXIT=$?
    say "  exit $DMGEXIT"
    printf '%s\n' "$DMGLOG" | grep -E '^(payload verified|signature valid|error)|\.dmg' | sed 's/^/  /' | scrubbed >> "$REPORT"
    for f in "$WORK"/dmg/*.sha256; do [ -f "$f" ] && say "  $(sed 's#  .*/#  #' "$f")"; done
  else
    section "disk image"
    say "  skipped$([ "$DMG" = 0 ] && echo ' (--no-dmg)' || echo ': the cut failed')"
  fi

  section "not run here"
  say "  clean macOS VM install: optional, needs a 30 GB image; see release/vm-test/README.md"
  say "  extension: run again with --extension, with Tokenburn quit"
fi

echo "" >&2
cat "$REPORT"
if command -v pbcopy >/dev/null 2>&1; then
  pbcopy < "$REPORT"
  echo "" >&2
  echo "The report is on your clipboard. Paste it back into the session." >&2
fi
