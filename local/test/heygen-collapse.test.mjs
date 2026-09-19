// Tests for migration 45 — HeyGen is one credit number, not two. [TT-065]
//
// Migration 42 split HeyGen into `monthly credits` + `rollover credits` and put
// both into catalog_bucket_templates, so the split shipped to every user. It was
// modelled from one account's annual arrangement, and it is unfillable: the only
// automatic source is the content script on app.heygen.com, which reads HeyGen's
// COMBINED headline (`13 used · 1,706 remaining`) and can therefore only ever
// write one of the two buckets — the one meant to hold the smaller figure.
//
// The interesting half of this migration is the fold, and it can only be tested
// by reconstructing the pre-collapse state BY HAND. Stopping the store at 44 does
// not produce it: seed.sql runs after the migrations and now carries the
// collapsed shape, and migration 42's catalog insert was always a no-op on a
// fresh store because tool_catalog is still empty when it runs. The split only
// ever existed on a store seeded before 42 — which is exactly the store this
// migration has to repair, and nothing but a hand-built fixture represents it.
//
// What these lock down:
//   * the catalog ends with ONE heygen credit template, and the label matches
//     what extension/src/lib/heygen.js writes to;
//   * the two balances fold into a single reading whose value is their sum;
//   * the emptied bucket is RETIRED, not deleted — Bible #42, its readings are
//     cost history and stay queryable;
//   * anchor_at (which held a FUTURE date, 2027-01-08, on a "1 mon" interval —
//     the cause of the 133-day countdown) is cleared along with the interval;
//   * re-running is inert, and a store that never had the split is untouched.
import { test, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const MIG = join(REPO, 'supabase', 'migrations')
const UID = '00000000-0000-4000-8000-000000000001'
const MIGRATION_45 = '20260701000045_heygen_single_credit_number.sql'

const allFiles = () => readdirSync(MIG).filter(f => f.endsWith('.sql')).sort()
// (the collapsed shape now ships in seed.sql, so the pre-state is built by hand)

const apply = async (db, files) => {
  for (const f of files) await db.exec(readFileSync(join(MIG, f), 'utf8'))
}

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
  await db.exec(readFileSync(join(REPO, 'supabase', 'seed.sql'), 'utf8'))
  return db
}

const buckets = async (db) => (await db.query(`
  select b.label, b.kind::text, b.reset_kind::text, b.is_active, b.anchor_at,
         b.reset_interval, b.allotment
    from limit_buckets b
    join tools t on t.id = b.tool_id
    join tool_catalog c on c.id = t.catalog_id
   where c.slug = 'heygen'
   order by b.label`)).rows

describe('the catalog preset', () => {
  let db
  before(async () => { db = await newStore(allFiles()) })

  test('HeyGen ships ONE credit template, and it is a running balance', async () => {
    const rows = (await db.query(`
      select t.label, t.kind::text, t.reset_kind::text, t.default_allotment, t.reset_interval
        from catalog_bucket_templates t
        join tool_catalog c on c.id = t.catalog_id
       where c.slug = 'heygen' order by t.label`)).rows
    assert.equal(rows.length, 1, `expected one template, got ${rows.map(r => r.label).join(', ')}`)
    assert.equal(rows[0].label, 'credits')
    assert.equal(rows[0].kind, 'prepaid_balance')
    assert.equal(rows[0].reset_kind, 'none')
    assert.equal(rows[0].default_allotment, null, 'a balance states no ceiling it cannot know')
    assert.equal(rows[0].reset_interval, null)
  })

  test("the label is the one the extension writes to", async () => {
    // extension/src/lib/heygen.js hardcodes BUCKET_LABEL. If these ever diverge
    // the scraper writes to a bucket that does not exist and drops the reading
    // with a log line rather than an error — silent, which is the bad kind.
    const src = readFileSync(join(REPO, 'extension', 'src', 'lib', 'heygen.js'), 'utf8')
    const m = src.match(/BUCKET_LABEL\s*=\s*'([^']+)'/)
    assert.ok(m, 'BUCKET_LABEL not found in extension/src/lib/heygen.js')
    const label = (await db.query(`
      select t.label from catalog_bucket_templates t
        join tool_catalog c on c.id = t.catalog_id where c.slug = 'heygen'`)).rows[0].label
    assert.equal(m[1], label)
  })

  test('a fresh HeyGen instantiation gets exactly one bucket', async () => {
    await db.query(`select instantiate_tool('heygen')`)
    const rows = await buckets(db)
    assert.deepEqual(rows.map(r => r.label), ['credits'])
    assert.equal(rows[0].reset_kind, 'none')
  })
})

