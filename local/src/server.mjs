// Tokenburn local API: the store's HTTP face on 127.0.0.1, and the dashboard's
// origin. Speaks the PostgREST subset the dashboard, helper and extension emit
// (local/src/postgrest.mjs). Binds to loopback only.
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, extname, normalize, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openDb } from './db.mjs'
import { publishUserFiles } from './user-files.mjs'
import { originAllowed, hostAllowed } from './origin.mjs'
import { writeLock, clearLock } from './store-lock.mjs'
import { helperJobStatus } from './helper-job.mjs'
import { createHelperRunner } from './helper-run.mjs'
import { Schema, buildGet, buildInsert, buildPatch, buildDelete, buildRpc } from './postgrest.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
// TT-075: the bundled app serves its own baked-in copy of dashboard/, so repo
// edits are invisible until a full rebuild. TOKENBURN_DASHBOARD points the server
// at a checkout's dashboard/ instead, so a card or CSS change can be exercised
// against the real store without rebuilding the app. Defaults to the sibling dir.
const DASHBOARD = process.env.TOKENBURN_DASHBOARD || join(HERE, '..', '..', 'dashboard')
const PORT = Number(process.env.TOKENBURN_PORT || 5432 + 1169) // 6601

// The helper this store runs for POST /helper/discover and /helper/run: the
// sibling of local/, as /healthz reports it. Two overrides exist for the tests
// alone (local/test/helper-endpoints.test.mjs) and are read once, at start, from
// this process's own environment, never from a request: TOKENBURN_HELPER_ENTRY
// names a stand-in script to run in the helper's place, and
// TOKENBURN_HELPER_TIMEOUT_MS shortens the 60 second limit.
const helper = createHelperRunner({
  entry: process.env.TOKENBURN_HELPER_ENTRY || join(HERE, '..', '..', 'helper', 'src', 'index.mjs'),
  storeUrl: `http://127.0.0.1:${PORT}`,
  timeoutMs: Number(process.env.TOKENBURN_HELPER_TIMEOUT_MS) || undefined,
})

const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.mjs':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.json':'application/json', '.svg':'image/svg+xml', '.png':'image/png',
  '.webp':'image/webp', '.ico':'image/x-icon', '.woff2':'font/woff2' }

// PostgREST returns a DATE column as a bare 'YYYY-MM-DD' string. PGlite parses
// oid 1082 into a JS Date, which JSON.stringify then emits as a full ISO
// timestamp — so `billing_anchor.split('-')` yields NaN in client code written
// against PostgREST, and the dashboard died on `Invalid time value`.
// Overriding the parser for 1082 hands back Postgres's own text, unchanged.
const DATE_OID = 1082
const PARSERS = { parsers: { [DATE_OID]: (v) => v } }
const query = (sql, bind) => db.query(sql, bind, PARSERS)

// PGlite is single-connection: serialize so concurrent HTTP requests cannot interleave.
let chain = Promise.resolve()
const serial = fn => (chain = chain.then(fn, fn))

// Timed because a start that once took 37s on a slow login left nothing behind
// to say where the time went (TT-097).
const openStarted = performance.now()
const { db, migrationsRun, dataDir } = await openDb()
const openSeconds = ((performance.now() - openStarted) / 1000).toFixed(1)
// Say which host process holds this directory, and where to reach it. The tools
// that must not open a store twice (backup.mjs, run-sql.mjs) read this instead
// of assuming the only store on the machine is the one on 6601.
// From here until the graceful shutdown at the bottom of this file is in place,
// the process awaits the schema with a lock on disk. A SIGINT or SIGTERM in that
// gap would otherwise take Node's default action: end at once, with no 'exit'
// event, leaving the lock behind for a process that is gone. Nothing is serving
// yet, so there is nothing to close: exit, and let 'exit' clear the lock. Once
// the server is up this handler stands aside for the graceful one.
let serving = false
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { if (!serving) process.exit(0) })
}
writeLock(dataDir, PORT)
// 'exit' only. The first draft also registered SIGINT/SIGTERM handlers here, and
// because they were registered first they ran before the graceful shutdown lower
// in this file — calling process.exit(0) immediately, so server.close() never
// got its chance. Every path that ends this process normally reaches 'exit',
// including those handlers, so this is enough and shadows nothing.
process.on('exit', () => clearLock(dataDir))
// Once per start, not per request: inside the app this copies the extension out.
const userFiles = publishUserFiles(join(HERE, '..', '..'))
const schema = await Schema.load(db)

