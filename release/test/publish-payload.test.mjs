// release/publish-payload.sh — it must be unable to leave a stale file behind.
//
// The bug this exists for: `rsync -a --delete` decides a file is unchanged when
// its size and mtime match. make-public-bundle.sh normalises every mtime for
// reproducibility, and SOURCE-REVISION is a fixed 90 bytes every release — so
// rsync skipped it and the publish carried the PREVIOUS revision's provenance.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, utimesSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { createHash } from 'node:crypto'

const SCRIPT = resolve('release/publish-payload.sh')
const FIXED = new Date('2026-01-01T00:00:00Z')      // what the builder stamps

const tmp = () => mkdtempSync(join(tmpdir(), 'tb-pub-'))
const put = (root, rel, body) => {
  const p = join(root, rel)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, body)
  utimesSync(p, FIXED, FIXED)
  return p
}
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')

// A payload the way make-public-bundle.sh leaves one: normalised mtimes and a
// manifest over everything except itself.
function payload(rev, extra = {}) {
  const d = tmp()
  put(d, 'SOURCE-REVISION', `Tokenburn public source payload\nsource revision: ${rev}\n`)
  put(d, 'README.md', '# Tokenburn\n')
  put(d, 'local/src/server.mjs', '// store\n')
  for (const [k, v] of Object.entries(extra)) put(d, k, v)
  const files = ['./README.md', './SOURCE-REVISION', './local/src/server.mjs', ...Object.keys(extra).map(k => './' + k)].sort()
  writeFileSync(join(d, 'MANIFEST.sha256'),
    files.map(f => `${sha(join(d, f))}  ${f}`).join('\n') + '\n')
  utimesSync(join(d, 'MANIFEST.sha256'), FIXED, FIXED)
  return d
}

function clone(fromPayload) {
  const d = tmp()
  execFileSync('git', ['-C', d, 'init', '-q'])
  execFileSync('git', ['-C', d, 'config', 'user.email', 't@t'])
  execFileSync('git', ['-C', d, 'config', 'user.name', 't'])
  if (fromPayload) {
    // tar, not `cp --parents`: BSD cp on macOS has no such flag.
    execFileSync('bash', ['-c', `(cd "${fromPayload}" && tar cf - .) | (cd "${d}" && tar xf -)`])
    execFileSync('git', ['-C', d, 'add', '-A'])
    execFileSync('git', ['-C', d, 'commit', '-qm', 'previous release'])
  }
  return d
}

const run = (p, c) => execFileSync('bash', [SCRIPT, p, c], { encoding: 'utf8' })
const runFails = (p, c) => {
  try { execFileSync('bash', [SCRIPT, p, c], { encoding: 'utf8', stdio: 'pipe' }); return null }
  catch (e) { return String(e.stderr || e.stdout || e.message) }
}

const OLD = 'a'.repeat(40), NEW = 'b'.repeat(40)

test('the exact trap: same name, same length, same mtime, different content', () => {
  const prev = payload(OLD)
  const c = clone(prev)
  // Confirm the trap is really set before asserting it is defused.
  const inClone = join(c, 'SOURCE-REVISION')
  const next = payload(NEW)
  const inPayload = join(next, 'SOURCE-REVISION')
  assert.equal(readFileSync(inClone).length, readFileSync(inPayload).length, 'same length')
  assert.notEqual(sha(inClone), sha(inPayload), 'different content')

  run(next, c)
  assert.match(readFileSync(inClone, 'utf8'), new RegExp(NEW), 'the clone carries the NEW revision')
})

test('it refuses a clone with uncommitted work rather than erasing it', () => {
  const prev = payload(OLD)
  const c = clone(prev)
  writeFileSync(join(c, 'README.md'), '# someone was working here\n')
  const err = runFails(payload(NEW), c)
  assert.ok(err, 'it must refuse')
  assert.match(err, /uncommitted changes/)
  assert.match(readFileSync(join(c, 'README.md'), 'utf8'), /someone was working here/, 'their work survives')
})

test('it refuses when the staged tree does not match the manifest', () => {
  const p = payload(NEW)
  // Corrupt the payload after the manifest was written.
  writeFileSync(join(p, 'README.md'), '# tampered\n')
  const err = runFails(p, clone(payload(OLD)))
  assert.ok(err, 'it must refuse')
  assert.match(err, /do not match the manifest/)
})

test('a file the new payload drops does not survive in the clone', () => {
  const prev = payload(OLD, { 'docs/GONE.md': 'retired\n' })
  const c = clone(prev)
  assert.ok(existsSync(join(c, 'docs/GONE.md')))
  run(payload(NEW), c)
  assert.ok(!existsSync(join(c, 'docs/GONE.md')), 'dropped files are dropped')
})

test('it refuses a destination that is not a git checkout', () => {
  const err = runFails(payload(NEW), tmp())
  assert.match(err, /not a git checkout/)
})

test('it refuses a payload with no manifest', () => {
  const d = tmp(); put(d, 'SOURCE-REVISION', 'source revision: x\n')
  const err = runFails(d, clone(null))
  assert.match(err, /no MANIFEST\.sha256/)
})

test('it stages only — it never commits and never pushes', () => {
  const c = clone(payload(OLD))
  const before = execFileSync('git', ['-C', c, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const out = run(payload(NEW), c)
  const after = execFileSync('git', ['-C', c, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  assert.equal(before, after, 'HEAD did not move')
  assert.match(out, /Nothing is committed and nothing is pushed/)
})
