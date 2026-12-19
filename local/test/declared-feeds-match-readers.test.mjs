// Tests for migration 62: a pool declares the clock and the feed it really has.
//
// Two declarations disagreed with the readers:
//
//  * Antigravity's `Partner models` was a rolling 5-hour window. `agy usage`
//    reports two partner buckets, `3p-5h` and `3p-weekly`, and the reader writes
//    the weekly one (helper/src/readers/antigravity.mjs). A weekly percent with
//    a weekly reset time was therefore paced against a 5-hour clock.
//
//  * Claude Code and Claude Enterprise each declared `reset credits` as
//    api_endpoint. No reader writes that pool: the CLI's get_usage reply carries
//    no reset-credit field. A pool that claims an automatic feed it does not
//    have is waited on forever; it is typed in until a reader exists.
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
const MIGRATION_62 = '20260701000062_declared_feeds_match_readers.sql'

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
  await db.query(`insert into auth.users(id,email) values ($1,'t@local') on conflict do nothing`, [UID])
  await db.exec(readFileSync(join(REPO, 'db', 'seed.sql'), 'utf8'))
  return db
}

const template = async (db, slug, label) => (await db.query(
  `select t.method::text, t.feasibility::text, t.reset_kind::text, t.source_locator,
          extract(epoch from t.reset_interval)::int as interval_s
     from catalog_bucket_templates t join tool_catalog c on c.id = t.catalog_id
    where c.slug = $1 and t.label = $2`, [slug, label])).rows[0]

const bucket = async (db, toolId, label) => (await db.query(
  `select b.id, extract(epoch from b.reset_interval)::int as interval_s,
          s.method::text, s.feasibility::text, s.cadence_seconds
     from limit_buckets b left join ingestion_sources s on s.bucket_id = b.id
    where b.tool_id = $1 and b.label = $2`, [toolId, label])).rows[0]

const WEEK = 7 * 86400
const FIVE_HOURS = 5 * 3600

describe('migration 62: declared feeds match the readers', () => {
  let db, agyId, ccId, ceId
  before(async () => {
    db = await newStore()
    agyId = (await db.query(`select instantiate_tool('antigravity') as id`)).rows[0].id
    ccId = (await db.query(`select instantiate_tool('claude-code') as id`)).rows[0].id
    ceId = (await db.query(`select instantiate_tool('claude-enterprise') as id`)).rows[0].id
  })

  test("Antigravity's Partner models is a 7-day window on a fresh store", async () => {
    assert.equal((await template(db, 'antigravity', 'Partner models')).interval_s, WEEK)
    assert.equal((await bucket(db, agyId, 'Partner models')).interval_s, WEEK)
  })

  test("Antigravity's two Gemini windows keep their own clocks", async () => {
    assert.equal((await bucket(db, agyId, 'Gemini · 5-hour')).interval_s, FIVE_HOURS)
    assert.equal((await bucket(db, agyId, 'Gemini · weekly')).interval_s, WEEK)
  })

  test("Claude's reset credits are typed in, on both accounts", async () => {
    for (const [slug, id] of [['claude-code', ccId], ['claude-enterprise', ceId]]) {
      const t = await template(db, slug, 'reset credits')
      assert.equal(t.method, 'manual', `${slug} template`)
      assert.equal(t.feasibility, 'manual', `${slug} template`)
      const b = await bucket(db, id, 'reset credits')
      assert.equal(b.method, 'manual', `${slug} pool`)
    }
  })

  test("the pools the claude CLI does report stay helper-fed", async () => {
    for (const id of [ccId, ceId]) {
      for (const label of ['5-hour window', 'weekly cap', 'weekly cap · Fable', 'extra allowance']) {
        const b = await bucket(db, id, label)
        assert.equal(b.method, 'api_endpoint', label)
        assert.equal(b.cadence_seconds, 300, label)
      }
    }
  })

  test("ChatGPT's reset credits stay helper-fed: codex does report them", async () => {
    const { rows: [{ id }] } = await db.query(`select instantiate_tool('chatgpt') as id`)
    assert.equal((await bucket(db, id, 'reset credits')).method, 'api_endpoint')
    assert.equal((await template(db, 'chatgpt', 'reset credits')).method, 'api_endpoint')
  })

  test('a store that already carries the old declarations is corrected', async () => {
    await db.query(
      `update limit_buckets set reset_interval = interval '5 hours'
        where tool_id = $1 and label = 'Partner models'`, [agyId])
    await db.query(
      `update ingestion_sources s set method = 'api_endpoint', feasibility = 'easy'
         from limit_buckets b where b.id = s.bucket_id
          and b.tool_id = any($1::uuid[]) and b.label = 'reset credits'`, [[ccId, ceId]])
    assert.equal((await bucket(db, agyId, 'Partner models')).interval_s, FIVE_HOURS, 'set back')
    assert.equal((await bucket(db, ccId, 'reset credits')).method, 'api_endpoint', 'set back')

    await db.exec(readFileSync(join(MIG, MIGRATION_62), 'utf8'))

    assert.equal((await bucket(db, agyId, 'Partner models')).interval_s, WEEK)
    assert.equal((await bucket(db, ccId, 'reset credits')).method, 'manual')
    assert.equal((await bucket(db, ceId, 'reset credits')).method, 'manual')
  })

  test('re-running it changes nothing', async () => {
    const snap = async () => ({
      t: (await db.query(`select id, method, feasibility, reset_interval::text, source_locator from catalog_bucket_templates order by id`)).rows,
      b: (await db.query(`select id, reset_interval::text from limit_buckets order by id`)).rows,
      s: (await db.query(`select id, method, feasibility, locator, cadence_seconds from ingestion_sources order by id`)).rows,
    })
    const before = await snap()
    await db.exec(readFileSync(join(MIG, MIGRATION_62), 'utf8'))
    assert.deepEqual(await snap(), before)
  })

  test("a Partner models pool someone re-clocked by hand to something else is left alone", async () => {
    // Only the shipped 5-hour default is corrected. A deliberate edit survives.
    await db.query(
      `update limit_buckets set reset_interval = interval '1 day'
        where tool_id = $1 and label = 'Partner models'`, [agyId])
    await db.exec(readFileSync(join(MIG, MIGRATION_62), 'utf8'))
    assert.equal((await bucket(db, agyId, 'Partner models')).interval_s, 86400)
  })

  test('fresh and migrated stores agree: seed.sql carries no template migration 62 would change', async () => {
    // Migrations apply before seed.sql, so a template seed.sql creates is never
    // seen by a migration's UPDATE on a fresh store. If seed still declared the
    // old values, a fresh store would differ from an upgraded one.
    const fresh = await newStore()
    for (const slug of ['claude-code', 'claude-enterprise']) {
      assert.equal((await template(fresh, slug, 'reset credits')).method, 'manual', slug)
    }
    assert.equal((await template(fresh, 'antigravity', 'Partner models')).interval_s, WEEK)
    // Claude Code's windows name the reader that feeds them, as migration 59
    // set them on existing stores.
    for (const label of ['5-hour window', 'weekly cap', 'weekly cap · Fable']) {
      assert.match((await template(fresh, 'claude-code', label)).source_locator, /get_usage/, label)
    }
  })
})
