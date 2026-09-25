import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, existsSync, mkdirSync, symlinkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeLock, clearLock, readLock, lockPath, sameDataDir } from '../src/store-lock.mjs'

const dir = () => mkdtempSync(join(tmpdir(), 'tb-lock-'))

test('a live holder is reported with its port', () => {
  const d = dir()
  writeLock(d, 6699, process.pid)
  const l = readLock(d)
  assert.equal(l.pid, process.pid)
  assert.equal(l.port, 6699)
})

test('a stale lock is not a held store — this is what makes a crash recoverable', () => {
  const d = dir()
  // A pid that cannot be alive. Checked through the injected predicate so the
  // test never depends on which pids the host happens to be using.
  writeLock(d, 6601, 999999)
  assert.equal(readLock(d, () => false), null)
})

test('no lock at all reads as unheld', () => {
  assert.equal(readLock(dir()), null)
})

test('an unreadable or garbage lock is unheld, never a crash', () => {
  const d = dir()
  writeFileSync(lockPath(d), 'not json at all')
  assert.equal(readLock(d), null)
  writeFileSync(lockPath(d), '"a string"')
  assert.equal(readLock(d), null)
})

test('clearing removes the file', () => {
  const d = dir()
  writeLock(d, 6601)
  assert.ok(existsSync(lockPath(d)))
  clearLock(d)
  assert.ok(!existsSync(lockPath(d)))
})

test('sameDataDir sees through symlinks — /tmp is /private/tmp on macOS', () => {
  const base = dir()
  const real = join(base, 'real'); mkdirSync(real)
  const link = join(base, 'link'); symlinkSync(real, link)
  assert.equal(sameDataDir(real, link), true)
  assert.equal(sameDataDir(real, join(base, 'other')), false)
  assert.equal(sameDataDir(null, real), false)
  assert.equal(sameDataDir(real, undefined), false)
})

test('a path that does not exist still compares by its resolved form', () => {
  const d = dir(); rmSync(d, { recursive: true, force: true })
  assert.equal(sameDataDir(d, d), true)
})

// ---- the lock must not outlive the store ---------------------------------
//
// Found by the VM rig, not by review: quitting the app left the lock behind,
// because the app sent SIGKILL and the first draft of the shutdown hook also
// pre-empted the graceful close that was already in server.mjs.

import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, resolve as presolve } from 'node:path'
import { existsSync as exists } from 'node:fs'
import { scratchPort } from './scratch-store.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SERVER = presolve(HERE, '..', 'src', 'server.mjs')

const waitFor = async (pred, ms = 60000, step = 250) => {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (await pred()) return true
    await new Promise(r => setTimeout(r, step))
  }
  return false
}

test('SIGTERM clears the lock; the store does not leave a claim on a directory it released', async () => {
  const d = dir()
  const port = scratchPort()
  const child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, TOKENBURN_PORT: String(port), TOKENBURN_DATA_DIR: d, TOKENBURN_SUPPORT_DIR: d },
    stdio: 'ignore',
  })
  try {
    assert.ok(await waitFor(() => exists(lockPath(d))), 'the store writes its lock on start')
    const held = readLock(d)
    assert.equal(held.pid, child.pid, 'the lock names the HOST pid, not a PGlite fiction')
    assert.equal(held.port, port)

    child.kill('SIGTERM')
    assert.ok(await waitFor(() => !exists(lockPath(d))), 'SIGTERM clears the lock')
  } finally {
    child.kill('SIGKILL')
  }
})
