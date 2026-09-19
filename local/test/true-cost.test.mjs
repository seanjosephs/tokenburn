// Regression tests for True Cost (migration 38).
//
// Two defects these lock down:
//   1. A subscription created via onboard_subscription / attach_subscription_to_tools
//      had no subscription_periods row at all, so its true cost was exactly $0.
//   2. The daily rate divided by a 30-day month and a 360-day year, so January
//      over-billed by 3.33%, February under-billed by 6.67%, and a year by 1.39%.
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

let db
before(async () => {
  db = await PGlite.create({ extensions: { pgcrypto } })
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
  await db.exec(readFileSync(join(REPO, 'supabase', 'seed.sql'), 'utf8'))
})

const cost = async (id, a, b) => Number((await db.query(
  'select tokenburn_subscription_cost_in_window($1,$2::date,$3::date) c', [id, a, b])).rows[0].c)

// A subscription with one open period covering all of history, so the proration
// arithmetic is isolated from the period-boundary logic.
// subscription_cadence_shape (migration 21): a prepaid wallet has no renewal date,
// so cadence 'none' must carry a null billing_anchor.
async function spanning(cadence, price) {
  const anchor = cadence === 'none' ? null : '2020-01-01'
  const id = (await db.query(
    `insert into subscriptions (label,provider,cadence,price,billing_anchor,managed_via,user_id)
     values ('t','T',$1::billing_cadence,$2,$3::date,'provider_direct'::billing_channel,$4)
     returning id`, [cadence, price, anchor, UID])).rows[0].id
  await db.query(`update subscription_periods set started_on = date '2020-01-01' where subscription_id = $1`, [id])
  return id
}

describe('the initial period exists on creation', () => {
  test('onboard_subscription opens a period, so cost is not zero', async () => {
    const r = await db.query(
      `select * from onboard_subscription('claude-code','Max','monthly'::billing_cadence,200,null,null,date '2026-08-01')`)
    const id = r.rows[0].subscription_id
    const n = (await db.query(
      'select count(*)::int n from subscription_periods where subscription_id=$1', [id])).rows[0].n
    assert.equal(n, 1, 'a new subscription must record its opening period')
    assert.equal(await cost(id, '2026-08-01', '2026-08-31'), 200)
  })

  test('attach_subscription_to_tools opens exactly one period, not two', async () => {
    const tool = (await db.query(`select instantiate_tool('gemini-app') id`)).rows[0].id
    await db.query(
      `select public.attach_subscription_to_tools(array[$1]::uuid[],'GemPro','monthly'::billing_cadence,
        20,null,null,date '2026-08-05','provider_direct'::billing_channel,null)`, [tool])
    const n = (await db.query(
      `select count(p.*)::int n from subscriptions s join subscription_periods p on p.subscription_id=s.id
       where s.label='GemPro'`)).rows[0].n
    assert.equal(n, 1)
  })

  test('a plan change still forks the period rather than duplicating it', async () => {
    const r = await db.query(
      `select * from onboard_subscription('cursor','Base','monthly'::billing_cadence,20,null,null,date '2026-08-01')`)
    const id = r.rows[0].subscription_id
    await db.query(
      `select public.update_subscription_plan($1,'Base','Bigger',date '2026-08-01',
        'monthly'::billing_cadence,40,null,'change'::edit_intent)`, [id])
    const rows = (await db.query(
      `select price, ended_on, reason from subscription_periods
       where subscription_id=$1 order by started_on`, [id])).rows
    assert.equal(rows.length, 2)
    assert.equal(rows[0].reason, 'initial')
    assert.notEqual(rows[0].ended_on, null, 'the old period must be closed')
    assert.equal(rows[1].reason, 'plan_change')
    assert.equal(rows[1].ended_on, null, 'the new period must be open')
  })
})

