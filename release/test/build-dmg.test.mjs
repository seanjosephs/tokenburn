// release/build-dmg.sh — the DMG attached to a release must be built from the
// payload that release publishes, untouched. These cover the refusals, which
// happen before anything is installed or compiled; the build itself is checked
// by running it (release/README.md).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { createHash } from 'node:crypto'

const SCRIPT = resolve('release/build-dmg.sh')
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
const put = (root, rel, body) => {
  const p = join(root, rel)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, body)
}

// A payload shaped the way make-public-bundle.sh leaves one.
function payload() {
  const d = mkdtempSync(join(tmpdir(), 'tb-dmg-'))
  put(d, 'SOURCE-REVISION', 'Tokenburn public source payload\nsource revision: 2f3b3a5deadbeef\n')
  put(d, 'README.md', '# Tokenburn\n')
  put(d, 'dashboard/index.html', '<!doctype html>\n')
  const files = ['./README.md', './SOURCE-REVISION', './dashboard/index.html'].sort()
  writeFileSync(join(d, 'MANIFEST.sha256'), files.map((f) => `${sha(join(d, f))}  ${f}`).join('\n') + '\n')
  return d
}

const run = (...args) => spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8' })

test('refuses a directory that is not a cut payload', () => {
  const r = run(mkdtempSync(join(tmpdir(), 'tb-dmg-')))
  assert.equal(r.status, 1)
  assert.match(r.stderr, /no SOURCE-REVISION or MANIFEST\.sha256/)
})

test('refuses a payload with a file its manifest does not list', () => {
  const d = payload()
  put(d, 'dashboard/stray.js', '// would ship inside the app\n')
  const r = run(d)
  assert.equal(r.status, 1)
  assert.match(r.stderr, /differ from its manifest/)
  assert.match(r.stderr, /> \.\/dashboard\/stray\.js/)
})

test('refuses a payload whose file changed after the cut', () => {
  const d = payload()
  put(d, 'dashboard/index.html', '<!doctype html><!-- edited -->\n')
  const r = run(d)
  assert.equal(r.status, 1)
  assert.match(r.stderr, /no longer matches MANIFEST\.sha256/)
})

test('with no arguments it prints usage', () => {
  const r = run()
  assert.equal(r.status, 1)
  assert.match(r.stderr, /usage: release\/build-dmg\.sh PAYLOAD_DIR/)
})
