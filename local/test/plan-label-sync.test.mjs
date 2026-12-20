// Tests for migration 67: repair stale Google plan labels in-place without
// forking subscription_periods history, and align linked tools.plan.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const MIG = join(REPO, 'db', 'migrations')
const UID = '00000000-0000-4000-8000-000000000001'
const MIGRATION_67 = readFileSync(join(MIG, '20260701000067_sync_stale_plan_labels.sql'), 'utf8')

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

describe('migration 67: sync stale plan labels', () => {
  test('heals Google AI Pro (5TB) stuck on ultra20 in-place and updates linked tools.plan', async () => {
    const db = await newStore()
    try {
      const [{ subscription_id: subId }] = (await db.query(
        `select * from onboard_subscription(
           p_slug => 'google-flow',
           p_plan_label => 'Google AI Pro (5TB)',
           p_cadence => 'monthly',
           p_price => 19.99,
           p_plan_catalog_id => 'pro',
           p_catalog_as_of => current_date,
           p_billing_anchor => current_date - 10
         )`
      )).rows
      await db.query(
        `select onboard_tool_on_subscription('antigravity', $1)`,
        [subId]
      )
      // Simulate switching the catalog plan to ultra20 while label stayed stuck.
      await db.query(
        `update subscriptions
            set catalog_plan_id = 'ultra20',
                price = 199.99,
                edit_intent = 'correction'
          where id = $1`,
        [subId]
      )
      const beforePeriods = (await db.query(
        `select count(*)::int as n from subscription_periods where subscription_id = $1`,
        [subId]
      )).rows[0].n

      await db.exec(MIGRATION_67)

      const [sub] = (await db.query(`select label, catalog_plan_id, price::float8 as price from subscriptions where id = $1`, [subId])).rows
      assert.equal(sub.label, 'Google AI Ultra 20×')
      assert.equal(sub.catalog_plan_id, 'ultra20')
      assert.equal(sub.price, 199.99)

      const periods = (await db.query(
        `select label, ended_on from subscription_periods where subscription_id = $1 order by started_on`,
        [subId]
      )).rows
      assert.equal(periods.length, beforePeriods, 'correction must not fork a new period')
      assert.equal(periods.at(-1).label, 'Google AI Ultra 20×')

      const toolPlans = (await db.query(
        `select distinct tool_name, plan from bucket_status where tool_name in ('Antigravity', 'Google Flow') order by tool_name`
      )).rows
      assert.deepEqual(toolPlans, [
        { tool_name: 'Antigravity', plan: 'Google AI Ultra 20×' },
        { tool_name: 'Google Flow', plan: 'Google AI Ultra 20×' },
      ])
    } finally {
      await db.close()
    }
  })
})