describe('proration follows the real calendar', () => {
  let monthly, annual
  before(async () => { monthly = await spanning('monthly', 200); annual = await spanning('annual', 2400) })

  // A $200/month plan costs $200 in every month, whatever its length.
  for (const [label, a, b] of [
    ['January (31 days)', '2026-01-01', '2026-01-31'],
    ['February (28 days)', '2026-02-01', '2026-02-28'],
    ['April (30 days)', '2026-04-01', '2026-04-30'],
    ['February in a leap year (29 days)', '2028-02-01', '2028-02-29'],
  ]) {
    test(`monthly $200 bills exactly $200 for ${label}`, async () => {
      assert.equal(await cost(monthly, a, b), 200)
    })
  }

  test('monthly $200 bills $2400 across a full year', async () => {
    assert.equal(await cost(monthly, '2026-01-01', '2026-12-31'), 2400)
  })

  test('annual $2400 bills $2400 across a full year', async () => {
    assert.equal(await cost(annual, '2026-01-01', '2026-12-31'), 2400)
  })

  test('annual $2400 bills $2400 across a leap year too', async () => {
    assert.equal(await cost(annual, '2028-01-01', '2028-12-31'), 2400)
  })

  test('annual $2400 prorates a 30-day window at 365ths, not 360ths', async () => {
    assert.equal(await cost(annual, '2026-03-01', '2026-03-30'), +(2400 * 30 / 365).toFixed(2))
  })

  test("cadence 'none' is a prepaid wallet and contributes nothing", async () => {
    const id = await spanning('none', 500)
    assert.equal(await cost(id, '2026-01-01', '2026-01-31'), 0)
  })
})

describe('zero is not free (migration 39)', () => {
  test('a paid plan with periods reports its real cost', async () => {
    const r = await db.query(
      `select * from onboard_subscription('chatgpt','UltraX','monthly'::billing_cadence,200,null,null,date '2026-08-01')`)
    assert.equal(await cost(r.rows[0].subscription_id, '2026-08-01', '2026-08-31'), 200)
  })

  test('a genuinely free plan still reports 0, not null', async () => {
    const r = await db.query(
      `select * from onboard_subscription('perplexity-api','Free','monthly'::billing_cadence,0,null,null,date '2026-08-01')`)
    const c = (await db.query('select tokenburn_subscription_cost_in_window($1,$2::date,$3::date) c',
      [r.rows[0].subscription_id, '2026-08-01', '2026-08-31'])).rows[0].c
    assert.notEqual(c, null, 'a priced-at-zero plan has periods and must report 0, not null')
    assert.equal(Number(c), 0)
  })

  test('a subscription with no periods reports NULL, so it cannot read as free', async () => {
    const id = (await db.query(
      `insert into subscriptions (label,provider,cadence,price,billing_anchor,managed_via,user_id)
       values ('Orphan','T','monthly'::billing_cadence,200,date '2026-08-01','provider_direct'::billing_channel,$1)
       returning id`, [UID])).rows[0].id
    // reach the pre-migration-38 state deliberately; the guard below is what
    // stops a user getting here by hand.
    await db.exec('alter table subscription_periods disable trigger subscription_periods_keep_last')
    await db.query('delete from subscription_periods where subscription_id=$1', [id])
    await db.exec('alter table subscription_periods enable trigger subscription_periods_keep_last')
    const c = (await db.query('select tokenburn_subscription_cost_in_window($1,$2::date,$3::date) c',
      [id, '2026-08-01', '2026-08-31'])).rows[0].c
    assert.equal(c, null, 'no periods must be null, because Number(null) is 0 and 0 renders as "free"')
  })

  test('the last remaining period cannot be deleted', async () => {
    const r = await db.query(
      `select * from onboard_subscription('deepseek','Base','monthly'::billing_cadence,30,null,null,date '2026-08-01')`)
    const id = r.rows[0].subscription_id
    await assert.rejects(
      () => db.query('delete from subscription_periods where subscription_id=$1', [id]),
      /refusing to delete the last period/)
    assert.equal(await cost(id, '2026-08-01', '2026-08-31'), 30, 'cost survives the refused delete')
  })

  test('deleting the subscription itself still cascades its periods away', async () => {
    const r = await db.query(
      `select * from onboard_subscription('runway','Base','monthly'::billing_cadence,15,null,null,date '2026-08-01')`)
    const id = r.rows[0].subscription_id
    await db.query('delete from subscriptions where id=$1', [id])
    const n = (await db.query(
      'select count(*)::int n from subscription_periods where subscription_id=$1', [id])).rows[0].n
    assert.equal(n, 0, 'the guard must not block a genuine cascade')
  })
})

