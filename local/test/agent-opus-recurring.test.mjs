// Tests for migration 58: Agent Opus is one pool, 'recurring credits'. [TT-090]
//
// What these lock down:
//   * a fresh store offers exactly one Agent Opus pool, under the name the
//     extension's reader writes to;
//   * an install that instantiated the old daily/annual pair keeps its rows:
//     'daily credits' becomes the pool, 'annual credits' is switched off;
//   * a tool of the same name made with Add anything is untouched;
//   * re-running is inert.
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
const MIGRATION_58 = '20260701000058_agent_opus_recurring_credits.sql'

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


import { OPUS_TOOL, OPUS_BUCKET_LABEL } from '../../extension/src/lib/opus.js'

const pools = async (db, toolId) => (await db.query(
  `select label, kind, reset_kind, is_active from limit_buckets where tool_id = $1 order by label`, [toolId])).rows

describe('migration 58: Agent Opus recurring credits', () => {
  let db
  before(async () => { db = await newStore() })

  test('a fresh store has one pool, and it is the one the reader writes to', async () => {
    const { rows: [{ id }] } = await db.query(`select instantiate_tool($1) as id`, [OPUS_TOOL])
    const rows = await pools(db, id)
    assert.deepEqual(rows.map(r => r.label), [OPUS_BUCKET_LABEL])
    assert.equal(OPUS_BUCKET_LABEL, 'recurring credits')
    assert.equal(rows[0].kind, 'prepaid_balance')
    assert.equal(rows[0].reset_kind, 'none')
  })

  test('an install with the old pair keeps its rows, and a hand-added tool is untouched', async () => {
    const { rows: [{ id: catalogId }] } = await db.query(`select id from tool_catalog where slug = 'agent-opus'`)
    const mk = async (catalog, name) => (await db.query(
      `insert into tools (catalog_id, name, provider) values ($1, $2, 'Opus') returning id`, [catalog, name])).rows[0].id
    const old = await mk(catalogId, 'Agent Opus (old shape)'), custom = await mk(null, 'Agent Opus by hand')
    for (const t of [old, custom]) for (const [label, n] of [['daily credits', 200], ['annual credits', 3600]])
      await db.query(
        `insert into limit_buckets (tool_id, label, kind, reset_kind, intent, feed_style, unit, allotment, reset_interval, anchor_at)
         values ($1, $2, 'renewing_allotment', 'fixed', 'maximize', 'snapshot', 'credits', $3, interval '1 day', now())`, [t, label, n])
    const sql = readFileSync(join(MIG, MIGRATION_58), 'utf8')
    await db.exec(sql)
    assert.deepEqual(await pools(db, old), [
      { label: 'annual credits', kind: 'renewing_allotment', reset_kind: 'fixed', is_active: false },
      { label: 'recurring credits', kind: 'prepaid_balance', reset_kind: 'none', is_active: true },
    ])
    assert.deepEqual((await pools(db, custom)).map(r => [r.label, r.is_active]),
      [['annual credits', true], ['daily credits', true]])
    const before = await pools(db, old)
    await db.exec(sql)
    assert.deepEqual(await pools(db, old), before)
  })
})
