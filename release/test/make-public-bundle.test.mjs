// release/make-public-bundle.sh: the cut has to run wherever it is run from.
//
// It was written and only ever run on macOS. On Linux it died at the tarball
// step, because the flags that pin the owner are BSD tar's and GNU tar rejects
// them. The scan for private references came after the tarball, so on Linux it
// never ran at all: the one step that refuses a leaking payload was unreachable.
//
// These build a throwaway repository shaped like the real one, with the real
// script inside it, and cut it for real.
//
// This file ships in the public payload and is scanned like everything else, so
// the private strings the scan looks for are assembled here at run time and
// never appear whole.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync, execFileSync } from 'node:child_process'
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, chmodSync, symlinkSync,
} from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join, dirname, resolve, delimiter } from 'node:path'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'

const SCRIPT_TEXT = readFileSync(resolve('release/make-public-bundle.sh'), 'utf8')
const setting = (name) => new RegExp(`^${name}="([^"]+)"$`, 'm').exec(SCRIPT_TEXT)[1]
const OWNER = setting('PUBLIC_OWNER')
const PRIVATE = setting('PRIVATE_SLUG')
const PUBLIC = setting('PUBLIC_SLUG')
// The README paragraph the script swaps, and what it swaps in, taken from the
// script so the two cannot drift apart.
const OLD_PAREN = /^old = """([\s\S]*?)"""$/m.exec(SCRIPT_TEXT)[1]
const NEW_PAREN = /^new = """([\s\S]*?)"""$/m.exec(SCRIPT_TEXT)[1]

const GNU_TAR = /GNU tar/.test(spawnSync('tar', ['--version'], { encoding: 'utf8' }).stdout || '')
const FIXED_MTIME = Date.UTC(2026, 0, 1) / 1000

const tmp = () => mkdtempSync(join(tmpdir(), 'tb-cut-'))
const sha = (buf) => createHash('sha256').update(buf).digest('hex')
const put = (root, rel, body, mode) => {
  const p = join(root, rel)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, body)
  if (mode) chmodSync(p, mode)
}
const git = (d, ...args) => execFileSync('git', ['-C', d, ...args], { encoding: 'utf8' }).trim()

// A name longer than the 100 bytes a classic tar header holds, like the vendored
// font files in the real tree.
const LONG = `dashboard/vendor/fonts/${'f'.repeat(96)}.woff2`

// A repository with the layout the script needs: itself, an exclude list, a
// README carrying the paragraph it rewrites, things to exclude, and clone paths
// under the private name.
function repo(extra = {}) {
  const d = tmp()
  git(d, 'init', '-q')
  git(d, 'config', 'user.email', 't@t')
  git(d, 'config', 'user.name', 't')
  git(d, 'config', 'commit.gpgsign', 'false')
  put(d, 'release/make-public-bundle.sh', SCRIPT_TEXT, 0o755)
  put(d, 'release/EXCLUDE.txt', [
    '# Agent instructions: they import a private file.',
    'CLAUDE.md',
    '',
    '# Internal plans.',
    'docs/superpowers/',
    'dashboard/mockup.html',
    '',
  ].join('\n'))
  put(d, 'README.md', `# Tokenburn\n\n${OLD_PAREN}\n\n    git clone https://github.com/${OWNER}/${PRIVATE}\n    cd ${PRIVATE}/local\n`)
  put(d, 'docs/QUICKSTART.md', `Clone it:\n\n    git clone https://github.com/${OWNER}/${PRIVATE} a-test-clone\n`)
  // Excluded, so what it says must never reach the scan.
  put(d, 'CLAUDE.md', `${'@~/' + '.agents/'}constitution.md\n`)
  put(d, 'docs/superpowers/plan.md', `run it from ${'/Users/' + OWNER + '/'}somewhere\n`)
  put(d, 'dashboard/mockup.html', '<!doctype html>\n')
  put(d, 'dashboard/index.html', '<!doctype html>\n')
  put(d, LONG, 'not really a font\n')
  put(d, 'local/src/server.mjs', '// store\n')
  put(d, 'local/run.sh', '#!/bin/sh\nexit 0\n', 0o755)
  // Home-directory paths that belong to nobody: fixtures use these and the scan
  // must leave them alone.
  put(d, 'local/test/paths.test.mjs', "const a = '/Users/some one/x'\nconst b = '/Users/x/y'\n")
  for (const [k, v] of Object.entries(extra)) put(d, k, v)
  git(d, 'add', '-A')
  git(d, 'commit', '-qm', 'a release candidate')
  return d
}

