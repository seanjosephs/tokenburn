// Tests for onboard_custom_subscription (migration 44) [TT-071].
//
// The RPC that lets a tool the catalog has never heard of become a real dial.
// Everything below runs against a real PGlite store with every migration applied
// in filename order plus seed.sql — the same harness true-cost.test.mjs uses, and
// the only place in this repo where the SQL is actually executed rather than
// read. auth.uid() is stubbed to the SAME uid the real store uses
// (local/src/db.mjs LOCAL_USER), so the ownership assertions inside the function
// are exercised, not bypassed.
//
// What these lock down, in the order the design got them wrong first:
//   * three derivation branches, one per pool shape, including the rollover
//     shape that has to reproduce Sean's live Agent Opus row exactly;
//   * an opening reading on the no-clock branch and NONE on the dated ones, so a
//     brand-new grant cannot badge itself USE IT OR LOSE IT against a window it
//     was never measured in;
//   * four readable errors where the schema would otherwise raise a raw
//     constraint violation at a person who typed something reasonable;
//   * the price surviving onto a prepaid wallet (migration 39's 0-is-not-null
//     distinction depends on it);
//   * the legacy onboard_subscription slug path still resolving through the real
//     local dispatcher, which is the whole reason this is a separate function;
//   * the new unique index skipping rather than aborting on a store that already
//     holds duplicate custom names — an unguarded CREATE INDEX there stops the
//     server from booting.
import { test, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildRpc } from '../src/postgrest.mjs'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const MIG = join(REPO, 'supabase', 'migrations')
const UID = '00000000-0000-4000-8000-000000000001'
const MIGRATION_44 = '20260701000044_custom_onboarding.sql'

const migrationFiles = () => readdirSync(MIG).filter(f => f.endsWith('.sql')).sort()

// The auth shim from local/src/db.mjs, verbatim in spirit: there is no auth
// server locally, so auth.uid() is a constant and the roles have to exist for
// the grant/revoke statements the migrations carry.
//
// The owner row is inserted AFTER the migrations, exactly as true-cost.test.mjs
// does it: migration 6 backfills user_id when it finds exactly one auth user,
// and that UPDATE on `transactions` is illegal under PG18's replica-identity
// rule until db.mjs's PG18_FIX runs. Zero users at migration time skips it.
async function newStore(files) {
  const db = await PGlite.create({ extensions: { pgcrypto } })
  await db.exec(`
    set time zone 'UTC';
    create schema if not exists auth;
    create table if not exists auth.users(id uuid primary key, email text);
    create or replace function auth.uid() returns uuid language sql stable
      as $$ select '${UID}'::uuid $$;
    create or replace function auth.role() returns text language sql stable
      as $$ select 'authenticated' $$;
    do $$ begin
      if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
      if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
      if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role; end if;
    end $$;`)
  await apply(db, files)
  await db.query(`insert into auth.users(id,email) values ($1,'t@local') on conflict do nothing`, [UID])
  return db
}

const apply = async (db, files) => {
  for (const f of files) await db.exec(readFileSync(join(MIG, f), 'utf8'))
}

let db
before(async () => {
  db = await newStore(migrationFiles())
  await db.exec(readFileSync(join(REPO, 'supabase', 'seed.sql'), 'utf8'))
})

// Positional so every argument is exercised, including the ones with defaults.
const CALL = `select * from onboard_custom_subscription(
  $1, $2, $3, $4::usage_unit, $5::date, $6, $7, $8::billing_cadence, $9, $10::billing_channel)`

const onboard = async (o = {}) => (await db.query(CALL, [
  o.name, 'provider' in o ? o.provider : 'Acme', o.amount ?? null, o.unit ?? 'credits',
  o.resetDate ?? null, o.rollover ?? false, o.price ?? null,
  o.cadence ?? null, o.planLabel ?? null, o.managedVia ?? 'provider_direct',
])).rows[0]

const bucket = async (id) =>
  (await db.query('select * from limit_buckets where id = $1', [id])).rows[0]