describe('folding an existing split tool', () => {
  let db, keepId, dropId

  before(async () => {
    // The pre-collapse state is built by hand rather than by stopping the store
    // at 44 and letting the old seed make it: seed.sql now carries the collapsed
    // shape, so "an older store" is a thing this migration must handle, not a
    // thing the fixtures can still produce. This is Sean's live row, verbatim —
    // 587 monthly + 1,119 rollover, and the anchor holding a FUTURE date on a
    // monthly interval, which is what computed a reset 133 days out.
    db = await newStore(allFiles())
    const toolId = (await db.query(`
      insert into tools (catalog_id, name, provider, plan, is_active, user_id)
      select c.id, 'HeyGen', 'HeyGen', 'Creator annual', true, $1
        from tool_catalog c where c.slug = 'heygen' returning id`, [UID])).rows[0].id

    const mkBucket = async (label, kind, resetKind, intent, extra) => (await db.query(`
      insert into limit_buckets (tool_id, label, kind, reset_kind, intent, feed_style, unit,
                                 allotment, reset_interval, anchor_at, rollover, is_active, user_id)
      values ($1, $2, $3::bucket_kind, $4::reset_kind, $5::bucket_intent, 'snapshot', 'credits',
              $6, $7::interval, $8::timestamptz, true, true, $9) returning id`,
      [toolId, label, kind, resetKind, intent, extra.allotment, extra.interval, extra.anchor, UID])).rows[0].id

    keepId = await mkBucket('monthly credits', 'renewing_allotment', 'fixed', 'maximize',
      { allotment: 587, interval: '1 mon', anchor: '2027-01-08T00:00:00Z' })
    dropId = await mkBucket('rollover credits', 'prepaid_balance', 'none', 'conserve',
      { allotment: null, interval: null, anchor: null })

    await db.query(`insert into readings (bucket_id, measured_at, remaining_amount, via, confidence, user_id)
                    values ($1, now() - interval '2 days', 587, 'manual', 'manual', $2)`, [keepId, UID])
    await db.query(`insert into readings (bucket_id, measured_at, remaining_amount, via, confidence, user_id)
                    values ($1, now() - interval '2 days', 1119, 'manual', 'manual', $2)`, [dropId, UID])

    await apply(db, [MIGRATION_45])
  })

  test('the two balances become one reading worth their sum', async () => {
    const r = (await db.query(`
      select remaining_amount, raw from readings
       where bucket_id = $1 order by measured_at desc limit 1`, [keepId])).rows[0]
    assert.equal(Number(r.remaining_amount), 1706, '587 + 1119 — HeyGen\'s own headline')
    assert.equal(Number(r.raw.monthly), 587, 'the fold records what it folded')
    assert.equal(Number(r.raw.rollover), 1119)
  })

  test('the emptied bucket is retired, never deleted, and keeps its history', async () => {
    const row = (await db.query(`select label, is_active from limit_buckets where id = $1`, [dropId])).rows[0]
    assert.ok(row, 'Bible #42: removal is soft for anything carrying cost')
    assert.equal(row.is_active, false)
    const kept = (await db.query(`select count(*)::int n from readings where bucket_id = $1`, [dropId])).rows[0].n
    assert.equal(kept, 1, 'its readings are cost history and stay queryable')
  })

  test('the survivor becomes a balance with no cycle, and the bad anchor is gone', async () => {
    const row = (await db.query(`
      select label, kind::text, reset_kind::text, anchor_at, reset_interval, allotment, is_active
        from limit_buckets where id = $1`, [keepId])).rows[0]
    assert.equal(row.label, 'credits')
    assert.equal(row.kind, 'prepaid_balance')
    assert.equal(row.reset_kind, 'none')
    assert.equal(row.anchor_at, null, 'a future anchor on a monthly interval is what drew a 133-day ring')
    assert.equal(row.reset_interval, null)
    assert.equal(row.allotment, null)
    assert.equal(row.is_active, true)
  })

  test('exactly one ACTIVE credit bucket remains', async () => {
    const live = (await buckets(db)).filter(b => b.is_active)
    assert.deepEqual(live.map(b => b.label), ['credits'])
  })

  test('re-running the migration changes nothing', async () => {
    const before = await buckets(db)
    const n = (await db.query(`select count(*)::int n from readings where bucket_id = $1`, [keepId])).rows[0].n
    await apply(db, [MIGRATION_45])
    assert.deepEqual(await buckets(db), before)
    const after = (await db.query(`select count(*)::int n from readings where bucket_id = $1`, [keepId])).rows[0].n
    assert.equal(after, n, 'a second run must not fold again and double the balance')
  })
})

describe('a store that never had the split', () => {
  test('is untouched, and the migration does not invent a HeyGen tool', async () => {
    const db = await newStore(allFiles())
    const before = (await db.query(`select count(*)::int n from tools`)).rows[0].n
    await apply(db, [MIGRATION_45])
    assert.equal((await db.query(`select count(*)::int n from tools`)).rows[0].n, before)
    assert.deepEqual(await buckets(db), [])
  })
})