const cut = (d, out, { env = {}, pre = '' } = {}) => spawnSync(
  'bash', ['-c', `${pre}exec bash "$0" HEAD "$1"`, join(d, 'release/make-public-bundle.sh'), out],
  { encoding: 'utf8', env: { ...process.env, ...env } })

function cutOk(d, opts) {
  const out = tmp()
  const r = cut(d, out, opts)
  assert.equal(r.status, 0, `the cut failed:\n${r.stdout}\n${r.stderr}`)
  const full = git(d, 'rev-parse', 'HEAD')
  const short = git(d, 'rev-parse', '--short', 'HEAD')
  const stage = join(out, `${PUBLIC}-${short}`)
  const tarball = join(out, `${PUBLIC}-${short}.tar.gz`)
  return { out, r, full, stage, tarball, digest: sha(readFileSync(join(stage, 'MANIFEST.sha256'))) }
}

const walk = (root, rel = '.') => readdirSync(join(root, rel), { withFileTypes: true }).flatMap((e) => {
  const p = `${rel}/${e.name}`
  return e.isDirectory() ? walk(root, p) : [p]
})

// Enough of the tar format to list what an archive holds and who it says owns it.
function members(tgz) {
  const buf = gunzipSync(readFileSync(tgz))
  const found = []
  let longName = null
  for (let o = 0; o + 512 <= buf.length;) {
    const h = buf.subarray(o, o + 512)
    if (h.every((b) => b === 0)) break
    const str = (at, len) => {
      const f = h.subarray(at, at + len)
      const end = f.indexOf(0)
      return f.subarray(0, end < 0 ? len : end).toString('utf8')
    }
    const oct = (at, len) => parseInt(str(at, len).trim() || '0', 8)
    const size = oct(124, 12)
    const type = String.fromCharCode(h[156] || 48)
    const body = buf.subarray(o + 512, o + 512 + size)
    o += 512 + Math.ceil(size / 512) * 512
    if (type === 'L') { longName = body.toString('utf8').replace(/\0+$/, ''); continue }
    if (type === 'x') { longName = /\d+ path=([^\n]*)\n/.exec(body.toString('utf8'))?.[1] ?? null; continue }
    if (type === 'g') continue
    const prefix = str(257, 6) === 'ustar' && h[262] === 0 ? str(345, 155) : ''
    // GNU tar writes a directory's name with a trailing slash; BSD tar does not.
    const name = (longName ?? (prefix ? `${prefix}/` : '') + str(0, 100)).replace(/\/$/, '')
    longName = null
    found.push({ name, type, mode: oct(100, 8), uid: oct(108, 8), gid: oct(116, 8), mtime: oct(136, 12), body })
  }
  return found
}

test('the cut succeeds on this machine and reaches the scan', () => {
  const { r } = cutOk(repo())
  assert.match(r.stdout, /scanning the payload for private references/)
  assert.ok(!/LEAK/.test(r.stdout), r.stdout)
  assert.match(r.stdout, /clean: no private constitution import/)
  assert.match(r.stdout, /Nothing has been published/)
})

