// Tests for migration 54: Ultra placement chosen in Settings. [TT-079]
//
// What these lock down:
//   * set_ultra_placement replaces the caller's whole list in one call;
//   * an empty array clears it (Ultra returns to its automatic layout);
//   * a bad surface, a negative or missing position, a duplicate tool, and a
//     tool the caller does not own all raise and leave the saved list alone;
//   * re-running migration 54 is inert.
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
const MIGRATION_54 = '20260701000054_ultra_placement.sql'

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

const instantiate = async (db, slug) =>
  (await db.query(`select instantiate_tool($1) id`, [slug])).rows[0].id
const place = (db, entries) =>
  db.query(`select * from set_ultra_placement($1::jsonb)`, [JSON.stringify(entries)])
const saved = async (db) => (await db.query(
  `select tool_id, surface, position from ultra_placement order by surface, position`)).rows

describe('migration 54: set_ultra_placement', () => {
  let db, claude, heygen, flow
  before(async () => {
    db = await newStore()
    claude = await instantiate(db, 'claude-code')
    heygen = await instantiate(db, 'heygen')
    flow = await instantiate(db, 'google-flow')
  })

  test('saves a list and replaces it whole on the next save', async () => {
    await place(db, [
      { tool_id: claude, surface: 'stage', position: 0 },
      { tool_id: heygen, surface: 'stage', position: 1 },
      { tool_id: flow, surface: 'rail', position: 0 },
    ])
    assert.equal((await saved(db)).length, 3)
    const r = await place(db, [{ tool_id: heygen, surface: 'rail', position: 0 }])
    assert.equal(r.rows.length, 1)
    assert.deepEqual(await saved(db), [{ tool_id: heygen, surface: 'rail', position: 0 }])
  })

  test('an empty list clears the placement', async () => {
    await place(db, [{ tool_id: claude, surface: 'stage', position: 0 }])
    await place(db, [])
    assert.deepEqual(await saved(db), [])
  })

  test('every guard raises and leaves the saved list untouched', async () => {
    await place(db, [{ tool_id: claude, surface: 'stage', position: 0 }])
    const before = await saved(db)
    const bad = [
      [[{ tool_id: claude, surface: 'side', position: 0 }], /surface stage or rail/],
      [[{ tool_id: claude, surface: 'stage', position: -1 }], /non-negative integer position/],
      [[{ tool_id: claude, surface: 'stage' }], /non-negative integer position/],
      [[{ tool_id: claude, surface: 'stage', position: 0 }, { tool_id: claude, surface: 'rail', position: 0 }], /placed only once/],
      [[{ tool_id: '00000000-0000-4000-8000-0000000000ff', surface: 'stage', position: 0 }], /not found or not owned/],
    ]
    for (const [entries, message] of bad) {
      await assert.rejects(place(db, entries), message)
      assert.deepEqual(await saved(db), before)
    }
    await assert.rejects(db.query(`select * from set_ultra_placement('{}'::jsonb)`), /JSON array/)
  })

  test("another user's tool cannot be placed", async () => {
    await db.exec(`set test.uid = '${OTHER}'`)
    try {
      await assert.rejects(place(db, [{ tool_id: claude, surface: 'stage', position: 0 }]), /not found or not owned/)
    } finally {
      await db.exec(`set test.uid = ''`)
    }
  })

  test('re-running migration 54 is inert', async () => {
    await place(db, [{ tool_id: flow, surface: 'rail', position: 0 }])
    await db.exec(readFileSync(join(MIG, MIGRATION_54), 'utf8'))
    assert.deepEqual(await saved(db), [{ tool_id: flow, surface: 'rail', position: 0 }])
  })
})