// -----------------------------------------------------------------------------
// 1. The derivation: two answers in, one of three pool shapes out.
// -----------------------------------------------------------------------------
describe('the derivation has exactly three branches', () => {
  test('no reset date -> a prepaid balance with no clock, conserved', async () => {
    const r = await onboard({ name: 'Freepik', provider: 'Freepik', amount: 5000, price: 20 })
    const b = await bucket(r.bucket_id)
    assert.equal(b.kind, 'prepaid_balance')
    assert.equal(b.reset_kind, 'none')
    assert.equal(b.intent, 'conserve')
    assert.equal(b.feed_style, 'snapshot')
    assert.equal(b.rollover, false)
    // bucket_reset_shape (migration 1): reset_kind 'none' requires a null interval.
    assert.equal(b.reset_interval, null)
    assert.equal(b.anchor_at, null)
    // allotment is written on EVERY branch — without it the pool has no
    // denominator and its ring can never be drawn.
    assert.equal(Number(b.allotment), 5000)
  })

  test('a reset date without rollover -> a renewing allotment, use it or lose it', async () => {
    const r = await onboard({ name: 'Whisker', provider: 'Whisker Labs', amount: 300, resetDate: '2026-08-06' })
    const b = await bucket(r.bucket_id)
    assert.equal(b.kind, 'renewing_allotment')
    assert.equal(b.reset_kind, 'fixed')
    assert.equal(b.intent, 'maximize')
    assert.equal(b.rollover, false)
    assert.equal(b.rollover_periods, 0, 'no rollover means the grant is forfeit at cycle end')
    // bucket_reset_shape: 'fixed' requires BOTH an interval and an anchor.
    assert.equal(b.reset_interval, '1 mon')
    assert.notEqual(b.anchor_at, null)
    assert.equal(new Date(b.anchor_at).toISOString().slice(0, 10), '2026-08-06')
    assert.equal(Number(b.allotment), 300)
  })

  test('a reset date WITH rollover -> a pool that refills and accumulates', async () => {
    const r = await onboard({ name: 'Cadence Pool', provider: 'Cadence', amount: 1500, resetDate: '2026-08-06', rollover: true })
    const b = await bucket(r.bucket_id)
    assert.equal(b.kind, 'prepaid_balance')
    assert.equal(b.reset_kind, 'fixed')
    assert.equal(b.intent, 'conserve')
    assert.equal(b.rollover, true)
    assert.equal(b.reset_interval, '1 mon')
    assert.equal(Number(b.allotment), 1500)
  })

  test('a dated grant clock is always monthly, never the billing cadence', async () => {
    // HeyGen Creator bills ANNUALLY and grants MONTHLY: the grant clock and the
    // billing clock are two different clocks. Deriving one from the other puts a
    // wrong window under the pace verdict.
    const r = await onboard({
      name: 'Yearly Biller', provider: 'YB', amount: 600,
      resetDate: '2026-08-06', price: 288, cadence: 'annual' })
    const b = await bucket(r.bucket_id)
    assert.equal(b.reset_interval, '1 mon', 'the grant refills monthly')
    const s = (await db.query('select cadence, billing_anchor from subscriptions where id=$1',
      [r.subscription_id])).rows[0]
    assert.equal(s.cadence, 'annual', 'the charge still bills annually')
    // The reset date is the grant clock. Stamping it onto the charge as a
    // renewal day would be a guess, and migration 33 refuses to guess one.
    assert.equal(s.billing_anchor, null)
  })

  test('the derived cadence follows the branch when the caller supplies none', async () => {
    const prepaid = await onboard({ name: 'No Clock', provider: 'NC', amount: 10 })
    const dated = await onboard({ name: 'Has Clock', provider: 'HC', amount: 10, resetDate: '2026-08-06' })
    const cadenceOf = async (id) =>
      (await db.query('select cadence from subscriptions where id=$1', [id])).rows[0].cadence
    assert.equal(await cadenceOf(prepaid.subscription_id), 'none')
    assert.equal(await cadenceOf(dated.subscription_id), 'monthly')
  })
})