// -----------------------------------------------------------------------------
// Removal never destroys cost history (migration 43) [TT-061]
// -----------------------------------------------------------------------------
describe('removal is soft for anything carrying cost', () => {
  let sub
  before(async () => {
    sub = (await db.query(
      `insert into subscriptions (label,provider,cadence,price,billing_anchor,managed_via,catalog_plan_id,status,user_id)
       values ('Cancelled Plan','Acme','monthly'::billing_cadence,100,date '2026-01-01',
               'provider_direct'::billing_channel,'std','active',$1) returning id`, [UID])).rows[0].id
    await db.query(`update subscription_periods set started_on = date '2026-01-01' where subscription_id = $1`, [sub])
  })

  test('cancelling closes the open period instead of deleting it', async () => {
    const before = Number((await db.query(
      `select count(*) n from subscription_periods where subscription_id=$1`, [sub])).rows[0].n)
    await db.query(`select cancel_subscription($1, date '2026-06-15')`, [sub])
    const rows = (await db.query(
      `select ended_on, reason from subscription_periods where subscription_id=$1`, [sub])).rows
    assert.equal(rows.length, before, 'no period was removed')
    assert.equal(rows[0].ended_on.toISOString().slice(0, 10), '2026-06-15')
    const s = (await db.query(`select status, canceled_at from subscriptions where id=$1`, [sub])).rows[0]
    assert.equal(s.status, 'canceled')
    assert.ok(s.canceled_at, 'canceled_at is stamped')
  })

  test('a window before the cancellation costs exactly what it always did', async () => {
    assert.equal(await cost(sub, '2026-01-01', '2026-01-31'), 100)
  })

  test('a window after the cancellation costs 0 — the plan stopped billing', async () => {
    assert.equal(await cost(sub, '2026-07-01', '2026-07-31'), 0)
  })

  test('a window straddling the cancellation is prorated to the day it ended', async () => {
    // 15 of June's 30 days at $100/mo.
    assert.equal(await cost(sub, '2026-06-01', '2026-06-30'), 50)
  })

  test('cancelling twice is a no-op, not a second closed period', async () => {
    await db.query(`select cancel_subscription($1, date '2026-08-01')`, [sub])
    const rows = (await db.query(
      `select ended_on from subscription_periods where subscription_id=$1`, [sub])).rows
    assert.equal(rows.length, 1)
    assert.equal(rows[0].ended_on.toISOString().slice(0, 10), '2026-06-15', 'the original end date stands')
  })

  test('editing a cancelled plan amends its history — it never re-opens it', async () => {
    // Without the status guard the sync trigger's `not found` branch mints a
    // fresh 'initial' period, and because the cost function reads 'initial' as
    // unbounded to the LEFT, that one row re-bills the plan across all history.
    await db.query(
      `select * from update_subscription_plan($1,'Cancelled Plan (renamed)','std',date '2026-08-10',
        'monthly'::billing_cadence,100,date '2026-01-01','change'::edit_intent)`, [sub])
    const rows = (await db.query(
      `select label, ended_on from subscription_periods where subscription_id=$1`, [sub])).rows
    assert.equal(rows.length, 1, 'no period was opened')
    assert.equal(rows[0].label, 'Cancelled Plan (renamed)', 'the closed period took the new label')
    assert.equal(await cost(sub, '2026-07-01', '2026-07-31'), 0, 'still costs nothing after cancellation')
  })

  test('retiring a tool keeps its readings and its credit grants', async () => {
    const tool = (await db.query(
      `insert into tools (name,provider,plan,user_id) values ('Retired','Acme','Std',$1) returning id`, [UID])).rows[0].id
    const bucket = (await db.query(
      `insert into limit_buckets (tool_id,label,kind,reset_kind,intent,feed_style,unit,rollover,user_id)
       values ($1,'credits','prepaid_balance','none','conserve','snapshot','credits',true,$2) returning id`,
      [tool, UID])).rows[0].id
    await db.query(`insert into readings (bucket_id,measured_at,remaining_amount,via,confidence,user_id)
                    values ($1, now(), 500, 'manual', 'manual', $2)`, [bucket, UID])
    await db.query(`insert into credit_grants (bucket_id,origin,granted_on,amount,unit,cost,user_id)
                    values ($1,'purchase',current_date,500,'credits',20,$2)`, [bucket, UID])

    await db.query(`select retire_tool($1)`, [tool])

    const after = (await db.query(
      `select (select count(*) from readings where bucket_id=$1) r,
              (select count(*) from credit_grants where bucket_id=$1) g,
              (select is_active from tools where id=$2) tool_active,
              (select is_active from limit_buckets where id=$1) bucket_active`, [bucket, tool])).rows[0]
    assert.equal(after.tool_active, false)
    assert.equal(after.bucket_active, false)
    assert.equal(Number(after.r), 1, 'readings survive — deleting the tool would cascade them away')
    assert.equal(Number(after.g), 1, 'credit grants survive — that is money the user typed in')
  })

  test('a period in the MIDDLE of a chain cannot be deleted — it would open a gap', async () => {
    const s2 = (await db.query(
      `insert into subscriptions (label,provider,cadence,price,billing_anchor,managed_via,status,user_id)
       values ('Chain','Acme','monthly'::billing_cadence,100,date '2026-01-01',
               'provider_direct'::billing_channel,'active',$1) returning id`, [UID])).rows[0].id
    await db.query(`update subscription_periods set started_on=date '2026-01-01', ended_on=date '2026-01-31'
                    where subscription_id=$1`, [s2])
    await db.query(`insert into subscription_periods (subscription_id,label,price,cadence,started_on,ended_on,reason,user_id)
                    values ($1,'Chain',200,'monthly','2026-02-01','2026-02-28','price_change',$2)`, [s2, UID])
    await db.query(`insert into subscription_periods (subscription_id,label,price,cadence,started_on,reason,user_id)
                    values ($1,'Chain',300,'monthly','2026-03-01','price_change',$2)`, [s2, UID])
    const mid = (await db.query(
      `select id from subscription_periods where subscription_id=$1 and started_on=date '2026-02-01'`, [s2])).rows[0].id
    await assert.rejects(
      () => db.query(`delete from subscription_periods where id=$1`, [mid]),
      /would leave a gap/,
      'the guard counted rows before; coverage is what actually matters')
  })
})

