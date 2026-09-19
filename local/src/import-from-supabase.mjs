// One-time cutover: copy a hosted Supabase project into the local store.
//
//   node local/src/import-from-supabase.mjs [--dry-run]
//
// Reads the hosted project from helper/local-config.json (url, anonKey, email)
// with the password from the macOS Keychain — the same credentials the helper
// already uses. Reads over PostgREST as the signed-in user, so RLS scopes it to
// your own rows and no service key is involved.
//
// Two things are remapped and nothing else:
//   user_id     -> the local store's constant user (there is no auth locally)
//   catalog_id  -> the LOCAL tool_catalog row with the same slug, because the
//                  local catalog was seeded independently and its ids differ
// Every other UUID is preserved, so foreign keys line up without a translation
// table as long as the tables are imported parent-first.
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { openDb } from './db.mjs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..')
const LOCAL_USER = '00000000-0000-4000-8000-000000000001'

// Writes go straight to the store, not through the HTTP API. A bulk load has to
// run with session_replication_role = 'replica', which suppresses user triggers
// and FK checks for the duration — otherwise migration 38's AFTER INSERT trigger
// opens a period for every imported subscription and the real periods arriving
// behind it collide with subscription_periods_one_open. PGlite is
// single-connection, so the local server must be stopped first.
const DRY = process.argv.includes('--dry-run')
const RESET = process.argv.includes('--reset')
const PAGE = 1000
const BATCH = 500

// Parent-first. A table may only appear after everything it references.
const ORDER = [
  'projects',
  'tools',              // -> tool_catalog (remapped by slug)
  'limit_buckets',      // -> tools
  'ingestion_sources',  // -> limit_buckets
  'subscriptions',
  'subscription_tools', // -> subscriptions, tools
  'subscription_periods',
  'tool_settings',      // -> tools
  'readings',           // -> limit_buckets
  'transactions',       // -> limit_buckets, projects
  'outputs',            // -> tools, projects
  'credit_grants',      // -> limit_buckets, subscriptions
  'overage_charges',
  'token_usage',
  'activity',
  'renewal_reviews',    // -> subscriptions
]

// Columns the destination computes for itself and will reject on insert.
const GENERATED = { transactions: ['total_cost'] }

