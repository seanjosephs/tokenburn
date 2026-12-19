// Tests for migration 65: what it repairs in a store that already has rows, and
// the rules it leaves behind. The behaviour a person sees (a free plan raises
// no review, the 31st survives a short month, a reactivated plan is warned
// again, a fresh pool forfeits) is in catalog-onboarding.test.mjs.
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
const MIGRATION_65 = readFileSync(join(MIG, '20260701000065_renewal_and_credit_fixes.sql'), 'utf8')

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
  for (const f of readdirSync(MIG).filter(f => f.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(join(MIG, f), 'utf8'))
  }
  await db.query(`insert into auth.users(id,email) values ($1,'t@local') on conflict do nothing`, [UID])
  await db.exec(readFileSync(join(REPO, 'db', 'seed.sql'), 'utf8'))
  return db
}

const rows = async (db, sql, args = []) => (await db.query(sql, args)).rows
const iso = (d) => d.toISOString().slice(0, 10)
// A last-billed date ten days back, on a day every month has.
const anchorTenDaysBack = () => {
  const d = new Date(Date.now() - 10 * 86400000)
  if (d.getUTCDate() > 28) d.setUTCDate(28)
  return iso(d)
}

async function addPlan(db, slug, { price, anchor = anchorTenDaysBack(), label = slug } = {}) {
  await db.query(`select onboard_subscription($1, $2, 'monthly', $3, null, null, $4)`, [slug, label, price, anchor])
    .catch(async () => db.query(
      `select onboard_subscription(p_slug => $1, p_plan_label => $2, p_cadence => 'monthly', p_price => $3, p_billing_anchor => $4)`,
      [slug, label, price, anchor]))
  const [sub] = await rows(db, `select * from subscriptions where label = $1 order by created_at desc limit 1`, [label])
  return sub
}
const reviews = (db, subId) => rows(db,
  `select kind, renewal_on::text, status, decision from renewal_reviews where subscription_id = $1 order by renewal_on, kind`, [subId])
const pool = async (db, toolName, label) => (await rows(db,
  `select b.* from limit_buckets b join tools t on t.id = b.tool_id where t.name = $1 and b.label = $2`, [toolName, label]))[0]