// -----------------------------------------------------------------------------
// null means unknown; 0 means it genuinely cost nothing (migrations 39 + 43)
// -----------------------------------------------------------------------------
// Deliberately NOT using the Number()-coercing `cost` helper: Number(null) is 0,
// which is the exact coercion that hid this distinction in the first place.
const rawCost = async (id, a, b) => (await db.query(
  'select tokenburn_subscription_cost_in_window($1,$2::date,$3::date) c', [id, a, b])).rows[0].c

describe('a cancelled plan costs nothing after it ends — it is not unknown', () => {
  let sub
  before(async () => {
    sub = (await db.query(
      `insert into subscriptions (label,provider,cadence,price,billing_anchor,managed_via,status,user_id)
       values ('Ended','Acme','monthly'::billing_cadence,100,date '2026-01-01',
               'provider_direct'::billing_channel,'active',$1) returning id`, [UID])).rows[0].id
    await db.query(`update subscription_periods set started_on = date '2026-01-01' where subscription_id=$1`, [sub])
    await db.query(`select cancel_subscription($1, date '2026-06-15')`, [sub])
  })

  test('a window after the cancellation is 0, never null', async () => {
    // null sends app.js back to the flat monthly price, so a cancelled $100/mo
    // plan would keep reporting ~$100/mo forever — the confidently-wrong number
    // migration 39 exists to abolish, arriving through cancellation instead.
    const c = await rawCost(sub, '2026-09-01', '2026-09-30')
    assert.notEqual(c, null, 'null here would resurrect the flat price')
    assert.equal(Number(c), 0)
  })

  test('a subscription with no history at all is still null — migration 39 stands', async () => {
    const bare = (await db.query(
      `insert into subscriptions (label,provider,cadence,price,billing_anchor,managed_via,status,user_id)
       values ('No history','Acme','monthly'::billing_cadence,100,date '2026-01-01',
               'provider_direct'::billing_channel,'active',$1) returning id`, [UID])).rows[0].id
    await db.query(`delete from subscriptions where id=$1 returning id`, [bare]) // cascade clears periods
    const gone = await rawCost(bare, '2026-01-01', '2026-01-31')
    assert.equal(gone, null, 'no rows at all is genuinely unknown')
  })

  test('a genuinely free plan is still 0, not null — migration 39 stands', async () => {
    const free = (await db.query(
      `insert into subscriptions (label,provider,cadence,price,billing_anchor,managed_via,status,user_id)
       values ('Free','Acme','monthly'::billing_cadence,0,date '2026-01-01',
               'provider_direct'::billing_channel,'active',$1) returning id`, [UID])).rows[0].id
    assert.equal(Number(await rawCost(free, '2026-01-01', '2026-01-31')), 0)
  })
})