// -----------------------------------------------------------------------------
// 2. The rollover branch has to reproduce a row that already exists.
// -----------------------------------------------------------------------------
describe("the rollover branch reproduces Sean's live Agent Opus pool", () => {
  // Read off the running local store on 2026-08-26 via
  //   curl -s 'http://127.0.0.1:6601/rest/v1/limit_buckets?select=*'
  // Agent Opus · "recurring credits": a grant that refills on a date AND rolls
  // over. It is the shape that made the sixth question necessary — with only
  // "does it reset", it derives as renewing_allotment/maximize and starts
  // nagging about credits that were never at risk.
  const LIVE_AGENT_OPUS = {
    kind: 'prepaid_balance',
    reset_kind: 'fixed',
    reset_interval: '1 mon',
    rollover: true,
    rollover_periods: 1,
    intent: 'conserve',
  }

  test('field for field, against the live row', async () => {
    const r = await onboard({
      name: 'Opus Agent', provider: 'Opus', amount: 1500,
      unit: 'credits', resetDate: '2026-09-06', rollover: true, price: 200 })
    const b = await bucket(r.bucket_id)
    assert.deepEqual({
      kind: b.kind,
      reset_kind: b.reset_kind,
      reset_interval: b.reset_interval,
      rollover: b.rollover,
      rollover_periods: b.rollover_periods,
      intent: b.intent,
    }, LIVE_AGENT_OPUS)
  })
})

// -----------------------------------------------------------------------------
// 3. Readings: the number is a measurement only where it actually is one.
// -----------------------------------------------------------------------------
describe('an opening reading is recorded only where it is true', () => {
  test('the no-clock branch records the typed number as its balance', async () => {
    const r = await onboard({ name: 'Wallet', provider: 'W', amount: 42 })
    const rows = (await db.query(
      'select remaining_amount, via, confidence from readings where bucket_id=$1', [r.bucket_id])).rows
    assert.equal(rows.length, 1)
    assert.equal(Number(rows[0].remaining_amount), 42)
    assert.equal(rows[0].via, 'manual')
    assert.equal(rows[0].confidence, 'manual')
  })

  test('a dated grant records NOTHING, so no pace verdict is fabricated', async () => {
    for (const [name, rollover] of [['Dated Plain', false], ['Dated Rolling', true]]) {
      const r = await onboard({ name, provider: 'D', amount: 500, resetDate: '2026-08-06', rollover })
      const n = (await db.query(
        'select count(*)::int n from readings where bucket_id=$1', [r.bucket_id])).rows[0].n
      assert.equal(n, 0, `${name}: an opening reading would claim 0% used against an already-elapsed window`)
    }
  })

  test('a dated grant reads as no_data in bucket_status, not as 0% used', async () => {
    // The whole point of skipping the opening reading: used_percent stays null,
    // so the maximize alert ladder (migration 41) cannot fire 'underutilized' on
    // a grant that is seconds old.
    const r = await onboard({ name: 'Fresh Grant', provider: 'FG', amount: 900, resetDate: '2026-08-06' })
    const s = (await db.query(
      'select used_percent, remaining, used, alert_level, allotment from bucket_status where bucket_id=$1',
      [r.bucket_id])).rows[0]
    assert.equal(s.used_percent, null)
    assert.equal(s.remaining, null)
    assert.equal(s.used, null)
    assert.equal(s.alert_level, 'no_data')
    assert.equal(Number(s.allotment), 900, 'the pool still knows its own size')
  })

  test('the no-clock branch reads a live balance immediately', async () => {
    const r = await onboard({ name: 'Live Wallet', provider: 'LW', amount: 250 })
    const s = (await db.query(
      'select remaining, used_percent, alert_level, is_stale from bucket_status where bucket_id=$1',
      [r.bucket_id])).rows[0]
    assert.equal(Number(s.remaining), 250)
    assert.equal(Number(s.used_percent), 0)
    assert.notEqual(s.alert_level, 'no_data')
    assert.equal(s.is_stale, false, 'a manual declaration never rots (migration 41)')
  })

  test('no amount means no reading, not a reading of zero', async () => {
    const r = await onboard({ name: 'Unknown Size', provider: 'US' })
    const n = (await db.query(
      'select count(*)::int n from readings where bucket_id=$1', [r.bucket_id])).rows[0].n
    assert.equal(n, 0)
    assert.equal((await bucket(r.bucket_id)).allotment, null)
  })
})