test('excluded paths are gone and the clone path carries the public name', () => {
  const { stage, r } = cutOk(repo())
  for (const gone of ['CLAUDE.md', 'docs/superpowers', 'dashboard/mockup.html']) {
    assert.ok(!existsSync(join(stage, gone)), `${gone} must not ship`)
  }
  assert.ok(existsSync(join(stage, 'dashboard/index.html')), 'its neighbour still ships')
  assert.match(r.stdout, /CLAUDE\.md\s+1 file\(s\)/)
  const readme = readFileSync(join(stage, 'README.md'), 'utf8')
  assert.ok(readme.includes(NEW_PAREN) && !readme.includes(OLD_PAREN), 'the README paragraph is swapped')
  assert.ok(readme.includes(`github.com/${OWNER}/${PUBLIC}\n`) && readme.includes(`cd ${PUBLIC}/local`))
  assert.ok(readFileSync(join(stage, 'docs/QUICKSTART.md'), 'utf8').includes(`${OWNER}/${PUBLIC} a-test-clone`))
})

test('SOURCE-REVISION names the full revision', () => {
  const { stage, full } = cutOk(repo())
  assert.equal(readFileSync(join(stage, 'SOURCE-REVISION'), 'utf8'),
    `Tokenburn public source payload\nsource revision: ${full}\n`)
})

test('the manifest lists every file, in byte order, with the digest it really has', () => {
  const { stage } = cutOk(repo())
  const lines = readFileSync(join(stage, 'MANIFEST.sha256'), 'utf8').trimEnd().split('\n')
  const listed = lines.map((l) => {
    const m = /^([0-9a-f]{64}) {2}(\.\/.+)$/.exec(l)
    assert.ok(m, `not "<hex>  ./path": ${l}`)
    return { digest: m[1], path: m[2] }
  })
  const onDisk = walk(stage).filter((p) => p !== './MANIFEST.sha256')
  const byteOrder = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))
  assert.deepEqual(listed.map((l) => l.path), [...onDisk].sort(byteOrder))
  for (const { digest, path } of listed) {
    assert.equal(sha(readFileSync(join(stage, path))), digest, `${path} does not match the manifest`)
  }
})

test('two cuts of one revision agree: same manifest digest, byte-identical tarballs', () => {
  const d = repo()
  const a = cutOk(d)
  const b = cutOk(d)
  assert.notEqual(a.out, b.out)
  assert.equal(a.digest, b.digest)
  assert.match(a.r.stdout, new RegExp(`digest\\s+${a.digest}`))
  assert.equal(sha(readFileSync(a.tarball)), sha(readFileSync(b.tarball)), 'the two tarballs differ')
})

test('the tarball holds the payload, owned by nobody in particular', () => {
  const { stage, tarball } = cutOk(repo())
  const all = members(tarball)
  const files = all.filter((m) => m.type === '0')
  assert.deepEqual([...new Set(files.map((m) => m.name))].sort(), walk(stage).sort())
  for (const m of files) {
    assert.equal(sha(m.body), sha(readFileSync(join(stage, m.name))), `${m.name} differs inside the tarball`)
  }
  for (const m of all) assert.deepEqual([m.uid, m.gid], [0, 0], `${m.name} carries an owner`)
})

// What the GNU branch adds on top: one entry per member, in sorted order, with
// times and modes that do not depend on the machine. The macOS branch is left
// exactly as it shipped, so these are not asserted there.
const gnuOnly = GNU_TAR ? {} : { skip: 'this machine has BSD tar; the macOS tarball is deliberately unchanged' }

test('GNU tar: one entry per member, sorted, with a fixed time and plain modes', gnuOnly, () => {
  const { tarball } = cutOk(repo())
  const all = members(tarball)
  const names = all.map((m) => m.name)
  assert.equal(new Set(names).size, names.length, 'a member is stored twice')
  const byteOrder = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))
  assert.deepEqual(names, [...names].sort(byteOrder))
  for (const m of all) assert.equal(m.mtime, FIXED_MTIME, `${m.name} carries a real timestamp`)
  const mode = Object.fromEntries(all.map((m) => [m.name, m.mode & 0o777]))
  assert.equal(mode['./README.md'], 0o644)
  assert.equal(mode['./local/run.sh'], 0o755)
  assert.equal(mode['./local'], 0o755)
})

