// Tests for migration 51: the notification lifecycle. [TT-053]
//
// Approach B (Sean, 2026-09-12, Bible #46): the store owns the state. Two
// things interrupt, money leaving an overflow wallet and a renewal review
// coming due, and both facts have to be readable from SQL so the popover can
// render them and Rust can beat them.
//
// What these lock down:
//   * renewal_reviews.notified_at exists, and mark_review_notified stamps it
//     once and only once, so a retried invoke can never double-post;
//   * the backfill marks a review whose renewal already passed and leaves a
//     future one alone, and re-running the migration touches nothing;
//   * renewal_queue keeps every migration 24 column and exposes notified_at;
//   * strip_alerts.renewal_marked is true for a due pending review on the
//     subscription's primary tool, false after decide_renewal_review, and
//     renewal_overdue is true once the renewal date has passed;
//   * strip_alerts.overflow_active is true only while a cap bucket reads 100%
//     AND the usd wallet's last two readings decrease; false when the cap
//     resets, false when the wallet did not draw, never true for a tool with
//     no usd wallet.
import { test, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Schema, buildGet, buildRpc } from '../src/postgrest.mjs'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const MIG = join(REPO, 'db', 'migrations')
const UID = '00000000-0000-4000-8000-000000000001'
const MIGRATION_51 = '20260701000051_notification_lifecycle.sql'

const allFiles = () => readdirSync(MIG).filter(f => f.endsWith('.sql')).sort()
const upTo50 = () => allFiles().filter(f => f < MIGRATION_51)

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
  await db.exec(readFileSync(join(REPO, 'db', 'seed.sql'), 'utf8'))
  return db
}

// A catalog tool plus its subscription (the tool attached as primary), with
// the next renewal landing about `daysOut` days from today. Monthly cadence
// measured from the anchor (migration 24), so the anchor is renewal minus one
// month; month-end drift can move the renewal a day, which no test here
// depends on. Then raises the t-7 and t-1 reviews the way every dashboard
// load does.
async function onboard(db, slug, plan, daysOut) {
  const { rows } = await db.query(`
    select tool_id, subscription_id
      from onboard_subscription($1, $2, 'monthly'::billing_cadence, 100, null, null,
                                ((current_date + $3::int) - interval '1 month')::date)`,
    [slug, plan, daysOut])
  await db.query('select generate_renewal_reviews()')
  return rows[0]
}

const reviewsOf = async (db, subscriptionId) => (await db.query(`
  select id, kind::text, status::text, renewal_on, due_at, notified_at
    from renewal_reviews where subscription_id = $1 order by due_at`, [subscriptionId])).rows

// A review raised in an earlier cycle whose renewal date has since passed and
// was never answered: the shape of the seven overdue rows in the live store.
// Hand-inserted because generate_renewal_reviews only ever derives a renewal
// strictly after today.
const insertOverdue = async (db, subscriptionId, daysAgo) => (await db.query(`
  insert into renewal_reviews (subscription_id, kind, renewal_on, due_at, user_id)
  values ($1, 't_minus_7', current_date - $2::int, (current_date - $2::int - 7)::timestamptz, $3)
  returning id`, [subscriptionId, daysAgo, UID])).rows[0].id

const alerts = async (db) => (await db.query(`select * from strip_alerts order by tool`)).rows
const alertFor = async (db, tool) => (await alerts(db)).find(r => r.tool === tool) ?? null

describe('the column and the mark', () => {
  let db, reviews

  before(async () => {
    db = await newStore(allFiles())
    const { subscription_id } = await onboard(db, 'claude-code', 'Max', 3)
    reviews = await reviewsOf(db, subscription_id)
  })

  test('renewal_reviews.notified_at exists, timestamptz, nullable', async () => {
    const { rows } = await db.query(`
      select data_type, is_nullable from information_schema.columns
       where table_name = 'renewal_reviews' and column_name = 'notified_at'`)
    assert.deepEqual(rows, [{ data_type: 'timestamp with time zone', is_nullable: 'YES' }])
  })

  test('a freshly raised review has not been notified', () => {
    assert.equal(reviews.length, 2, 't-7 and t-1')
    for (const r of reviews) assert.equal(r.notified_at, null)
  })

  test('mark_review_notified stamps it once', async () => {
    const [t7] = reviews
    const { rows } = await db.query('select * from mark_review_notified($1)', [t7.id])
    assert.equal(rows.length, 1)
    assert.equal(rows[0].id, t7.id)
    assert.ok(rows[0].notified_at instanceof Date, 'returned row carries the stamp')
    const stored = (await db.query('select notified_at from renewal_reviews where id = $1', [t7.id])).rows[0]
    assert.equal(stored.notified_at.toISOString(), rows[0].notified_at.toISOString())
  })

  test('a second call is a no-op that still returns the row', async () => {
    // Pin the stamp to a known instant so the check does not lean on two
    // back-to-back now() values being distinguishable.
    const [t7] = reviews
    const pinned = '2026-09-01T12:00:00.000Z'
    await db.query('update renewal_reviews set notified_at = $2 where id = $1', [t7.id, pinned])
    const { rows } = await db.query('select * from mark_review_notified($1)', [t7.id])
    assert.equal(rows[0].id, t7.id)
    assert.equal(rows[0].notified_at.toISOString(), pinned, 'the stamp was not moved')
    const stored = (await db.query('select notified_at from renewal_reviews where id = $1', [t7.id])).rows[0]
    assert.equal(stored.notified_at.toISOString(), pinned)
  })

  test('the sibling review is untouched', async () => {
    const [, t1] = reviews
    const stored = (await db.query('select notified_at from renewal_reviews where id = $1', [t1.id])).rows[0]
    assert.equal(stored.notified_at, null)
  })

  test('an unknown review id raises, like decide_renewal_review', async () => {
    await assert.rejects(
      db.query('select * from mark_review_notified($1)', ['00000000-0000-4000-8000-00000000dead']),
      /not found/)
  })
})