// -----------------------------------------------------------------------------
// 4. Errors a person can read, not constraint violations.
// -----------------------------------------------------------------------------
describe('every reachable failure raises a sentence, not a constraint', () => {
  test('a blank name is refused before anything is written', async () => {
    await assert.rejects(() => onboard({ name: '   ', provider: 'X' }), /a name is required/)
  })

  test('a blank provider is refused instead of hitting NOT NULL three inserts later', async () => {
    // subscriptions.provider is `text not null` (migration 21). Without this
    // guard the user sees: null value in column "provider" violates not-null.
    await assert.rejects(() => onboard({ name: 'Nomad', provider: '  ' }), /a provider is required/)
    await assert.rejects(() => onboard({ name: 'Nomad', provider: null }), /a provider is required/)
  })

  test('a duplicate custom name is refused, case-insensitively', async () => {
    await onboard({ name: 'Doubler', provider: 'D' })
    await assert.rejects(() => onboard({ name: 'doubler', provider: 'D' }),
      /you already have a custom tool called Doubler/)
  })

  test('a name that shadows a catalog tool steers to the picker', async () => {
    // The Settings picker builds its "already have it" set from tools.name, so a
    // custom tool called Cursor silently removes the real Cursor from the grid.
    await assert.rejects(() => onboard({ name: 'cursor', provider: 'Anysphere' }),
      /Cursor is already in the catalog/)
  })

  test('oversized and negative numbers are refused readably', async () => {
    await assert.rejects(() => onboard({ name: 'Neg', provider: 'N', amount: -5 }),
      /the amount cannot be negative/)
    await assert.rejects(() => onboard({ name: 'Huge', provider: 'H', amount: 1e13 }),
      /the amount is too large to store/)
    await assert.rejects(() => onboard({ name: 'NegP', provider: 'N', amount: 1, price: -1 }),
      /the price cannot be negative/)
    await assert.rejects(() => onboard({ name: 'HugeP', provider: 'H', amount: 1, price: 1e11 }),
      /the price is too large to store/)
  })

  test('a refused call writes nothing at all', async () => {
    const before = (await db.query('select count(*)::int n from tools')).rows[0].n
    await assert.rejects(() => onboard({ name: 'Rollback Me', provider: '' }))
    const after = (await db.query('select count(*)::int n from tools')).rows[0].n
    assert.equal(after, before, 'one function body is one transaction')
    const orphan = (await db.query(
      `select count(*)::int n from tools where name = 'Rollback Me'`)).rows[0].n
    assert.equal(orphan, 0)
  })
})

