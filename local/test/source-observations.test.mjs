// Tests for migration 63: everything a source reports, and one click to track it.
import { test, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const MIG = join(REPO, 'db', 'migrations')
const UID = '00000000-0000-4000-8000-000000000001'
const OTHER = '00000000-0000-4000-8000-000000000002'

async function newStore() {
  const db = await PGlite.create({ extensions: { pgcrypto } })
  await db.exec(`
    set time zone 'UTC';
    create schema if not exists auth;
    create table if not exists auth.users(id uuid primary key, email text);
    create or replace function auth.uid() returns uuid language sql stable
      as $$ select coalesce(nullif(current_setting('test.uid', true), ''), '${UID}')::uuid $$;
    create or replace function auth.role() returns text language sql stable
      as $$ select 'authenticated' $$;
    do $$ begin
      if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
      if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
      if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role; end if;
    end $$;`)
  for (const f of readdirSync(MIG).filter(f => f.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(join(MIG, f), 'utf8'))
  }
  await db.query(`insert into auth.users(id,email) values ($1,'t@local'),($2,'o@local') on conflict do nothing`, [UID, OTHER])
  await db.exec(readFileSync(join(REPO, 'db', 'seed.sql'), 'utf8'))
  return db
}

const record = async (db, source, rows, { slug = null, toolId = null } = {}) => (await db.query(
  `select * from record_observations($1, $2::jsonb, $3, $4)`,
  [source, JSON.stringify(rows), slug, toolId])).rows
const all = async (db, slug) => (await db.query(
  `select * from source_observations where tool_slug = $1 order by path`, [slug])).rows
const one = async (db, slug, path) => (await all(db, slug)).find(o => o.path === path)
const rejects = (p, re) => assert.rejects(p, e => { assert.match(String(e.message), re); return true })

const WINDOW = { path: 'model_scoped[Opus]', kind: 'window', label: 'model scoped: Opus', value: { percent: 71, resets_at: '2026-09-25T08:00:00.000Z' } }
const PLAN = { path: 'rateLimits.planType', kind: 'plan', label: 'rate limits: plan type', value: { text: 'pro' } }
const EMPTY = { path: 'seven_day_opus', kind: 'empty', label: 'seven day opus', value: {} }

describe('migration 63: source_observations', () => {
  let db
  before(async () => { db = await newStore() })

  test('a first report lands as found, even for a tool that is not on the board', async () => {
    const tracked = await record(db, 'claude get_usage', [WINDOW, EMPTY], { slug: 'claude-code' })
    assert.deepEqual(tracked, [], 'nothing is tracked yet')
    const rows = await all(db, 'claude-code')
    assert.deepEqual(rows.map(r => [r.path, r.kind, r.status]), [
      ['model_scoped[Opus]', 'window', 'found'],
      ['seven_day_opus', 'empty', 'found'],
    ])
    assert.equal(rows[0].value.percent, 71)
    assert.equal(rows[0].bucket_id, null)
  })

  test('a repeat report refreshes the value and keeps one row per field', async () => {
    const before = await one(db, 'claude-code', 'model_scoped[Opus]')
    await new Promise(r => setTimeout(r, 15))
    await record(db, 'claude get_usage', [{ ...WINDOW, value: { percent: 80 } }, EMPTY], { slug: 'claude-code' })
    const after = await one(db, 'claude-code', 'model_scoped[Opus]')
    assert.equal(after.id, before.id)
    assert.equal(after.value.percent, 80)
    assert.deepEqual(after.first_seen_at, before.first_seen_at)
    assert.ok(after.last_seen_at > before.last_seen_at)
    assert.equal((await all(db, 'claude-code')).length, 2)
  })

  test('an empty slot that starts reporting changes kind', async () => {
    await record(db, 'claude get_usage', [WINDOW, { ...EMPTY, kind: 'window', value: { percent: 5 } }], { slug: 'claude-code' })
    assert.equal((await one(db, 'claude-code', 'seven_day_opus')).kind, 'window')
  })

  test('a field the source stops sending is removed when it was only found', async () => {
    await record(db, 'claude get_usage', [WINDOW], { slug: 'claude-code' })
    assert.deepEqual((await all(db, 'claude-code')).map(r => r.path), ['model_scoped[Opus]'])
  })

  test('sources and tools are kept apart', async () => {
    await record(db, 'codex account/rateLimits/read', [PLAN], { slug: 'chatgpt' })
    await record(db, 'claude get_usage', [WINDOW], { slug: 'claude-enterprise' })
    assert.equal((await all(db, 'chatgpt')).length, 1)
    assert.equal((await all(db, 'claude-enterprise')).length, 1)
    assert.equal((await all(db, 'claude-code')).length, 1)
  })

  test('ignore hides a field through later reports, and it can be brought back', async () => {
    const plan = await one(db, 'chatgpt', 'rateLimits.planType')
    await db.query(`select set_observation_status($1, 'ignored')`, [plan.id])
    await record(db, 'codex account/rateLimits/read', [{ ...PLAN, value: { text: 'plus' } }], { slug: 'chatgpt' })
    let row = await one(db, 'chatgpt', 'rateLimits.planType')
    assert.equal(row.status, 'ignored')
    assert.equal(row.value.text, 'plus')
    // An ignored field the source stops sending is kept: ignoring was a decision.
    await record(db, 'codex account/rateLimits/read', [], { slug: 'chatgpt' })
    assert.equal((await one(db, 'chatgpt', 'rateLimits.planType')).status, 'ignored')
    await db.query(`select set_observation_status($1, 'found')`, [plan.id])
    assert.equal((await one(db, 'chatgpt', 'rateLimits.planType')).status, 'found')
  })

  test('bad input is refused with a reason', async () => {
    await rejects(record(db, '', [WINDOW], { slug: 'x' }), /source name/)
    await rejects(record(db, 's', [WINDOW]), /by catalog slug or by tool id/)
    await rejects(record(db, 's', [{ ...WINDOW, kind: 'gauge' }], { slug: 'x' }), /known kind/)
    await rejects(record(db, 's', [{ ...WINDOW, path: '' }], { slug: 'x' }), /path/)
    await rejects(db.query(`select record_observations('s', '{}'::jsonb, 'x', null)`), /JSON array/)
    await rejects(db.query(`select set_observation_status($1, 'tracked')`,
      [(await one(db, 'claude-code', 'model_scoped[Opus]')).id]), /track_observation/)
  })

  test('track is refused for a tool that is not on the board, and says what to do', async () => {
    const obs = await one(db, 'claude-code', 'model_scoped[Opus]')
    await rejects(db.query(`select track_observation($1)`, [obs.id]), /add claude-code to your tools first/)
  })

  test('track is refused for something that is not a number', async () => {
    const plan = await one(db, 'chatgpt', 'rateLimits.planType')
    await rejects(db.query(`select track_observation($1)`, [plan.id]), /only a window, a balance or a count/)
  })
})

describe('migration 63: track turns a field into a bucket the helper can write', () => {
  let db, claude
  before(async () => {
    db = await newStore()
    claude = (await db.query(`select instantiate_tool('claude-code', 'Max') as id`)).rows[0].id
    await record(db, 'claude get_usage', [
      WINDOW,
      { path: 'nimbus_quill', kind: 'window', label: 'nimbus quill', value: { percent: 0, window_minutes: 300 } },
      { path: 'extra_usage.used_credits', kind: 'balance', label: 'extra usage: used credits', value: { amount: 500, role: 'used', currency: 'USD' } },
      { path: 'resets.available', kind: 'count', label: 'resets: available', value: { amount: 2, role: 'remaining' } },
      { path: 'wallet.balance', kind: 'balance', label: 'wallet: balance', value: { amount: 40, role: 'remaining' } },
    ], { slug: 'claude-code' })
  })

  const bucketOf = async (id) => (await db.query(
    `select b.*, extract(epoch from b.reset_interval)::int as interval_s,
            s.method::text as method, s.locator
       from limit_buckets b left join ingestion_sources s on s.bucket_id = b.id where b.id = $1`, [id])).rows[0]
  const track = async (path, ...rest) => (await db.query(
    `select * from track_observation($1${rest.map((_, i) => `, $${i + 2}`).join('')})`,
    [(await one(db, 'claude-code', path)).id, ...rest])).rows[0]

  test('a window with no stated length becomes a 7-day percent window on the tool', async () => {
    const obs = await track('model_scoped[Opus]')
    assert.equal(obs.status, 'tracked')
    const b = await bucketOf(obs.bucket_id)
    assert.equal(b.tool_id, claude)
    assert.equal(b.label, 'model scoped: Opus')
    assert.equal(b.unit, 'percent')
    assert.equal(b.reset_kind, 'rolling')
    assert.equal(b.interval_s, 7 * 86400)
    assert.equal(b.method, 'api_endpoint')
    assert.match(b.locator, /claude get_usage · model_scoped\[Opus\]/)
  })

  test('a window that states its length keeps it, and a chosen name is used', async () => {
    const obs = await track('nimbus_quill', null, 'Second pool')
    const b = await bucketOf(obs.bucket_id)
    assert.equal(b.label, 'Second pool')
    assert.equal(b.interval_s, 300 * 60)
  })

  test('a used-so-far figure in a currency becomes a monthly spend pool in usd', async () => {
    const b = await bucketOf((await track('extra_usage.used_credits')).bucket_id)
    assert.equal(b.unit, 'usd')
    assert.equal(b.kind, 'renewing_allotment')
    assert.equal(b.reset_kind, 'fixed')
    assert.equal(b.interval_s, 30 * 86400)
  })

  test('a count and a plain balance become balances with no reset', async () => {
    for (const path of ['resets.available', 'wallet.balance']) {
      const b = await bucketOf((await track(path)).bucket_id)
      assert.equal(b.kind, 'prepaid_balance', path)
      assert.equal(b.reset_kind, 'none', path)
      assert.equal(b.unit, 'credits', path)
    }
  })

  test('the next report returns the tracked rows with their buckets, and leaves them tracked', async () => {
    const tracked = await record(db, 'claude get_usage', [{ ...WINDOW, value: { percent: 90 } }], { slug: 'claude-code' })
    // Four of the five fields were not sent this time. All five were tracked, so all five stay.
    assert.equal(tracked.length, 5)
    assert.ok(tracked.every(r => r.status === 'tracked' && r.bucket_id))
    assert.equal(tracked.find(r => r.path === 'model_scoped[Opus]').value.percent, 90)
  })

  test('a tracked bucket takes a reading like any other and shows in bucket_status', async () => {
    const obs = await one(db, 'claude-code', 'model_scoped[Opus]')
    await db.query(
      `insert into readings (bucket_id, used_percent, resets_at, via, confidence)
       values ($1, 90, now() + interval '3 days', 'api_endpoint', 'measured')`, [obs.bucket_id])
    const s = (await db.query(`select * from bucket_status where bucket_id = $1`, [obs.bucket_id])).rows[0]
    assert.ok(s, 'the bucket is in bucket_status')
    assert.equal(Number(s.used_percent), 90)
  })

  test('the same name twice on one tool is refused', async () => {
    await db.query(`select set_observation_status($1, 'found')`, [(await one(db, 'claude-code', 'wallet.balance')).id])
    await rejects(track('wallet.balance', null, 'Second pool'), /already has a pool called "Second pool"/)
  })

  test('binding to an existing bucket creates nothing', async () => {
    const target = (await one(db, 'claude-code', 'nimbus_quill')).bucket_id
    const before = (await db.query(`select count(*)::int n from limit_buckets`)).rows[0].n
    const obs = await track('wallet.balance', target)
    assert.equal(obs.bucket_id, target)
    assert.equal((await db.query(`select count(*)::int n from limit_buckets`)).rows[0].n, before)
  })

  test('deleting the bucket hands the field back as found', async () => {
    const obs = await one(db, 'claude-code', 'resets.available')
    await db.query(`delete from limit_buckets where id = $1`, [obs.bucket_id])
    const after = await one(db, 'claude-code', 'resets.available')
    assert.equal(after.status, 'found')
    assert.equal(after.bucket_id, null)
  })

  test('ignoring a tracked field unbinds it and leaves its bucket and readings alone', async () => {
    const obs = await one(db, 'claude-code', 'model_scoped[Opus]')
    await db.query(`select set_observation_status($1, 'ignored')`, [obs.id])
    assert.equal((await one(db, 'claude-code', 'model_scoped[Opus]')).bucket_id, null)
    assert.equal((await db.query(`select count(*)::int n from readings where bucket_id = $1`, [obs.bucket_id])).rows[0].n, 1)
  })

  test('a tool with no catalog row can be observed and tracked by its id', async () => {
    const custom = (await db.query(
      `insert into tools (name, provider) values ('My own tool', 'Example') returning id`)).rows[0].id
    await record(db, 'page: example.com', [
      { path: 'credits left', kind: 'balance', label: 'credits left', value: { amount: 310, role: 'remaining' } },
    ], { toolId: custom })
    const obs = (await db.query(`select * from source_observations where tool_id = $1`, [custom])).rows[0]
    const tracked = (await db.query(`select * from track_observation($1)`, [obs.id])).rows[0]
    const b = await bucketOf(tracked.bucket_id)
    assert.equal(b.tool_id, custom)
    assert.equal(b.method, 'browser_extension')
    const again = await record(db, 'page: example.com', [
      { path: 'credits left', kind: 'balance', label: 'credits left', value: { amount: 300, role: 'remaining' } },
    ], { toolId: custom })
    assert.equal(again.length, 1)
    assert.equal(again[0].value.amount, 300)
  })

  test("another person's observation and bucket are out of reach", async () => {
    const obs = await one(db, 'claude-code', 'nimbus_quill')
    await db.exec(`set test.uid = '${OTHER}'`)
    try {
      await rejects(db.query(`select track_observation($1)`, [obs.id]), /not found/)
      await rejects(db.query(`select set_observation_status($1, 'ignored')`, [obs.id]), /not found/)
      await rejects(record(db, 'page: example.com', [], { toolId: claude }), /not found/)
    } finally { await db.exec(`reset test.uid`) }
  })
})
