// Tests for migration 59: Claude Code declares what actually feeds it. [TT-090]
//
// Its templates said 'browser_extension' from when the extension scraped
// claude.ai. The extension has no claude.ai permission and no Claude reader;
// the helper feeds these pools. That stale declaration was not cosmetic — the
// dashboard picks who is asked to install the extension out of
// ingestion_sources.method, so a store with only ChatGPT and Claude Code was
// told to install an extension that cannot read either of them, forever.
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
const MIGRATION_59 = '20260701000059_claude_code_is_helper_fed.sql'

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

const methods = async (db, toolId) => (await db.query(
  `select b.label, s.method, s.cadence_seconds
     from ingestion_sources s join limit_buckets b on b.id = s.bucket_id
    where b.tool_id = $1 order by b.label`, [toolId])).rows

describe('migration 59: Claude Code is helper-fed', () => {
  let db, ccId
  // One store, one Claude Code: tools are unique per (user, catalog, name), so
  // instantiating it per test collides.
  before(async () => {
    db = await newStore()
    ccId = (await db.query(`select instantiate_tool('claude-code') as id`)).rows[0].id
  })

  test('every Claude Code pool the helper reads declares api_endpoint on a fresh store', async () => {
    const rows = await methods(db, ccId)
    assert.ok(rows.length >= 3, 'Claude Code brings its windows')
    // `reset credits` is the one pool no reader writes: the CLI does not report
    // the count, so migration 62 declares it typed in. Nothing may say the
    // extension feeds a Claude pool, which is what this migration is about.
    for (const r of rows) {
      assert.equal(r.method, r.label === 'reset credits' ? 'manual' : 'api_endpoint', r.label)
      assert.notEqual(r.method, 'browser_extension', r.label)
    }
  })

  test('the 15-minute horizon survives the method change', async () => {
    // Migration 57 states 300 on these templates, and a stated cadence wins
    // over the method-derived default. Changing the method must not quietly
    // hand Claude Code the browser_extension three-hour horizon.
    for (const r of await methods(db, ccId)) assert.equal(r.cadence_seconds, 300, r.label)
  })

  test('the tools the extension really reads are untouched', async () => {
    for (const slug of ['gemini-app', 'google-flow', 'heygen', 'agent-opus']) {
      const { rows: [{ id }] } = await db.query(`select instantiate_tool($1) as id`, [slug])
      const rows = await methods(db, id)
      assert.ok(rows.some(r => r.method === 'browser_extension'),
        `${slug} still expects the extension`)
    }
  })

  test('a store that already carries the old declaration is corrected', async () => {
    await db.query(
      `update ingestion_sources s set method = 'browser_extension'
         from limit_buckets b where b.id = s.bucket_id and b.tool_id = $1`, [ccId])
    assert.ok((await methods(db, ccId)).every(r => r.method === 'browser_extension'), 'set back')
    await db.exec(readFileSync(join(MIG, MIGRATION_59), 'utf8'))
    for (const r of await methods(db, ccId)) assert.equal(r.method, 'api_endpoint', r.label)
  })

  test('re-running it changes nothing', async () => {
    const before = await db.query(`select bucket_id, method, locator from ingestion_sources order by bucket_id`)
    await db.exec(readFileSync(join(MIG, MIGRATION_59), 'utf8'))
    const after = await db.query(`select bucket_id, method, locator from ingestion_sources order by bucket_id`)
    assert.deepEqual(after.rows, before.rows)
  })

  test('no catalog template still points the extension at claude.ai', async () => {
    const { rows } = await db.query(
      `select c.slug, t.label, t.method from catalog_bucket_templates t
         join tool_catalog c on c.id = t.catalog_id
        where t.method = 'browser_extension'`)
    const slugs = [...new Set(rows.map(r => r.slug))].sort()
    // Exactly the four the extension ships a reader for.
    assert.deepEqual(slugs, ['agent-opus', 'gemini-app', 'google-flow', 'heygen'])
  })
})