// -----------------------------------------------------------------------------
// 5. The price survives — migration 39's distinction depends on it.
// -----------------------------------------------------------------------------
describe('a prepaid tool never loses the price it was given', () => {
  test('the price lands on the subscription AND on its opening period', async () => {
    // Nulling the price here is what would make a $20 credit pack read as
    // "genuinely free" (Bible #43: 0 = free, null = no history). The price is
    // what the flat-price fallback in app.js falls back TO.
    const r = await onboard({ name: 'Credit Pack', provider: 'CP', amount: 1000, price: 20 })
    const s = (await db.query('select price, cadence, is_override from subscriptions where id=$1',
      [r.subscription_id])).rows[0]
    assert.equal(Number(s.price), 20)
    assert.equal(s.cadence, 'none')
    assert.equal(s.is_override, true, 'a hand-typed price is never a catalog price')
    const p = (await db.query(
      `select price, reason from subscription_periods where subscription_id=$1`,
      [r.subscription_id])).rows
    assert.equal(p.length, 1, 'migration 38 opens the initial period on insert')
    assert.equal(p[0].reason, 'initial')
    assert.equal(Number(p[0].price), 20, 'a null price here is what made True Cost read $0')
  })

  test('a prepaid pool billed on a recurring charge reports a real cost, not 0.00', async () => {
    // With the derived cadence 'none' a wallet contributes 0 to a cost WINDOW by
    // design (migration 38: prepaid money lives in credit_grants and counting it
    // here would bill it twice). The regression this guards is the other one —
    // a dropped price, which makes the window read 0.00 even when the charge
    // really does recur.
    const r = await onboard({
      name: 'Rolling Wallet', provider: 'RW', amount: 1000, price: 20, cadence: 'monthly' })
    const c = (await db.query(
      `select tokenburn_subscription_cost_in_window($1,'2026-08-01'::date,'2026-08-31'::date) c`,
      [r.subscription_id])).rows[0].c
    assert.notEqual(c, null, 'a new subscription always has an opening period')
    assert.notEqual(Number(c), 0, 'a $20/mo charge is not free')
    assert.equal(Number(c), 20)
  })

  test('a dated grant with a price reports that price across the window', async () => {
    const r = await onboard({
      name: 'Priced Grant', provider: 'PG', amount: 500, resetDate: '2026-08-06', price: 49 })
    const c = Number((await db.query(
      `select tokenburn_subscription_cost_in_window($1,'2026-08-01'::date,'2026-08-31'::date) c`,
      [r.subscription_id])).rows[0].c)
    assert.equal(c, 49)
  })
})

// -----------------------------------------------------------------------------
// 6. The tool, the source, and ownership.
// -----------------------------------------------------------------------------
describe('the rows it writes are complete and owned', () => {
  test('a custom tool has no catalog_id and a manual source that declares a keepable cadence', async () => {
    const r = await onboard({ name: 'Complete', provider: 'Comp', amount: 10, planLabel: 'Studio' })
    const t = (await db.query('select * from tools where id=$1', [r.tool_id])).rows[0]
    assert.equal(t.catalog_id, null)
    assert.equal(t.name, 'Complete')
    assert.equal(t.provider, 'Comp')
    assert.equal(t.plan, 'Studio')
    assert.equal(t.user_id, UID)
    const src = (await db.query('select * from ingestion_sources where bucket_id=$1', [r.bucket_id])).rows
    assert.equal(src.length, 1, 'without a source the freshness CTE finds no cadence at all')
    // Both are NOT NULL with no default.
    assert.equal(src[0].method, 'manual')
    assert.equal(src[0].feasibility, 'manual')
    // Migration 30's rule: a declared cadence is a promise the source can keep.
    assert.equal(src[0].cadence_seconds, 86400)
    assert.equal(src[0].user_id, UID)
  })

  test('the plan label defaults to the tool name and the charge is linked as primary', async () => {
    const r = await onboard({ name: 'Unlabelled', provider: 'U', amount: 1 })
    const t = (await db.query('select plan from tools where id=$1', [r.tool_id])).rows[0]
    assert.equal(t.plan, 'Unlabelled')
    const st = (await db.query(
      'select * from subscription_tools where subscription_id=$1', [r.subscription_id])).rows
    assert.equal(st.length, 1)
    assert.equal(st[0].tool_id, r.tool_id)
    assert.equal(st[0].is_primary, true)
    assert.equal(st[0].user_id, UID)
  })

  test('every row it writes carries the calling user', async () => {
    const r = await onboard({ name: 'Owned', provider: 'O', amount: 7 })
    const owners = (await db.query(`
      select (select user_id from tools where id=$1) t,
             (select user_id from limit_buckets where id=$2) b,
             (select user_id from ingestion_sources where bucket_id=$2) i,
             (select user_id from readings where bucket_id=$2) rd,
             (select user_id from subscriptions where id=$3) s`,
      [r.tool_id, r.bucket_id, r.subscription_id])).rows[0]
    assert.deepEqual(owners, { t: UID, b: UID, i: UID, rd: UID, s: UID })
  })

  test('the bucket label matches the vocabulary the catalog already uses', async () => {
    const label = async (o) => (await bucket((await onboard(o)).bucket_id)).label
    assert.equal(await label({ name: 'L1', provider: 'L', amount: 1 }), 'prepaid credits')
    assert.equal(await label({ name: 'L2', provider: 'L', amount: 1, resetDate: '2026-08-06' }), 'monthly credits')
    assert.equal(await label({ name: 'L3', provider: 'L', amount: 1, resetDate: '2026-08-06', rollover: true }), 'recurring credits')
    assert.equal(await label({ name: 'L4', provider: 'L', amount: 1, unit: 'minutes' }), 'prepaid minutes')
  })
})

