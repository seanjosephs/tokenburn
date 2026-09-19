// Tests for migration 57: a source's cadence comes from the catalog. [TT-090]
//
// What these lock down:
//   * a page-fed tool added to a fresh store tolerates three hours, not 15 min;
//   * Claude Code, helper-fed but declared browser_extension, states 300;
//   * a local_file source keeps 300, a tool from Add anything keeps 86400;
//   * a source left at the wrong cadence is corrected by re-running the
//     migration, and a second run changes nothing.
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
const OTHER = '00000000-0000-4000-8000-000000000002'
const MIGRATION_57 = '20260701000057_cadence_from_catalog.sql'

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
  await db.exec(readFileSync(join(REPO, 'supabase', 'seed.sql'), 'utf8'))
  return db
}

const cadences = async (db, toolId) => (await db.query(
  `select b.label, s.method, s.cadence_seconds
     from ingestion_sources s join limit_buckets b on b.id = s.bucket_id
    where b.tool_id = $1 order by b.label`, [toolId])).rows

describe('migration 57: cadence from the catalog', () => {
  let db
  before(async () => { db = await newStore() })

  test('page-fed tools get 3600 on a fresh store', async () => {
    for (const slug of ['gemini-app', 'google-flow', 'heygen']) {
      const { rows: [{ id }] } = await db.query(`select instantiate_tool($1) as id`, [slug])
      const rows = (await cadences(db, id)).filter(r => r.method === 'browser_extension')
      assert.ok(rows.length > 0, `${slug} has a browser_extension source`)
      for (const r of rows) assert.equal(r.cadence_seconds, 3600, `${slug} · ${r.label}`)
    }
  })

  test('Claude Code is helper-fed, so it states 300', async () => {
    const { rows: [{ id }] } = await db.query(`select instantiate_tool('claude-code') as id`)
    const rows = await cadences(db, id)
    assert.ok(rows.length >= 3)
    for (const r of rows) assert.equal(r.cadence_seconds, 300, r.label)
  })

  test('a local_file source keeps 300', async () => {
    const { rows: [{ id }] } = await db.query(`select instantiate_tool('chatgpt') as id`)
    const rows = (await cadences(db, id)).filter(r => r.method === 'local_file')
    assert.ok(rows.length > 0)
    for (const r of rows) assert.equal(r.cadence_seconds, 300, r.label)
  })

  test('re-running corrects a wrong cadence, then is inert', async () => {
    const sql = readFileSync(join(MIG, MIGRATION_57), 'utf8')
    await db.exec(`update ingestion_sources set cadence_seconds = 300 where method = 'browser_extension'`)
    await db.exec(`update ingestion_sources set cadence_seconds = 86400 where method = 'manual'`)
    await db.exec(sql)
    const snap = async () => (await db.query(
      `select s.id, s.cadence_seconds from ingestion_sources s order by s.id`)).rows
    const first = await snap()
    const { rows } = await db.query(
      `select c.slug, s.cadence_seconds from ingestion_sources s
         join limit_buckets b on b.id = s.bucket_id join tools t on t.id = b.tool_id
         join tool_catalog c on c.id = t.catalog_id where s.method = 'browser_extension'`)
    for (const r of rows) assert.equal(r.cadence_seconds, r.slug === 'claude-code' ? 300 : 3600, r.slug)
    const manual = (await db.query(`select cadence_seconds from ingestion_sources where method = 'manual'`)).rows
    for (const r of manual) assert.equal(r.cadence_seconds, 86400, 'manual sources are left alone')
    await db.exec(sql)
    assert.deepEqual(await snap(), first)
  })
})