// Access-Control-Allow-Origin is set per request, in the handler, to the one
// origin that asked and was allowed (origin.mjs). Never '*': with no auth, that
// let any page in the browser read and rewrite the store.
function cors(res) {
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'content-type,prefer')
}
const json = (res, code, body) => {
  cors(res); res.writeHead(code, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}
async function readBody(req) {
  const chunks = []
  for await (const c of req) chunks.push(c)
  if (!chunks.length) return undefined
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { return undefined }
}

async function serveStatic(req, res, urlPath) {
  const rel = normalize(decodeURIComponent(urlPath)).replace(/^(\.\.[/\\])+/, '')
  let file = join(DASHBOARD, rel === '/' ? 'index.html' : rel)
  try {
    const s = await stat(file)
    if (s.isDirectory()) file = join(file, 'index.html')
  } catch { cors(res); res.writeHead(404); return res.end('not found') }
  try {
    const buf = await readFile(file)
    cors(res)
    res.writeHead(200, {
      'Content-Type': MIME[extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    })
    res.end(buf)
  } catch { cors(res); res.writeHead(404); res.end('not found') }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`)
  const path = url.pathname

  const origin = req.headers.origin
  if (!hostAllowed(req.headers.host, PORT) || !originAllowed(origin, PORT)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' })
    return res.end('Tokenburn only answers its own dashboard, its extension and programs on this machine.')
  }
  if (origin) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin') }

  if (req.method === 'OPTIONS') { cors(res); res.writeHead(204); return res.end() }

  if (path === '/healthz') {
    // helperDir lets the dashboard hand you a command you can actually run,
    // rather than a path you have to work out. It resolves the same way the
    // dashboard does — a sibling of local/ — so it is right in a checkout and
    // right inside the .app bundle, which preserves that shape on purpose.
    // Report the directory only when the script the guide tells you to run is
    // actually in it. The bundle has a helper/ (src + manifest) but did not
    // carry schedule/ until this was caught, so an existsSync on the directory
    // alone handed out a command that could not run.
    const helperDir = join(HERE, '..', '..', 'helper')
    // Not from a mounted disk image. install.sh bakes its own absolute path
    // into the LaunchAgent, so a command copied while running off the DMG
    // would schedule /Volumes/Tokenburn/... and break the moment it ejects.
    const fromDiskImage = helperDir.startsWith('/Volumes/')
    const helperRunnable = !fromDiskImage && existsSync(join(helperDir, 'schedule', 'install.sh'))
    // Installed means launchd has a job whose node and script both still exist;
    // helperProblem names the missing one otherwise (see helper-job.mjs).
    const helperJob = helperJobStatus()
    return json(res, 200, {
      ok: true, engine: 'pglite', dataDir, migrationsRun,
      helperDir: helperRunnable ? helperDir : null,
      helperFromDiskImage: fromDiskImage,
      helperInstalled: helperJob.installed,
      helperProblem: helperJob.problem,
      // Where Chrome's Load unpacked should be pointed, and where the helper
      // reads its config. Both are outside the app bundle on an install.
      extensionDir: userFiles.extensionDir,
      helperConfigPath: userFiles.helperConfigPath,
      helperConfigExample: userFiles.helperConfigExample,
    })
  }

  // ---- helper -----------------------------------------------------------
  // "Find my tools" and "read everything now". The request body and the query
  // string are never read, so nothing a caller sends reaches the helper's
  // command line (helper-run.mjs). The origin gate above has already run.
  if (path === '/helper/discover' || path === '/helper/run') {
    req.resume()
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST')
      return json(res, 405, { message: 'This runs the helper, so it takes POST only.' })
    }
    const r = await (path === '/helper/run' ? helper.run() : helper.discover())
    return json(res, r.status, r.body)
  }

  // ---- data -------------------------------------------------------------
  if (path.startsWith('/rest/v1/')) {
    const tail = path.slice('/rest/v1/'.length)
    const prefer = String(req.headers.prefer || '')
    const returning = prefer.includes('return=representation')

    try {
      if (tail.startsWith('rpc/')) {
        if (req.method !== 'POST') return json(res, 405, { message: 'rpc requires POST' })
        const fn = tail.slice(4)
        const args = (await readBody(req)) || {}
        const { sql, bind } = await buildRpc(db, fn, args)
        const r = await serial(() => query(sql, bind))
        // A single-column scalar function returns its bare value, as PostgREST does.
        const rows = r.rows
        if (rows.length === 1 && Object.keys(rows[0]).length === 1) {
          return json(res, 200, Object.values(rows[0])[0])
        }
        return json(res, 200, rows)
      }

      const rel = tail
      const p = url.searchParams

      if (req.method === 'GET') {
        const { sql, bind } = buildGet(schema, rel, p)
        const r = await serial(() => query(sql, bind))
        return json(res, 200, r.rows)
      }
      if (req.method === 'POST') {
        const body = await readBody(req)
        const built = buildInsert(schema, rel, body, {
          onConflict: p.get('on_conflict'),
          merge: prefer.includes('resolution=merge-duplicates'),
          returning,
        })
        if (!built) return json(res, 201, [])
        const r = await serial(() => query(built.sql, built.bind))
        return json(res, 201, returning ? r.rows : [])
      }
      if (req.method === 'PATCH') {
        const body = await readBody(req)
        const { sql, bind } = buildPatch(schema, rel, body, p, { returning })
        const r = await serial(() => query(sql, bind))
        return json(res, 200, returning ? r.rows : [])
      }
      if (req.method === 'DELETE') {
        const { sql, bind } = buildDelete(schema, rel, p, { returning })
        const r = await serial(() => query(sql, bind))
        return json(res, 200, returning ? r.rows : [])
      }
      return json(res, 405, { message: 'method not allowed' })
    } catch (e) {
      const status = e.status || 400
      return json(res, status, { message: String(e.message || e), code: e.code })
    }
  }

  // ---- dashboard --------------------------------------------------------
  return serveStatic(req, res, path)
})

// When the desktop app launches us it passes --exit-with-parent. macOS reparents
// orphans to launchd rather than signalling them, so a crashed or force-quit app
// would otherwise leave this process — and the open data directory — behind
// forever. Opt-in only: a manual run or a LaunchAgent must not self-terminate.
if (process.argv.includes('--exit-with-parent')) {
  const parent = process.ppid
  setInterval(() => {
    if (process.ppid !== parent || process.ppid === 1) {
      console.log('parent exited — shutting the local store down')
      process.exit(0)
    }
  }, 2000).unref()
}

serving = true
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 1000).unref() })
}

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Tokenburn local store  ->  ${dataDir}`)
  if (migrationsRun) console.log(`applied ${migrationsRun} new migration(s)`)
  console.log(`database opened in ${openSeconds}s; listening ${(process.uptime()).toFixed(1)}s after node started`)
  console.log(`API + dashboard        ->  http://127.0.0.1:${PORT}/`)
})
