// Tests for migration 52: restate the plan after a downgrade or upgrade. [TT-084]
//
// Owner ruling (Sean, 2026-09-13): a decided downgrade or upgrade review lets
// him restate the plan. An effective date today or in the past is WRITTEN
// through the period chain so every day keeps the price it was billed at; a
// future date is SCHEDULED in pending_* and settles on its own day.
//
// What these lock down:
//   * decide_renewal_review still records only: no period, no price, no
//     restated_at moves;
//   * a past effective date splits the chain at that date, today forks at
//     today, the open period's own start day amends in place;
//   * a future date lands in pending_* (label and cadence included) and
//     settle_pending_plan_changes writes it as of its own date, once;
//   * a date before the open period's start removes the superseded tail and
//     re-opens from that date, chain still sound;
//   * every guard raises: the earliest period, a cancelled gap, a future date
//     handed to update_subscription_plan, a 'keep' review, a cancelled plan;
//   * an identical plan writes nothing but still stamps restated_at;
//   * exactly one update_subscription_plan exists and the 8-arg call resolves;
//   * re-running migration 52 is inert.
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
const MIGRATION_52 = '20260701000052_restate_plan.sql'

const allFiles = () => readdirSync(MIG).filter(f => f.endsWith('.sql')).sort()

async function newStore() {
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
  for (const f of allFiles()) await db.exec(readFileSync(join(MIG, f), 'utf8'))
  await db.query(`insert into auth.users(id,email) values ($1,'t@local') on conflict do nothing`, [UID])
  await db.exec(readFileSync(join(REPO, 'supabase', 'seed.sql'), 'utf8'))
  return db
}

// The Agent Opus shape: Max at $129/mo, anchored `anchorDaysAgo` days back so
// the initial period (migration 38 opens it at the billing anchor) begins
// well before any date a test restates as of. Then the t-7 / t-1 reviews are
// raised the way every dashboard load does.
async function maxSub(db, { label = 'Max', plan = 'agent-opus-max', price = 129, anchorDaysAgo = 40 } = {}) {
  const id = (await db.query(
    `insert into subscriptions (label, provider, catalog_plan_id, cadence, price, billing_anchor, managed_via, user_id)
     values ($1, 'Anthropic', $2, 'monthly'::billing_cadence, $3, current_date - $4::int,
             'provider_direct'::billing_channel, $5) returning id`,
    [label, plan, price, anchorDaysAgo, UID])).rows[0].id
  await db.query('select generate_renewal_reviews()')
  return id
}

const reviews = async (db, subId) => (await db.query(`
  select id, kind::text, status::text, decision::text, restated_at
    from renewal_reviews where subscription_id = $1 order by due_at`, [subId])).rows

async function decideAll(db, subId, decision) {
  for (const r of await reviews(db, subId)) {
    await db.query('select decide_renewal_review($1, $2::renewal_decision)', [r.id, decision])
  }
  return (await reviews(db, subId))[0].id
}

const periods = async (db, subId) => (await db.query(`
  select id, label, catalog_plan_id, price::numeric::float8 as price, cadence::text, reason::text,
         started_on::text, ended_on::text
    from subscription_periods where subscription_id = $1 order by started_on`, [subId])).rows

const sub = async (db, subId) => (await db.query(`
  select label, catalog_plan_id, cadence::text, price::numeric::float8 as price,
         status::text, edit_intent, edit_effective_on,
         pending_plan_id, pending_price::numeric::float8 as pending_price, pending_label,
         pending_cadence::text, pending_effective_on::text
    from subscriptions where id = $1`, [subId])).rows[0]

// current_date + n as the text the period columns come back as, computed in
// SQL so a test never disagrees with the store about what day it is.
const day = async (db, n) => (await db.query(`select (current_date + $1::int)::text d`, [n])).rows[0].d

const cost = async (db, subId, a, b) => Number((await db.query(
  'select tokenburn_subscription_cost_in_window($1, current_date + $2::int, current_date + $3::int) c',
  [subId, a, b])).rows[0].c)

// What a monthly plan at `price` costs across [current_date + a, current_date + b],
// by the migration 38 rule (price / days in that month, per day).
const expectMonthly = async (db, price, a, b) => Number((await db.query(`
  select round(sum($1::numeric / extract(day from (date_trunc('month', d) + interval '1 month - 1 day'))), 2) c
    from generate_series((current_date + $2::int)::timestamp, (current_date + $3::int)::timestamp, interval '1 day') d`,
  [price, a, b])).rows[0].c)