test('GNU tar: the tarball does not depend on the time zone or the umask of whoever cuts it', gnuOnly, () => {
  const d = repo()
  const a = cutOk(d, { env: { TZ: 'UTC' }, pre: 'umask 022; ' })
  const b = cutOk(d, { env: { TZ: 'Asia/Tokyo' }, pre: 'umask 077; ' })
  assert.equal(a.digest, b.digest)
  assert.equal(sha(readFileSync(a.tarball)), sha(readFileSync(b.tarball)))
})

// shasum is a Perl script that a minimal Linux does not have; sha256sum is
// coreutils and macOS does not have it. The manifest must come out the same
// from either, or the digest stops meaning the same thing on two machines.
const which = (tool, path = process.env.PATH) => spawnSync(
  'bash', ['-c', 'command -v "$0"', tool], { encoding: 'utf8', env: { ...process.env, PATH: path } }).stdout.trim()

// The same PATH with one tool taken out of it: every directory that holds the
// tool is swapped for a directory of links to everything else in it.
function pathWithout(tool) {
  return process.env.PATH.split(delimiter).filter(Boolean).map((dir) => {
    if (!existsSync(join(dir, tool))) return dir
    const shadow = tmp()
    for (const name of readdirSync(dir)) if (name !== tool) symlinkSync(join(dir, name), join(shadow, name))
    return shadow
  }).join(delimiter)
}

test('without shasum the manifest is the same one, made with sha256sum',
  which('sha256sum') ? {} : { skip: 'needs sha256sum, which this machine does not have' }, () => {
    const d = repo()
    const withShasum = cutOk(d)
    const PATH = pathWithout('shasum')
    assert.equal(which('shasum', PATH), '', 'shasum is still reachable')
    const without = cutOk(d, { env: { PATH } })
    assert.equal(without.digest, withShasum.digest)
    assert.equal(readFileSync(join(without.stage, 'MANIFEST.sha256'), 'utf8'),
      readFileSync(join(withShasum.stage, 'MANIFEST.sha256'), 'utf8'))
  })

function refused(extra) {
  const r = cut(repo(extra), tmp())
  assert.notEqual(r.status, 0, `it should have refused:\n${r.stdout}`)
  assert.match(r.stderr, /REFUSING: payload carries private references/)
  return r.stdout
}

test('a committed private constitution import is a LEAK and the cut exits non-zero', () => {
  const out = refused({ 'docs/NOTES.md': `see ${'@~/' + '.agents/'}constitution.md\n` })
  assert.match(out, /LEAK: no private constitution import/)
  assert.match(out, /docs\/NOTES\.md:1:/)
})

test("a path under the cutting user's own home directory is a LEAK", () => {
  const out = refused({ 'docs/NOTES.md': `it lives in ${'/Users/' + userInfo().username + '/'}src\n` })
  assert.match(out, /LEAK: no absolute home-directory paths/)
})

// The scan used to look only for the home directory of whoever ran the cut. Run
// by anyone else (root in a container, say) it could not see the path that
// actually leaks: the repository owner's.
test("the owner's home directory is a LEAK whoever runs the cut", () => {
  const out = refused({ 'docs/NOTES.md': `it lives in ${'/Users/' + OWNER + '/'}src\n` })
  assert.match(out, /LEAK: no path under the owner's home directory/)
  assert.match(out, /docs\/NOTES\.md:1:/)
})

test('a link into an excluded path is a LEAK', () => {
  const out = refused({ 'docs/NOTES.md': `read [the plan](${'docs/' + 'superpowers/'}plan.md)\n` })
  assert.match(out, /LEAK: no link into excluded docs\/superpowers\//)
})

test('a dirty working tree is refused before anything is written', () => {
  const d = repo()
  writeFileSync(join(d, 'README.md'), '# edited and not committed\n')
  const out = tmp()
  const r = cut(d, out)
  assert.equal(r.status, 1)
  assert.match(r.stderr, /working tree is dirty/)
  assert.deepEqual(readdirSync(out), [], 'nothing was written')
})
