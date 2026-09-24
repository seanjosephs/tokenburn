// Apply a .sql file to the local store.
//
// The store has no psql: it is Postgres compiled to WebAssembly, reachable only
// through this process. This is the way to run the demo stack, a one-off fix, or
// anything else the PostgREST subset cannot express.
//
// The store must be STOPPED — PGlite holds one connection to the directory.
//
//   node local/src/run-sql.mjs supabase/examples/demo-stack.sql
//
// Honors TOKENBURN_DATA_DIR and TOKENBURN_PORT, same as the server.
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { openDb, defaultDataDir } from './db.mjs'
import { readLock, sameDataDir } from './store-lock.mjs'

const PORT = Number(process.env.TOKENBURN_PORT || 6601)
const file = process.argv[2]

if (!file) {
  console.error('usage: node local/src/run-sql.mjs <file.sql>')
  process.exit(2)
}
const path = resolve(file)
if (!existsSync(path)) {
  console.error(`no such file: ${path}`)
  process.exit(1)
}

// Refuse only when THIS directory is already open. Refusing on "something
// answers on PORT" meant a machine with Tokenburn running could not apply a
// file to any other store, including a scratch one.
const target = defaultDataDir()
const lock = readLock(target)
if (lock) {
  console.error(`the store at ${target} is open${lock.port ? ` (serving port ${lock.port})` : ''}.`)
  console.error('Quit Tokenburn (or stop that server) and run this again.')
  process.exit(1)
}
try {
  const res = await fetch(`http://127.0.0.1:${PORT}/healthz`, { signal: AbortSignal.timeout(1500) })
  if (res.ok) {
    const { dataDir } = await res.json()
    if (sameDataDir(dataDir, target)) {
      console.error(`the store at ${dataDir} is running on port ${PORT}.`)
      console.error('Quit Tokenburn (or stop the server) and run this again.')
      process.exit(1)
    }
  }
} catch { /* nothing listening: the store is ours to open */ }

const { db, dataDir } = await openDb()
try {
  await db.exec(readFileSync(path, 'utf8'))
  console.log(`applied ${path}`)
  console.log(`     to ${dataDir}`)
} catch (e) {
  // The file's own `begin;`/`commit;` bound the work, so a failure here left
  // nothing behind.
  console.error(`failed: ${e.message}`)
  await db.close()
  process.exit(1)
}

// Closing matters: PGlite's runtime keeps the event loop alive, so without this
// the command does its work, prints, and then simply never returns.
await db.close()