describe('migration 65: renewals and credit pools', () => {
  let db
  before(async () => { db = await newStore() })

  test('a new pool that resets is given a rule from its flag; a prepaid balance has none', async () => {
    await addPlan(db, 'google-flow', { price: 19.99, label: 'flow plan' })
    await addPlan(db, 'deepseek', { price: null, label: 'deepseek plan' })
    const flow = await pool(db, 'Google Flow', 'monthly credits')
    assert.deepEqual([flow.reset_kind, flow.rollover, flow.rollover_periods], ['fixed', false, 0])
    const balance = await pool(db, 'DeepSeek API', 'prepaid balance')
    assert.deepEqual([balance.reset_kind, balance.rollover_periods], ['none', null])
  })

  test('changing the flag alone moves the rule with it, both ways', async () => {
    const { id } = await pool(db, 'Google Flow', 'monthly credits')
    await db.query(`update limit_buckets set rollover = true where id = $1`, [id])
    assert.equal((await pool(db, 'Google Flow', 'monthly credits')).rollover_periods, 1)
    await db.query(`update limit_buckets set rollover = false where id = $1`, [id])
    assert.equal((await pool(db, 'Google Flow', 'monthly credits')).rollover_periods, 0)
  })

  test('a rule set on purpose is left exactly as written, null included', async () => {
    const { id } = await pool(db, 'Google Flow', 'monthly credits')
    await db.query(`update limit_buckets set rollover = true, rollover_periods = null where id = $1`, [id])
    assert.deepEqual((({ rollover, rollover_periods }) => [rollover, rollover_periods])(await pool(db, 'Google Flow', 'monthly credits')), [true, null])
    await db.query(`update limit_buckets set rollover_periods = 3 where id = $1`, [id])
    assert.equal((await pool(db, 'Google Flow', 'monthly credits')).rollover_periods, 3)
    // An update that touches neither leaves the rule alone.
    await db.query(`update limit_buckets set allotment = 1000 where id = $1`, [id])
    assert.equal((await pool(db, 'Google Flow', 'monthly credits')).rollover_periods, 3)
    await db.query(`update limit_buckets set rollover = false where id = $1`, [id])
  })

  test('an existing store: pools that reset and carry no rule get one, prepaid balances and set rules do not change', async () => {
    await addPlan(db, 'elevenlabs', { price: 22, label: 'eleven plan' })
    // The state a store was in before this migration: no trigger, no rule.
    await db.exec(`alter table limit_buckets disable trigger limit_buckets_rollover_rule`)
    const flow = await pool(db, 'Google Flow', 'monthly credits')
    const eleven = await pool(db, 'ElevenLabs', 'monthly credits')
    await db.query(`update limit_buckets set rollover_periods = null, rollover = false where id = $1`, [flow.id])
    await db.query(`update limit_buckets set rollover_periods = null, rollover = true where id = $1`, [eleven.id])
    const topUp = await pool(db, 'ElevenLabs', 'top-up credits')
    await db.query(`update limit_buckets set rollover_periods = 2 where id = $1`, [topUp.id])
    await db.exec(`alter table limit_buckets enable trigger limit_buckets_rollover_rule`)

    await db.exec(MIGRATION_65)
    assert.equal((await pool(db, 'Google Flow', 'monthly credits')).rollover_periods, 0, 'flag off: forfeits')
    assert.equal((await pool(db, 'ElevenLabs', 'monthly credits')).rollover_periods, 1, 'flag on: one more cycle')
    assert.equal((await pool(db, 'ElevenLabs', 'top-up credits')).rollover_periods, 2, 'a rule already set is kept')
    assert.equal((await pool(db, 'DeepSeek API', 'prepaid balance')).rollover_periods, null, 'no reset, no rule')
    await db.exec(MIGRATION_65)
    assert.equal((await pool(db, 'ElevenLabs', 'monthly credits')).rollover_periods, 1, 'a second run changes nothing')
  })

  test('an existing store: reviews already pending on a free plan are dismissed, and none are raised again', async () => {
    const paid = await addPlan(db, 'suno', { price: 10, label: 'suno plan' })
    await db.query(`select generate_renewal_reviews()`)
    assert.deepEqual((await reviews(db, paid.id)).map(r => r.status), ['pending', 'pending'])
    // The plan becomes free with its reviews still pending, as a store had them.
    await db.query(`update subscriptions set price = 0 where id = $1`, [paid.id])
    await db.exec(MIGRATION_65)
    assert.deepEqual((await reviews(db, paid.id)).map(r => r.status), ['dismissed', 'dismissed'])
    assert.equal((await rows(db, `select generate_renewal_reviews() as n`))[0].n, 0)
    assert.deepEqual((await reviews(db, paid.id)).map(r => r.status), ['dismissed', 'dismissed'])
  })

  test('a plan whose price is not known still raises its reviews', async () => {
    const sub = await addPlan(db, 'luma', { price: null, label: 'luma plan' })
    await db.query(`select generate_renewal_reviews()`)
    assert.deepEqual((await reviews(db, sub.id)).map(r => [r.kind, r.status]), [['t_minus_7', 'pending'], ['t_minus_1', 'pending']])
  })

  test('a plan made paid again gets the same two reviews back, not a second pair', async () => {
    const [sub] = await rows(db, `select * from subscriptions where label = 'suno plan'`)
    await db.query(`update subscriptions set price = 10 where id = $1`, [sub.id])
    await db.query(`select generate_renewal_reviews()`)
    assert.deepEqual((await reviews(db, sub.id)).map(r => r.status), ['pending', 'pending'])
  })

  test('only an undecided review for the next renewal is reopened', async () => {
    const sub = await addPlan(db, 'recraft', { price: 12, label: 'recraft plan' })
    await db.query(`select generate_renewal_reviews()`)
    const [{ next }] = await rows(db, `select tokenburn_next_renewal($1::date, 'monthly')::text as next`, [sub.billing_anchor])
    // A review for a cycle long past, dismissed: it is history and stays so.
    await db.query(
      `insert into renewal_reviews (subscription_id, kind, renewal_on, due_at, status, user_id)
       values ($1, 't_minus_7', $2::date - 365, ($2::date - 372)::timestamptz, 'dismissed', $3)`, [sub.id, next, UID])
    // The next cycle: one review answered and one dismissed by a cancel.
    await db.query(
      `update renewal_reviews set status = 'acknowledged', decision = 'keep', decided_at = now()
        where subscription_id = $1 and kind = 't_minus_7' and renewal_on = $2`, [sub.id, next])
    await db.query(
      `update renewal_reviews set status = 'dismissed' where subscription_id = $1 and kind = 't_minus_1' and renewal_on = $2`, [sub.id, next])
    await db.query(`select generate_renewal_reviews()`)
    const after = await reviews(db, sub.id)
    assert.deepEqual(after.map(r => [r.kind, r.status, r.decision]), [
      ['t_minus_7', 'dismissed', null],
      ['t_minus_7', 'acknowledged', 'keep'],
      ['t_minus_1', 'pending', null],
    ])
  })
})