const cfg = JSON.parse(readFileSync(join(REPO, 'helper', 'local-config.json'), 'utf8'))
if (!cfg.url || !cfg.anonKey || !cfg.email) {
  throw new Error('helper/local-config.json needs url, anonKey and email to read the hosted project')
}
// Same precedence the helper uses: env, then the config file, then the Keychain.
function hostedPassword() {
  if (process.env.TOKENTOOL_PASSWORD) return process.env.TOKENTOOL_PASSWORD
  if (cfg.password) return cfg.password
  try {
    return execSync(`security find-generic-password -s "tokenburn-supabase" -a "${cfg.email}" -w`,
      { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim()
  } catch {
    throw new Error(
      'no hosted password: set TOKENTOOL_PASSWORD, add `password` to helper/local-config.json, ' +
      `or store it with:\n  security add-generic-password -s "tokenburn-supabase" -a "${cfg.email}" -w`)
  }
}
const password = hostedPassword()

const auth = await (await fetch(`${cfg.url}/auth/v1/token?grant_type=password`, {
  method: 'POST',
  headers: { apikey: cfg.anonKey, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: cfg.email, password }),
})).json()
if (!auth.access_token) throw new Error('hosted sign-in failed')
const H = { apikey: cfg.anonKey, Authorization: `Bearer ${auth.access_token}` }

async function readAll(rel) {
  const out = []
  for (let offset = 0; ; offset += PAGE) {
    const res = await fetch(`${cfg.url}/rest/v1/${rel}?select=*&limit=${PAGE}&offset=${offset}`, { headers: H })
    if (!res.ok) {
      if (res.status === 404) return null   // table absent on the hosted side
      throw new Error(`read ${rel}: ${res.status} ${await res.text()}`)
    }
    const page = await res.json()
    out.push(...page)
    if (page.length < PAGE) break
  }
  return out
}

let db
async function localGet(rel, cols = '*') {
  return (await db.query(`select ${cols} from ${rel}`)).rows
}

// count(*), not select id — subscription_tools has a composite primary key and
// no id column at all.
async function localCount(rel) {
  return (await db.query(`select count(*)::int n from ${q(rel)}`)).rows[0].n
}

const q = id => '"' + String(id).replace(/"/g, '""') + '"'

async function localInsert(rel, rows) {
  for (let i = 0; i < rows.length; i += BATCH) {
    const chunk = rows.slice(i, i + BATCH)
    const cols = [...new Set(chunk.flatMap(Object.keys))]
    const bind = []
    const values = chunk.map(r =>
      '(' + cols.map(c => (r[c] === undefined ? 'default' : `$${bind.push(r[c] ?? null)}`)).join(',') + ')'
    ).join(',')
    await db.query(`insert into ${q(rel)} (${cols.map(q).join(',')}) values ${values}`, bind)
  }
}

// --- optional reset ---------------------------------------------------------
// Clears imported/user rows only; the catalog (reference data) is left alone.
// Ordered so every child goes before its parent, EXCEPT subscription_periods:
// its keep-last guard refuses a bare delete, so subscriptions goes first and the
// cascade takes the periods with it.
const RESET_ORDER = [
  'renewal_reviews', 'activity', 'token_usage', 'overage_charges', 'credit_grants',
  'outputs', 'transactions', 'readings', 'tool_settings', 'subscription_tools',
  'subscriptions', 'subscription_periods', 'ingestion_sources', 'limit_buckets',
  'tools', 'projects',
]

;({ db } = await openDb())
await db.exec("set session_replication_role = 'replica';")

if (RESET && !DRY) {
  console.log('resetting local user data (catalog preserved)...')
  for (const rel of RESET_ORDER) {
    await db.query(`delete from ${q(rel)} where user_id = $1`, [LOCAL_USER])
  }
  console.log(`  cleared. readings now ${await localCount('readings')}\n`)
}

// --- catalog id translation -------------------------------------------------
const hostedCatalog = await readAll('tool_catalog') || []
const localCatalog = await localGet('tool_catalog', 'id,slug')
const localBySlug = new Map(localCatalog.map(c => [c.slug, c.id]))
const catalogMap = new Map()
const unmatched = []
for (const c of hostedCatalog) {
  const local = localBySlug.get(c.slug)
  if (local) catalogMap.set(c.id, local)
  else unmatched.push(c.slug)
}
console.log(`catalog: ${catalogMap.size}/${hostedCatalog.length} hosted presets matched a local slug`)
if (unmatched.length) console.log(`  no local preset for: ${unmatched.join(', ')} — tools using them will be skipped`)

function remap(rel, row) {
  const r = { ...row }
  for (const c of GENERATED[rel] || []) delete r[c]
  if ('user_id' in r) r.user_id = LOCAL_USER
  if (rel === 'tools' && r.catalog_id != null) {
    const mapped = catalogMap.get(r.catalog_id)
    if (!mapped) return null      // its preset does not exist locally
    r.catalog_id = mapped
  }
  return r
}

// --- copy -------------------------------------------------------------------
console.log(DRY ? '\n-- DRY RUN: nothing will be written --\n' : '')
const skippedTools = new Set()
const summary = []

for (const rel of ORDER) {
  const rows = await readAll(rel)
  if (rows === null) { summary.push([rel, 'absent on hosted', 0]); continue }
  if (!rows.length) { summary.push([rel, 'empty', 0]); continue }

  let mapped = rows.map(r => remap(rel, r))
  if (rel === 'tools') {
    rows.forEach((r, i) => { if (mapped[i] === null) skippedTools.add(r.id) })
  }
  mapped = mapped.filter(Boolean)

  // Drop anything whose parent tool was skipped, so an FK never dangles.
  if (skippedTools.size) {
    const before = mapped.length
    mapped = mapped.filter(r => !(r.tool_id != null && skippedTools.has(r.tool_id)))
    if (mapped.length !== before) console.log(`  ${rel}: dropped ${before - mapped.length} row(s) belonging to a skipped tool`)
  }

  const existing = await localCount(rel)
  if (!DRY) await localInsert(rel, mapped)
  summary.push([rel, existing ? `${existing} already present` : 'ok', mapped.length])
  console.log(`  ${rel.padEnd(22)} ${String(mapped.length).padStart(6)} rows`)
}

// --- migration 38's backfill, for subscriptions arriving without periods -----
if (!DRY) {
  const subs = await localGet('subscriptions', 'id,label,catalog_plan_id,price,currency,cadence,seats,seat_price,billing_anchor')
  const periods = await localGet('subscription_periods', 'subscription_id')
  const have = new Set(periods.map(p => p.subscription_id))
  const missing = subs.filter(s => !have.has(s.id))
  if (missing.length) {
    await localInsert('subscription_periods', missing.map(s => ({
      subscription_id: s.id, label: s.label, catalog_plan_id: s.catalog_plan_id,
      price: s.price, currency: s.currency, cadence: s.cadence, seats: s.seats,
      seat_price: s.seat_price,
      started_on: s.billing_anchor || new Date().toISOString().slice(0, 10),
      reason: 'initial', user_id: LOCAL_USER,
    })))
    console.log(`\nbackfilled ${missing.length} subscription_periods row(s) — hosted predates migration 38,`)
    console.log(`and without these their true cost would read as $0.`)
  } else {
    console.log('\nevery subscription already has a period — no backfill needed')
  }
}

console.log('\n' + '='.repeat(56))
for (const [rel, note, n] of summary) console.log(`  ${rel.padEnd(22)}${String(n).padStart(7)}  ${note}`)
console.log('='.repeat(56))

await db.exec("set session_replication_role = 'origin';")
await db.close()
console.log('\nstore closed. Restart the local server (or launch Tokenburn.app) to use it.')
