# Cutting and publishing a release

Two steps, deliberately separate. Building a payload is safe and repeatable;
putting it in the public repository is not, so nothing does both.

## 1. Cut

```sh
release/make-public-bundle.sh REVISION [OUT_DIR]     # defaults: HEAD, ./dist
```

Exports the tracked files at one committed revision, drops everything in
`EXCLUDE.txt`, rewrites the clone path to the public name, writes
`SOURCE-REVISION` and `MANIFEST.sha256`, and scans its own output for private
paths — it refuses to finish if it finds any. Deterministic: the same revision
gives the same manifest digest and a byte-identical tarball, so two people can
check they are looking at the same thing.

Cut twice into different directories and compare, as a matter of course. It
costs seconds and it is the only check that the build is actually reproducible.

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
mtime, different content every time — so rsync skipped precisely the file that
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

## What is verified, and when

`EVIDENCE.md` records what was actually run before a release was offered to
anyone, and which revision each section was run at. It is not a changelog: a
section that was not re-run says so. `vm-test/` is the clean-machine half of
that — a developer's Mac cannot show a stranger's first run.

## Tests

```sh
node --test release/test/*.test.mjs
```

Covers `publish-payload.sh`, including a regression for the stale-file trap
above: same name, same length, same mtime, different content.