// Exactly one open row; every closed row is followed by one starting the next
// day, unless the successor is a 'reactivation' (migration 49's lawful gap);
// no two rows overlap.
async function chainSound(db, subId) {
  const rows = await periods(db, subId)
  assert.equal(rows.filter(r => r.ended_on === null).length, 1, 'exactly one open period')
  for (let i = 0; i < rows.length - 1; i++) {
    const a = rows[i], b = rows[i + 1]
    assert.notEqual(a.ended_on, null, `${a.started_on} must be closed when a later period exists`)
    assert.ok(a.ended_on >= a.started_on, 'a period cannot end before it began')
    assert.ok(b.started_on > a.ended_on, `${b.started_on} overlaps the period ending ${a.ended_on}`)
    if (b.reason !== 'reactivation') {
      const next = (await db.query(`select ($1::date + 1)::text d`, [a.ended_on])).rows[0].d
      assert.equal(b.started_on, next, `gap between ${a.ended_on} and ${b.started_on}`)
    }
  }
  return rows
}

const restate = (db, reviewId, { label = 'Pro', plan = 'agent-opus-pro', cadence = 'monthly', price = 29, on = 0 } = {}) =>
  db.query(`select * from restate_subscription_plan($1, $2, $3, current_date, $4::billing_cadence, $5, current_date + $6::int)`,
    [reviewId, label, plan, cadence, price, on])

