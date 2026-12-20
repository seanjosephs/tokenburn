# Cutting and publishing a release

Three steps, deliberately separate. Building a payload and its app is safe and
repeatable; putting them in public is not, so nothing does both.

## 1. Cut

```sh
release/make-public-bundle.sh REVISION [OUT_DIR]     # defaults: HEAD, ./dist
```

Exports the tracked files at one committed revision, drops everything in
`EXCLUDE.txt`, rewrites the clone path to the public name, writes
`SOURCE-REVISION` and `MANIFEST.sha256`, and scans its own output for private
paths: it refuses to finish if it finds any. Deterministic: the same revision
gives the same manifest digest and a byte-identical tarball, so two people can
check they are looking at the same thing.

Cut twice into different directories and compare, as a matter of course. It
costs seconds and it is the only check that the build is actually reproducible.

It runs on macOS and on Linux (GNU tar is handled), so a cut made in CI or a
cloud session can be compared with one made on the Mac: the same revision gives
the same digest on both.

## 2. Publish

```sh
release/publish-payload.sh PAYLOAD_DIR CLONE_DIR
```

Stages the payload into the public clone and verifies the result. It commits
nothing and pushes nothing.

**Do not do this with `rsync`.** The procedure used to be `rsync -a --delete`,
and it shipped a payload whose own `SOURCE-REVISION` named the *previous*
release. rsync's quick-check treats a file as unchanged when its size and mtime
match; `make-public-bundle.sh` normalises every mtime for reproducibility, and
`SOURCE-REVISION` is always exactly 90 bytes. Fixed name, fixed length, fixed
mtime, different content every time, so rsync skipped precisely the file that
says where the release came from.

The trap is not special to that file. Any edit preserving a file's length has
it. So `publish-payload.sh` never compares sizes or times: it empties the
tracked tree, copies, and then checks every file against `MANIFEST.sha256`,
stopping on the first disagreement. It also refuses a clone with uncommitted
work rather than erasing it.

Then, by hand, because it is worth being awake for:

```sh
cd CLONE_DIR
git commit -m "Update to source revision SHORT_SHA"       # say what changed
git merge-base --is-ancestor origin/main HEAD             # confirm fast-forward
git push origin BRANCH:main
```

## 3. Build and attach the app

```sh
release/build-dmg.sh PAYLOAD_DIR [OUT_DIR]     # OUT_DIR defaults to beside the payload
```

Builds `Tokenburn_<version>_aarch64.dmg` from the payload directory the cut
wrote, so the app people download is built from exactly the source the release
publishes. It refuses a payload that no longer matches its own manifest: a
changed file, or a file the manifest does not list, since the bundle copies
`dashboard/` wholesale. It builds in a scratch copy with the store's locked
dependencies (`npm ci`), checks the app's signature, and writes the DMG with a
`.sha256` beside it. It needs Rust and the Tauri CLI; set `CARGO_TARGET_DIR` to
reuse compiled Rust between builds.

Each release needs a new `version` across all seven versioned files:
- `desktop/src-tauri/tauri.conf.json`
- `desktop/src-tauri/Cargo.toml`
- `desktop/src-tauri/Cargo.lock` (`tokenburn` package entry)
- `extension/manifest.json`
- `extension/package.json`
- `local/package.json`
- `local/package-lock.json` (root `version` and `packages[""].version`)

The DMG's name and the tag below come from `tauri.conf.json`. Then, by hand, after the push above:

```sh
gh release create vVERSION --repo seanjosephs/tokenburn --target main \
  --title "Tokenburn VERSION" --notes "Source revision SHORT_SHA." \
  OUT_DIR/Tokenburn_VERSION_aarch64.dmg OUT_DIR/Tokenburn_VERSION_aarch64.dmg.sha256
```

The DMG is ad-hoc signed and not notarized, so its first launch takes the four
steps in `docs/QUICKSTART.md`, and so does every update people download. It is
not byte-reproducible (the image and the signature carry build times), so the
`.sha256` attached beside it is what identifies the one in a release.

## 4. The Mac run

```sh
release/verify/mac-evidence.sh               # the full run
release/verify/mac-evidence.sh --no-dmg      # without the disk image
release/verify/mac-evidence.sh --extension   # the extension check, Tokenburn quit first
```

One report of facts about the Mac and the revision the checkout is on: tool
versions, the five suites and `cargo test`, the field names every live source
returns (`verify/payload-keys.mjs`), one real helper run into a throwaway store
(`verify/real-run.mjs`), the dials of your own store read only, Find my tools,
a cut and its digest, and the DMG from that cut with its signature check. It
runs from a detached worktree in a temporary folder and never writes to your
store. The report carries no balance, percentage, reset time, account name,
key or home path; every line goes through `verify/lib.mjs --scrub`. It is
printed and copied to the clipboard.

`--extension` stands a scratch store on 6601 while the app is quit, prints a
tick list (the four built-in pages, then Capture this page on one real usage
page), waits for Enter, and reports which extension-fed dials lit and what was
captured (`verify/extension-check.mjs`). Press Connect on the extension's
options page after reopening the app.

The digest in the report must equal the digest of the cut being published.

## 5. Make it public

The public repository's visibility is changed by its owner in its settings,
once the release and its DMG are up. Nothing here changes it.

## What is verified, and when

`EVIDENCE.md` records what was actually run before a release was offered to
anyone, and which revision each section was run at. It is not a changelog: a
section that was not re-run says so. `vm-test/` is the clean-machine half of
that: a developer's Mac cannot show a stranger's first run.

## Tests

```sh
node --test release/test/*.test.mjs
```

Covers the evidence scripts (`evidence-lib`, `evidence-runs`,
`extension-check`), which run whole against the stand-in command-line tools
and check that a report carries no value, and `publish-payload.sh`, including a regression for the stale-file trap
above: same name, same length, same mtime, different content. Also covers
`build-dmg.sh`'s refusals, which happen before anything is installed or
compiled; the build itself is checked by running it.
