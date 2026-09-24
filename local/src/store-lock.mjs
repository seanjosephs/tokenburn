// Who is holding a store directory, and on which port.
//
// The guard these tools need is about a DIRECTORY — "is the store I am about to
// open already open?" — and the only thing that could answer was a fixed port.
// So `backup.mjs` and `run-sql.mjs` refused whenever anything at all answered on
// 6601, whatever directory it held and whatever directory they had been pointed
// at. On a machine with Tokenburn open, neither could touch a second store, and
// two sections of release/EVIDENCE.md could not be reproduced at all.
//
// PGlite's own postmaster.pid cannot help: it is written by Postgres compiled to
// WebAssembly and reports the pid as -42 and the directory as /pglite/data. Both
// are fictions of the sandbox, true of every store on the machine.
//
// So the store writes its own lock, naming the host pid and the port it answers
// on. A stale file is not a held store: the pid is checked for life before the
// lock is believed, which is what makes a crashed store recoverable without a
// flag or a manual delete.
import { readFileSync, writeFileSync, rmSync, existsSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const lockPath = (dataDir) => join(dataDir, '.tokenburn-lock')

// Two paths name the same store when they resolve to the same directory.
// realpath matters on macOS, where /tmp is a symlink to /private/tmp: a scratch
// store's directory comes back spelled differently depending on who reports it.
const canonical = (p) => {
  if (!p) return null
  try { return realpathSync(p) } catch { return resolve(p) }
}
export const sameDataDir = (a, b) => {
  const [x, y] = [canonical(a), canonical(b)]
  return x != null && y != null && x === y
}

export function writeLock(dataDir, port, pid = process.pid) {
  try {
    writeFileSync(lockPath(dataDir), JSON.stringify({ pid, port, at: new Date().toISOString() }))
    return true
  } catch { return false }
}

export function clearLock(dataDir) {
  try { rmSync(lockPath(dataDir), { force: true }); return true } catch { return false }
}

const alive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false
  // Signal 0 tests for existence without delivering anything.
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
}

// The lock on this directory, or null when there is none, it is unreadable, or
// the process that wrote it is gone.
export function readLock(dataDir, isAlive = alive) {
  const p = lockPath(dataDir)
  if (!existsSync(p)) return null
  let rec
  try { rec = JSON.parse(readFileSync(p, 'utf8')) } catch { return null }
  if (!rec || typeof rec !== 'object') return null
  return isAlive(rec.pid) ? { pid: rec.pid, port: rec.port ?? null, at: rec.at ?? null } : null
}