describe('restating the plan behind a decided review', () => {
  let db
  before(async () => { db = await newStore() })

  test('(1) decide_renewal_review still records and nothing else', async () => {
    const id = await maxSub(db)
    assert.equal((await reviews(db, id)).length, 2, 't-7 and t-1 raised')
    await decideAll(db, id, 'downgrade')
    assert.equal((await periods(db, id)).length, 1, 'no period moved')
    assert.equal((await sub(db, id)).price, 129, 'the price is still what the ledger said')
    for (const r of await reviews(db, id)) {
      assert.equal(r.decision, 'downgrade')
      assert.equal(r.status, 'acknowledged')
      assert.equal(r.restated_at, null)
    }
    const q = (await db.query('select restated_at from renewal_queue where subscription_id = $1', [id])).rows
    assert.equal(q.length, 2)
    assert.ok(q.every(r => r.restated_at === null), 'renewal_queue exposes restated_at, still null')
  })

  test('(2) a past effective date splits the chain on that day', async () => {
    const id = await maxSub(db)
    const reviewId = await decideAll(db, id, 'downgrade')
    const before = await cost(db, id, -10, -4)

    const { rows: [returned] } = await restate(db, reviewId, { on: -3 })
    assert.ok(returned.restated_at instanceof Date, 'the returned review carries restated_at')

    const rows = await chainSound(db, id)
    assert.equal(rows.length, 2)
    assert.equal(rows[0].reason, 'initial')
    assert.equal(rows[0].price, 129)
    assert.equal(rows[0].ended_on, await day(db, -4))
    assert.equal(rows[1].reason, 'plan_change')
    assert.equal(rows[1].started_on, await day(db, -3))
    assert.equal(rows[1].ended_on, null)
    assert.equal(rows[1].price, 29)
    assert.equal(rows[1].catalog_plan_id, 'agent-opus-pro')
    assert.equal(rows[1].label, 'Pro')

    const s = await sub(db, id)
    assert.equal(s.price, 29)
    assert.equal(s.label, 'Pro')
    assert.equal(s.edit_effective_on, null, 'consumed by the trigger')
    assert.equal(s.edit_intent, null)
    for (const c of ['pending_plan_id', 'pending_price', 'pending_label', 'pending_cadence', 'pending_effective_on']) {
      assert.equal(s[c], null, `${c} stays null on a dated write`)
    }

    // True Cost: the days before kept their $129, the days since bill at $29.
    assert.equal(await cost(db, id, -10, -4), before, 'days before the change keep the price they were billed at')
    assert.equal(await cost(db, id, -3, 0), await expectMonthly(db, 29, -3, 0))

    const rs = await reviews(db, id)
    assert.deepEqual(rs.map(r => r.kind), ['t_minus_7', 't_minus_1'])
    assert.ok(rs.every(r => r.restated_at instanceof Date), 'both sibling reviews are stamped')
  })

  test('(3) today forks at today, and (4) the same start day amends in place', async () => {
    const id = await maxSub(db)
    const reviewId = await decideAll(db, id, 'upgrade')

    await restate(db, reviewId, { on: 0 })
    let rows = await chainSound(db, id)
    assert.equal(rows.length, 2)
    assert.equal(rows[0].ended_on, await day(db, -1))
    assert.equal(rows[1].started_on, await day(db, 0))
    assert.equal(rows[1].price, 29)

    // A second change dated the day the open period began: one edit, not two.
    await restate(db, reviewId, { label: 'Pro annual', price: 290, cadence: 'annual', on: 0 })
    rows = await chainSound(db, id)
    assert.equal(rows.length, 2, 'no new row')
    assert.equal(rows[1].started_on, await day(db, 0))
    assert.equal(rows[1].price, 290)
    assert.equal(rows[1].cadence, 'annual')
    assert.equal(rows[1].label, 'Pro annual')
    assert.equal(rows[1].reason, 'plan_change', 'the amended row keeps its reason')
  })

  test('(5) a future date is scheduled, then settles on its own day', async () => {
    const id = await maxSub(db)
    const reviewId = await decideAll(db, id, 'downgrade')

    await restate(db, reviewId, { on: 5 })
    let s = await sub(db, id)
    assert.equal(s.price, 129, 'the current price keeps billing')
    assert.equal(s.pending_plan_id, 'agent-opus-pro')
    assert.equal(s.pending_price, 29)
    assert.equal(s.pending_label, 'Pro')
    assert.equal(s.pending_cadence, 'monthly')
    assert.equal(s.pending_effective_on, await day(db, 5))
    assert.equal((await periods(db, id)).length, 1, 'no period written yet')
    assert.ok((await reviews(db, id)).every(r => r.restated_at instanceof Date), 'scheduling counts as restating')

    // A later schedule overwrites the earlier one.
    await restate(db, reviewId, { label: 'Pro yearly', cadence: 'annual', price: 290, on: 9 })
    s = await sub(db, id)
    assert.equal(s.pending_label, 'Pro yearly')
    assert.equal(s.pending_cadence, 'annual')
    assert.equal(s.pending_price, 290)
    assert.equal(s.pending_effective_on, await day(db, 9))

    // The schedule came due while the app was closed: it lands on its own day.
    await db.query('update subscriptions set pending_effective_on = current_date - 2 where id = $1', [id])
    assert.equal((await periods(db, id)).length, 1, 'moving the schedule is not material')
    await db.query('select generate_renewal_reviews()')

    const rows = await chainSound(db, id)
    assert.equal(rows.length, 2)
    assert.equal(rows[0].ended_on, await day(db, -3))
    assert.equal(rows[1].started_on, await day(db, -2))
    assert.equal(rows[1].reason, 'plan_change')
    assert.equal(rows[1].price, 290)
    assert.equal(rows[1].cadence, 'annual')
    assert.equal(rows[1].label, 'Pro yearly')
    s = await sub(db, id)
    assert.equal(s.price, 290)
    assert.equal(s.cadence, 'annual')
    for (const c of ['pending_plan_id', 'pending_price', 'pending_label', 'pending_cadence', 'pending_effective_on']) {
      assert.equal(s[c], null, `${c} cleared once settled`)
    }
    const again = (await db.query('select settle_pending_plan_changes() n')).rows[0].n
    assert.equal(again, 0, 'nothing left to settle')
  })

  test('(6) a date before the open period removes the superseded tail', async () => {
    const id = await maxSub(db)
    const reviewId = await decideAll(db, id, 'downgrade')

    await db.query(
      `select update_subscription_plan($1, 'Max', 'agent-opus-max', current_date, 'monthly'::billing_cadence, 149,
                                       current_date - 40, 'change'::edit_intent, current_date - 10)`, [id])
    let rows = await chainSound(db, id)
    assert.equal(rows.length, 2)
    assert.equal(rows[1].price, 149)
    assert.equal(rows[1].reason, 'price_change')
    assert.equal(rows[1].started_on, await day(db, -10))

    await restate(db, reviewId, { on: -15 })
    rows = await chainSound(db, id)
    assert.equal(rows.length, 2, 'the $149 row is gone')
    assert.ok(!rows.some(r => r.price === 149))
    assert.equal(rows[0].reason, 'initial')
    assert.equal(rows[0].price, 129)
    assert.equal(rows[0].ended_on, await day(db, -16))
    assert.equal(rows[1].started_on, await day(db, -15))
    assert.equal(rows[1].ended_on, null)
    assert.equal(rows[1].price, 29)
    assert.equal(rows[1].reason, 'plan_change')
    assert.equal(await cost(db, id, -15, 0), await expectMonthly(db, 29, -15, 0), 'no day still reads $149')
  })

  test('(7) the guards raise', async () => {
    const id = await maxSub(db)
    const downgrade = await decideAll(db, id, 'downgrade')

    // At or before the earliest recorded period, through the RPC and straight
    // through the trigger.
    await assert.rejects(() => restate(db, downgrade, { on: -40 }), /cannot restate as of .*earliest recorded period began on/)
    await assert.rejects(() => restate(db, downgrade, { on: -50 }), /cannot restate as of/)
    await assert.rejects(() => db.query(
      `select update_subscription_plan($1, 'Pro', 'agent-opus-pro', current_date, 'monthly'::billing_cadence, 29,
                                       current_date - 40, 'change'::edit_intent, current_date - 45)`, [id]),
      /cannot restate as of .*earliest recorded period began on/)

    // A future date handed straight to update_subscription_plan.
    await assert.rejects(() => db.query(
      `select update_subscription_plan($1, 'Pro', 'agent-opus-pro', current_date, 'monthly'::billing_cadence, 29,
                                       current_date - 40, 'change'::edit_intent, current_date + 1)`, [id]),
      /a future plan change is scheduled, not written/)
    // ...and the trigger refuses it even when the RPC is bypassed.
    await assert.rejects(() => db.query(
      `update subscriptions set price = 29, edit_effective_on = current_date + 1 where id = $1`, [id]),
      /cannot be written for a future date/)
    assert.equal((await periods(db, id)).length, 1, 'nothing was written by the refused calls')
    assert.equal((await sub(db, id)).price, 129)

    // A review decided as keep.
    const keepSub = await maxSub(db)
    const keep = await decideAll(db, keepSub, 'keep')
    await assert.rejects(() => restate(db, keep, { on: -3 }), /only a recorded downgrade or upgrade can be restated; this review says keep/)

    // A pending (undecided) review.
    const pendingSub = await maxSub(db)
    const pending = (await reviews(db, pendingSub))[0].id
    await assert.rejects(() => restate(db, pending, { on: -3 }), /only a recorded downgrade or upgrade can be restated/)

    // Inside a cancelled gap: cancelled at D, reactivated at D+10, restated at D+5.
    const gapSub = await maxSub(db)
    const gapReview = await decideAll(db, gapSub, 'downgrade')
    await db.query('select cancel_subscription($1, current_date - 20)', [gapSub])
    await db.query('select reactivate_subscription($1, current_date - 10)', [gapSub])
    await chainSound(db, gapSub)
    await assert.rejects(() => restate(db, gapReview, { on: -15 }), /the plan was not billing on .*\(cancelled .* to .*\)/)
    assert.equal((await periods(db, gapSub)).length, 2, 'the gap chain is untouched')

    // A subscription that is not active.
    const offSub = await maxSub(db)
    const offReview = await decideAll(db, offSub, 'downgrade')
    await db.query('select cancel_subscription($1, current_date - 1)', [offSub])
    await assert.rejects(() => restate(db, offReview, { on: 0 }), /only an active subscription can be restated; this one is canceled/)
    assert.equal((await reviews(db, offSub))[0].restated_at, null, 'a refused restate stamps nothing')
  })

  test('(6b) a superseded period after a reactivation gap can still be removed', async () => {
    // Cancelled at D-20, reactivated at D-10 (migration 49's lawful gap), then
    // a $149 change dated D-5. Restating $29 as of D-8 must delete the $149
    // row through tokenburn_keep_last_period, which now reads the gap before
    // the reactivation period as lawful rather than as damage.
    const id = await maxSub(db)
    const reviewId = await decideAll(db, id, 'downgrade')
    await db.query('select cancel_subscription($1, current_date - 20)', [id])
    await db.query('select reactivate_subscription($1, current_date - 10)', [id])
    await db.query(
      `select update_subscription_plan($1, 'Max', 'agent-opus-max', current_date, 'monthly'::billing_cadence, 149,
                                       current_date - 40, 'change'::edit_intent, current_date - 5)`, [id])
    let rows = await chainSound(db, id)
    assert.deepEqual(rows.map(r => [r.reason, r.price]), [['initial', 129], ['reactivation', 129], ['price_change', 149]])

    await restate(db, reviewId, { on: -8 })
    rows = await chainSound(db, id)
    assert.equal(rows.length, 3)
    assert.ok(!rows.some(r => r.price === 149), 'the $149 row is gone')
    assert.equal(rows[0].reason, 'initial')
    assert.equal(rows[0].ended_on, await day(db, -20), 'the cancellation stands')
    assert.equal(rows[1].reason, 'reactivation')
    assert.equal(rows[1].started_on, await day(db, -10))
    assert.equal(rows[1].ended_on, await day(db, -9))
    assert.equal(rows[2].reason, 'plan_change')
    assert.equal(rows[2].started_on, await day(db, -8))
    assert.equal(rows[2].ended_on, null)
    assert.equal(rows[2].price, 29)
    assert.equal(await cost(db, id, -19, -11), 0, 'the gap still costs nothing')
  })

  test('(8) an identical plan writes nothing but still counts as restated', async () => {
    const id = await maxSub(db)
    const reviewId = await decideAll(db, id, 'upgrade')
    // Already restated through the editor, dated today.
    await db.query(
      `select update_subscription_plan($1, 'Pro', 'agent-opus-pro', current_date, 'monthly'::billing_cadence, 29,
                                       current_date - 40, 'change'::edit_intent)`, [id])
    assert.equal((await periods(db, id)).length, 2)

    await restate(db, reviewId, { on: -3 })
    const rows = await chainSound(db, id)
    assert.equal(rows.length, 2, 'no new period')
    assert.equal(rows[1].started_on, await day(db, 0), "the editor's fork stands")
    assert.ok((await reviews(db, id)).every(r => r.restated_at instanceof Date))
  })

  test('(9) exactly one update_subscription_plan, and the 8-arg call still resolves', async () => {
    const { rows } = await db.query(`
      select pg_get_function_identity_arguments(p.oid) args
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'update_subscription_plan'`)
    assert.equal(rows.length, 1)
    assert.match(rows[0].args, /p_effective_on date$/)

    const id = await maxSub(db)
    const r = await db.query(
      `select price::numeric::float8 as price from update_subscription_plan($1, 'Pro', 'agent-opus-pro', current_date,
         'monthly'::billing_cadence, 29, current_date - 40, 'change'::edit_intent)`, [id])
    assert.equal(r.rows[0].price, 29)
    const rows2 = await chainSound(db, id)
    assert.equal(rows2.length, 2)
    assert.equal(rows2[1].started_on, await day(db, 0), 'no effective date means today, as before')
  })

  test('(10) re-running migration 52 is inert', async () => {
    const snapshot = async () => (await db.query(`
      select
        (select array_agg(column_name::text order by ordinal_position) from information_schema.columns
          where table_name = 'subscriptions') as sub_cols,
        (select array_agg(column_name::text order by ordinal_position) from information_schema.columns
          where table_name = 'renewal_reviews') as review_cols,
        (select array_agg(column_name::text order by ordinal_position) from information_schema.columns
          where table_name = 'renewal_queue') as queue_cols,
        (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname in
            ('update_subscription_plan', 'restate_subscription_plan', 'settle_pending_plan_changes',
             'generate_renewal_reviews', 'tokenburn_subscription_period_sync',
             'tokenburn_keep_last_period')) as fns,
        (select count(*)::int from subscriptions) as subs,
        (select count(*)::int from subscription_periods) as periods,
        (select count(*)::int from renewal_reviews) as reviews,
        (select count(*)::int from renewal_reviews where restated_at is not null) as restated`)).rows[0]

    const before = await snapshot()
    assert.equal(before.fns, 6, 'one of each')
    assert.ok(before.queue_cols.at(-1) === 'restated_at' && before.queue_cols.at(-2) === 'notified_at')
    await db.exec(readFileSync(join(MIG, MIGRATION_52), 'utf8'))
    assert.deepEqual(await snapshot(), before)
  })
})