describe('the backfill', () => {
  let db, overdueId, futureIds

  before(async () => {
    // Pre-state: a store at migration 50 with one review whose renewal has
    // passed and two whose renewal is ahead, exactly what the live store holds.
    db = await newStore(upTo50())
    const { subscription_id } = await onboard(db, 'chatgpt', 'Pro', 3)
    // The column does not exist yet at this point, so reviewsOf cannot be used.
    futureIds = (await db.query('select id from renewal_reviews where subscription_id = $1', [subscription_id])).rows.map(r => r.id)
    assert.equal(futureIds.length, 2, 't-7 and t-1, both ahead of today')
    overdueId = await insertOverdue(db, subscription_id, 5)
    await apply(db, [MIGRATION_51])
  })

  test('a review whose renewal already passed is marked notified', async () => {
    const { rows } = await db.query('select notified_at, status::text from renewal_reviews where id = $1', [overdueId])
    assert.ok(rows[0].notified_at instanceof Date)
    assert.equal(rows[0].status, 'pending', 'the mark is not a decision; the review stays open and overdue')
  })

  test('a review whose renewal is still ahead is left null', async () => {
    for (const id of futureIds) {
      const { rows } = await db.query('select notified_at from renewal_reviews where id = $1', [id])
      assert.equal(rows[0].notified_at, null)
    }
  })

  test('re-running the migration changes nothing', async () => {
    const snapshot = async () => (await db.query('select id, notified_at from renewal_reviews order by id')).rows
      .map(r => [r.id, r.notified_at?.toISOString() ?? null])
    const before = await snapshot()
    await apply(db, [MIGRATION_51])
    assert.deepEqual(await snapshot(), before)
  })
})

describe('renewal_queue', () => {
  let db, reviews

  before(async () => {
    db = await newStore(allFiles())
    const { subscription_id } = await onboard(db, 'gemini-app', 'Google AI Pro', 3)
    reviews = await reviewsOf(db, subscription_id)
  })

  test('keeps every migration 24 column', async () => {
    const { rows } = await db.query(`
      select column_name from information_schema.columns where table_name = 'renewal_queue'`)
    const have = new Set(rows.map(r => r.column_name))
    for (const c of ['review_id', 'kind', 'status', 'decision', 'due_at', 'renewal_on', 'decided_at',
                     'review_notes', 'days_until_renewal', 'is_due', 'is_overdue', 'subscription_id',
                     'label', 'provider', 'price', 'currency', 'cadence', 'billing_anchor', 'managed_via',
                     'subscription_status', 'catalog_plan_id', 'is_override', 'next_renewal_on', 'primary_tool']) {
      assert.ok(have.has(c), `renewal_queue lost ${c}`)
    }
    assert.ok(have.has('notified_at'))
  })

  test('exposes notified_at, null until marked and the stamp afterwards', async () => {
    const [t7] = reviews
    const q = async () => (await db.query('select notified_at, is_due, status::text from renewal_queue where review_id = $1', [t7.id])).rows[0]
    const beforeMark = await q()
    assert.equal(beforeMark.notified_at, null)
    assert.equal(beforeMark.is_due, true)
    assert.equal(beforeMark.status, 'pending')
    await db.query('select mark_review_notified($1)', [t7.id])
    const after = await q()
    assert.ok(after.notified_at instanceof Date)
    assert.equal(after.status, 'pending', 'a posted banner is not a decision')
  })
})

