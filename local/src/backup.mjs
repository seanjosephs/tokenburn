// Tokenburn backup/restore — one file in, one file out.
//
// The store is a Postgres data directory: many files plus a WAL. Copying that
// directory while the store is running, or letting a sync engine copy it
// mid-write, produces something that looks fine and fails on restore. A dump is
// a single tarball written once and closed, so it is safe to put anywhere.
//
// Both directions need the store STOPPED. PGlite holds one connection to the
// directory; a second process opening it is not a supported shape, so this
// refuses to run while the API port answers rather than racing it.
//
// Usage:
//   node local/src/backup.mjs dump    [outfile.tar.gz]
//   node local/src/backup.mjs restore <infile.tar.gz> [--force]
//
// Honors TOKENBURN_DATA_DIR and TOKENBURN_PORT, same as the server.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { readFileSync, writeFileSync, existsSync, readdirSync, renameSync, mkdirSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { defaultDataDir } from './db.mjs'
import { readLock, sameDataDir } from './store-lock.mjs'

const PORT = Number(process.env.TOKENBURN_PORT || 6601)

// A running store owns its directory — and only its own. This used to refuse
// whenever anything answered on PORT, whatever directory that store held, so on
// a machine with Tokenburn open no second store could be dumped or restored at
// all. What matters is whether THIS directory is held.
async function holderOf(dataDir) {
  // The directory's own lock is authoritative and port-independent: a store on
  // any port, started by anyone, records itself there.
  const lock = readLock(dataDir)
  if (lock) return { dataDir, port: lock.port, pid: lock.pid }
  // Older stores, and any that died without clearing, leave nothing behind. Fall
  // back to asking the configured port — but believe it only if it names THIS
  // directory.
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/healthz`, { signal: AbortSignal.timeout(1500) })
    if (!res.ok) return null
    const live = await res.json()
    return sameDataDir(live.dataDir, dataDir) ? { dataDir: live.dataDir, port: PORT, pid: null } : null
  } catch { return null }
}

function stampedName(prefix) {
  const t = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  return `${prefix}-${t}`
}

async function dump(outArg) {
  const dataDir = defaultDataDir()
  if (!existsSync(dataDir)) throw new Error(`no store at ${dataDir}`)
  const out = resolve(outArg || `${stampedName('tokenburn-backup')}.tar.gz`)

  const db = await PGlite.create({ dataDir, extensions: { pgcrypto } })
  try {
    const blob = await db.dumpDataDir('gzip')
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, Buffer.from(await blob.arrayBuffer()))
  } finally {
    await db.close()
  }
  const mb = (readFileSync(out).length / 1048576).toFixed(1)
  console.log(`dumped ${dataDir}`)
  console.log(`     -> ${out}  (${mb} MB)`)
}

async function restore(inArg, force) {
  if (!inArg) throw new Error('restore needs a dump file')
  const src = resolve(inArg)
  if (!existsSync(src)) throw new Error(`no such file: ${src}`)
  const dataDir = defaultDataDir()

  // Never delete a store. An occupied directory is moved aside, so a restore
  // onto the wrong machine is always undoable.
  const occupied = existsSync(dataDir) && readdirSync(dataDir).length > 0
  if (occupied && !force) {
    throw new Error(
      `${dataDir} already holds a store.\n` +
      `Re-run with --force to move it aside first (it is renamed, never deleted).`)
  }
  if (occupied) {
    const aside = `${dataDir}.${stampedName('replaced')}`
    renameSync(dataDir, aside)
    console.log(`moved existing store aside -> ${aside}`)
  }

  const blob = new Blob([readFileSync(src)])
  const db = await PGlite.create({ dataDir, loadDataDir: blob, extensions: { pgcrypto } })
  try {
    const { rows } = await db.query('select count(*)::int as n from tokenburn_schema_version')
    console.log(`restored ${src}`)
    console.log(`      -> ${dataDir}  (${rows[0].n} schema entries)`)
  } finally {
    await db.close()
  }
}

const [cmd, ...rest] = process.argv.slice(2)
const force = rest.includes('--force')
const positional = rest.filter(a => !a.startsWith('--'))

if (cmd !== 'dump' && cmd !== 'restore') {
  console.error('usage: node local/src/backup.mjs dump [outfile.tar.gz]')
  console.error('       node local/src/backup.mjs restore <infile.tar.gz> [--force]')
  process.exit(2)
}

const target = defaultDataDir()
const held = await holderOf(target)
if (held) {
  console.error(`the store at ${target} is open${held.port ? ` (serving port ${held.port})` : ''}.`)
  console.error('Quit Tokenburn (or stop that server) and run this again.')
  process.exit(1)
}

try {
  if (cmd === 'dump') await dump(positional[0])
  else await restore(positional[0], force)
} catch (e) {
  console.error(`${cmd} failed: ${e.message}`)
  process.exit(1)
}