// -----------------------------------------------------------------------------
// 7. The reason this is a separate function and not an overload.
// -----------------------------------------------------------------------------
describe('the local dispatcher can still resolve both RPCs', () => {
  // local/src/postgrest.mjs resolves an RPC by proname alone and reads rows[0],
  // so a second onboard_subscription would silently bind the wrong arguments for
  // whichever caller lost the coin flip. These two assertions are the proof the
  // distinct name kept that from happening.
  test('exactly one onboard_subscription remains in pg_proc', async () => {
    const n = (await db.query(`
      select count(*)::int n from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
       where ns.nspname='public' and p.proname='onboard_subscription'`)).rows[0].n
    assert.equal(n, 1, 'an overload here breaks the shipped catalog onboarding path')
  })

  test('the legacy 8-argument slug path still binds every argument and executes', async () => {
    const args = {
      p_slug: 'perplexity-api', p_plan_label: 'Pro', p_cadence: 'monthly', p_price: 20,
      p_plan_catalog_id: null, p_catalog_as_of: null, p_billing_anchor: '2026-08-01',
      p_managed_via: 'provider_direct',
    }
    const { sql, bind } = await buildRpc(db, 'onboard_subscription', args)
    assert.equal(bind.length, 8, 'a dropped argument is exactly the overload failure mode')
    for (const k of Object.keys(args)) assert.match(sql, new RegExp(`${k} =>`))
    const r = await db.query(sql, bind)
    assert.notEqual(r.rows[0].tool_id, null)
    assert.notEqual(r.rows[0].subscription_id, null)
  })

  test('the new RPC resolves through the same dispatcher and returns three ids', async () => {
    const args = {
      p_name: 'Dispatched', p_provider: 'Disp', p_amount: 250, p_unit: 'credits',
      p_reset_date: '2026-09-06', p_rollover: true, p_price: 15,
      p_cadence: 'monthly', p_plan_label: 'Team', p_managed_via: 'provider_direct',
    }
    const { sql, bind } = await buildRpc(db, 'onboard_custom_subscription', args)
    assert.equal(bind.length, 10)
    const row = (await db.query(sql, bind)).rows[0]
    assert.deepEqual(Object.keys(row).sort(), ['bucket_id', 'subscription_id', 'tool_id'])
    for (const v of Object.values(row)) assert.notEqual(v, null)
    const b = await bucket(row.bucket_id)
    assert.equal(b.kind, 'prepaid_balance')
    assert.equal(b.rollover, true)
  })

  test('a partial argument set still honours the SQL defaults', async () => {
    // buildRpc passes ONLY the arguments the caller supplied, so the card can
    // omit a field entirely rather than sending an explicit null that would
    // override a NOT NULL default.
    const { sql, bind } = await buildRpc(db, 'onboard_custom_subscription',
      { p_name: 'Minimal', p_provider: 'Min' })
    assert.equal(bind.length, 2)
    const row = (await db.query(sql, bind)).rows[0]
    const b = await bucket(row.bucket_id)
    assert.equal(b.unit, 'credits', 'p_unit default')
    assert.equal(b.rollover, false, 'p_rollover default')
    assert.equal(b.kind, 'prepaid_balance')
    const s = (await db.query('select managed_via from subscriptions where id=$1',
      [row.subscription_id])).rows[0]
    assert.equal(s.managed_via, 'provider_direct')
  })
})