describe('strip_alerts: the renewal mark', () => {
  let db, sub, reviews

  before(async () => {
    db = await newStore(allFiles())
    sub = await onboard(db, 'claude-code', 'Max', 3)
    reviews = await reviewsOf(db, sub.subscription_id)
  })

  test('a due pending review on the primary tool marks it, not overdue', async () => {
    assert.equal(reviews[0].kind, 't_minus_7')
    assert.equal(reviews[1].kind, 't_minus_1')
    const row = await alertFor(db, 'Claude Code')
    assert.deepEqual(row, { tool: 'Claude Code', overflow_active: false, renewal_marked: true, renewal_overdue: false })
  })

  test('opening the queue and posting the banner change nothing', async () => {
    await db.query('select * from renewal_queue')
    await db.query('select mark_review_notified($1)', [reviews[0].id])
    const row = await alertFor(db, 'Claude Code')
    assert.equal(row?.renewal_marked, true)
  })

  test('a decision clears the mark; the not-yet-due sibling does not hold it', async () => {
    await db.query(`select decide_renewal_review($1, 'keep'::renewal_decision)`, [reviews[0].id])
    const [, t1] = await reviewsOf(db, sub.subscription_id)
    assert.equal(t1.status, 'pending')
    assert.ok(t1.due_at > new Date(), 'the t-1 review is still ahead')
    assert.equal(await alertFor(db, 'Claude Code'), null, 'nothing to say, so no row')
  })

  test('a review whose renewal date has passed is marked AND overdue', async () => {
    const other = await onboard(db, 'gemini-app', 'Google AI Pro', 20)
    assert.equal(await alertFor(db, 'Gemini'), null, 'twenty days out, neither review is due yet')
    await insertOverdue(db, other.subscription_id, 5)
    const row = await alertFor(db, 'Gemini')
    assert.deepEqual(row, { tool: 'Gemini', overflow_active: false, renewal_marked: true, renewal_overdue: true })
  })

  test('a due review on a subscription with no primary tool marks nothing', async () => {
    const orphan = (await db.query(`
      insert into subscriptions (label, provider, cadence, price, billing_anchor, managed_via, user_id)
      values ('Orphan', 'Acme', 'monthly'::billing_cadence, 10, current_date - 5, 'provider_direct'::billing_channel, $1)
      returning id`, [UID])).rows[0].id
    await insertOverdue(db, orphan, 5)
    const tools = (await alerts(db)).map(r => r.tool)
    assert.deepEqual(tools, ['Gemini'])
  })
})

// Exercised on ChatGPT's manual usd wallet: Claude Code's wallet retired in
// migration 55 (TT-088), and the view is written per tool, not per provider.
describe('strip_alerts: overflow', () => {
  let db, tool, cap, wallet, t = 0

  // Readings arrive in the order they are measured, one minute apart, all
  // scraped, so bucket_status's confidence-aware pick is simply latest-wins.
  const reading = (bucket, fields) => {
    const at = new Date(Date.UTC(2026, 8, 3, 4, 59 + t++)).toISOString()
    return db.query(`
      insert into readings (bucket_id, measured_at, used_percent, used_amount, remaining_amount, resets_at, via, confidence, user_id)
      values ($1, $2, $3, $4, $5, $6, 'browser_extension', 'scraped', $7)`,
      [bucket, at, fields.pct ?? null, fields.used ?? null, fields.remaining ?? null,
       fields.resetsIn ? new Date(Date.now() + fields.resetsIn * 3600e3).toISOString() : null, UID])
  }

  before(async () => {
    db = await newStore(allFiles())
    tool = (await db.query(`select instantiate_tool('chatgpt', 'Pro') id`)).rows[0].id
    const buckets = (await db.query('select id, label from limit_buckets where tool_id = $1', [tool])).rows
    cap    = buckets.find(b => b.label === 'weekly cap').id
    wallet = buckets.find(b => b.label === 'usage credits').id
  })

  test('nothing read: nothing to say', async () => {
    assert.equal(await alertFor(db, 'ChatGPT'), null)
  })

  test('a cap short of 100% is not at cap, even where the strip would round it to 0%', async () => {
    await reading(cap, { pct: 99.5, resetsIn: 72 })
    await reading(wallet, { used: 12.52, remaining: 39.42 })
    await reading(wallet, { used: 36.26, remaining: 15.68 })
    assert.equal(await alertFor(db, 'ChatGPT'), null, 'wallet drew, cap did not hit')
  })

  test('a cap at 100% with the wallet flat is not overflow', async () => {
    await reading(cap, { pct: 100, resetsIn: 72 })
    await reading(wallet, { used: 36.26, remaining: 15.68 })
    assert.equal(await alertFor(db, 'ChatGPT'), null, 'last scrape showed no draw')
  })

  test('a cap at 100% and the wallet drawing: overflow_active', async () => {
    // The Sep 3 data: bucket at 100% from 04:59, wallet 15.68 -> 14.32.
    await reading(wallet, { used: 37.62, remaining: 14.32 })
    const row = await alertFor(db, 'ChatGPT')
    assert.deepEqual(row, { tool: 'ChatGPT', overflow_active: true, renewal_marked: false, renewal_overdue: false })
  })

  test('the next scrape shows no further draw: it goes false', async () => {
    await reading(wallet, { used: 37.62, remaining: 14.32 })
    assert.equal(await alertFor(db, 'ChatGPT'), null)
  })

  test('a further draw flips it back on', async () => {
    await reading(wallet, { used: 43.02, remaining: 8.92 })
    assert.equal((await alertFor(db, 'ChatGPT'))?.overflow_active, true)
  })

  test('the cap resets: false, even though the wallet just drew', async () => {
    await reading(cap, { pct: 0, resetsIn: 168 })
    assert.equal(await alertFor(db, 'ChatGPT'), null)
  })

  test('a wallet reading with no remaining_amount is not a draw', async () => {
    await reading(cap, { pct: 100, resetsIn: 72 })
    await reading(wallet, { used: 43.02 })
    assert.equal(await alertFor(db, 'ChatGPT'), null, 'both readings must carry remaining')
  })

  test('a tool with no usd wallet never has overflow_active', async () => {
    const gem = (await db.query(`select instantiate_tool('gemini-app', 'Google AI Pro') id`)).rows[0].id
    const units = (await db.query(`select distinct unit::text from limit_buckets where tool_id = $1`, [gem])).rows.map(r => r.unit)
    assert.ok(!units.includes('usd'), 'Gemini has percent windows only')
    const week = (await db.query(`select id from limit_buckets where tool_id = $1 and label = 'weekly cap'`, [gem])).rows[0].id
    await reading(week, { pct: 100, resetsIn: 72 })
    assert.equal(await alertFor(db, 'Gemini'), null)
  })
})