// -----------------------------------------------------------------------------
// 8. The unique index must never be the reason the server will not start.
// -----------------------------------------------------------------------------
describe('the duplicate-name backstop', () => {
  test('the index exists on a clean store and blocks a direct insert', async () => {
    const idx = (await db.query(
      `select indexdef from pg_indexes where indexname='tools_user_custom_name_key'`)).rows
    assert.equal(idx.length, 1)
    assert.match(idx[0].indexdef, /catalog_id IS NULL/i)
    await db.query(`insert into tools (catalog_id,name,provider,user_id) values (null,'Blocked','B',$1)`, [UID])
    await assert.rejects(
      () => db.query(`insert into tools (catalog_id,name,provider,user_id) values (null,'blocked','B',$1)`, [UID]),
      /tools_user_custom_name_key/,
      'the index is the backstop for a write that goes straight to the table over the local API')
  })

  test('two catalog tools sharing a name are untouched by the partial index', async () => {
    // tools_user_catalog_name_key (migration 6) still owns the catalog side; the
    // partial index deliberately covers only catalog_id-null rows.
    const cat = (await db.query(`select id from tool_catalog limit 1`)).rows[0].id
    await db.query(
      `insert into tools (catalog_id,name,provider,user_id) values ($1,'Shared Name','S',$2)`, [cat, UID])
    const other = (await db.query(`select id from tool_catalog offset 1 limit 1`)).rows[0].id
    await db.query(
      `insert into tools (catalog_id,name,provider,user_id) values ($1,'Shared Name','S',$2)`, [other, UID])
    const n = (await db.query(`select count(*)::int n from tools where name='Shared Name'`)).rows[0].n
    assert.equal(n, 2)
  })

  test('a store that ALREADY holds duplicates applies migration 44 with a notice, not a failure', async () => {
    // local/src/db.mjs applies migrations at startup with no try/catch, so an
    // unguarded CREATE UNIQUE INDEX here would stop the store opening — and
    // therefore stop the app starting — on exactly the data the schema has
    // always permitted. Verified: both rows insert before 44 lands.
    const files = migrationFiles()
    const before44 = files.filter(f => f < MIGRATION_44)
    assert.ok(before44.length && before44.length < files.length, 'migration 44 must be in the set')

    const dirty = await newStore(before44)
    for (const _ of [1, 2]) {
      await dirty.query(
        `insert into tools (catalog_id,name,provider,user_id) values (null,'Freepik','Freepik',$1)`, [UID])
    }
    const dupes = (await dirty.query(
      `select count(*)::int n from tools where catalog_id is null and name='Freepik'`)).rows[0].n
    assert.equal(dupes, 2, 'NULLS DISTINCT lets both in — this is the state that must not brick startup')

    await dirty.exec(readFileSync(join(MIG, MIGRATION_44), 'utf8'))  // must not throw

    const idx = (await dirty.query(
      `select 1 from pg_indexes where indexname='tools_user_custom_name_key'`)).rows
    assert.equal(idx.length, 0, 'the constraint is skipped, exactly like migration 6 skips its own')

    // The function still lands, and its in-body check still refuses new duplicates.
    const fn = (await dirty.query(`
      select count(*)::int n from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
       where ns.nspname='public' and p.proname='onboard_custom_subscription'`)).rows[0].n
    assert.equal(fn, 1)
    await assert.rejects(
      () => dirty.query(CALL, ['Freepik', 'Freepik', 1, 'credits', null, false, null, null, null, 'provider_direct']),
      /you already have a custom tool called Freepik/)

    await dirty.close()
  })

  test('migration 44 is idempotent — re-applying it changes nothing', async () => {
    await db.exec(readFileSync(join(MIG, MIGRATION_44), 'utf8'))
    const idx = (await db.query(
      `select count(*)::int n from pg_indexes where indexname='tools_user_custom_name_key'`)).rows[0].n
    assert.equal(idx, 1)
  })
})