// The popover reads the store through local/src/postgrest.mjs, not through
// PostgREST, so the exact query strings dashboard/src/compact.js puts on the
// wire have to survive that builder. Its banner select is the first use of
// eq.<bool>, is.null and order anywhere in the dashboard; nothing else proves
// those paths. A select the builder rejects is swallowed by the popover on
// purpose (an older store is not an error there), which would mean no banner
// ever posts and nothing anywhere says why. The strings below are what
// dashboard/src/store-client.mjs emits for the calls in compact.js;
// dashboard/test/store-client.test.mjs pins the same string from the client side.
describe('the wire form compact.js puts on the local API', () => {
  let db, schema

  before(async () => {
    db = await newStore(allFiles())
    schema = await Schema.load(db)
    await onboard(db, 'gemini-app', 'Google AI Pro', 3)
  })

  // .eq("status","pending").eq("is_due",true).is("notified_at",null).order("due_at",{ascending:true})
  const bannerSelect = () => buildGet(schema, 'renewal_queue', new URLSearchParams(
    'select=*&status=eq.pending&is_due=eq.true&notified_at=is.null&order=due_at.asc'))
  const bannerRows = async () => { const { sql, bind } = bannerSelect(); return (await db.query(sql, bind)).rows }

  test('the banner select binds eq.true and is.null and returns the due, unposted review', async () => {
    const rows = await bannerRows()
    assert.equal(rows.length, 1, 'three days out: t-7 is due, t-1 is not')
    const r = rows[0]
    assert.equal(r.notified_at, null)
    assert.equal(r.is_due, true)
    assert.equal(r.status, 'pending')
    // every field renewalBannerText reads
    for (const c of ['review_id', 'label', 'renewal_on', 'price', 'provider', 'primary_tool']) {
      assert.ok(c in r, `banner text needs renewal_queue.${c}`)
    }
    assert.equal(r.primary_tool, 'Gemini')
  })

  test('mark_review_notified through buildRpc, then the same select is empty', async () => {
    const [{ review_id }] = await bannerRows()
    const { sql, bind } = await buildRpc(db, 'mark_review_notified', { p_review_id: review_id })
    assert.match(sql, /p_review_id =>/)
    const r = await db.query(sql, bind)
    assert.equal(r.rows.length, 1)
    assert.ok(r.rows[0].notified_at instanceof Date)
    assert.equal((await bannerRows()).length, 0, 'a posted banner drops out of the select')
  })

  test('strip_alerts is a relation the builder knows, with the columns compact.js reads', async () => {
    const { sql, bind } = buildGet(schema, 'strip_alerts', new URLSearchParams('select=*'))
    const { rows } = await db.query(sql, bind)
    const row = rows.find(r => r.tool === 'Gemini')
    assert.deepEqual(row, { tool: 'Gemini', overflow_active: false, renewal_marked: true, renewal_overdue: false })
  })
})
