// Tests for migration 64: a page to read, per tool, and how often.
//
// Two halves. The first runs the migration in a bare PGlite and checks the
// table and its two functions. The second starts the real store on a scratch
// port and drives it with the extension's own client, so the whole web path is
// exercised the way the extension uses it: keep what the page showed, save the
// page, track one number, read again, get a reading.
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { readFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  listTools, listRecipes, recordObservations, savePageRecipe, markPageRecipeRun,
  deletePageRecipe, insertReadings, bucketStatus,
} from '../../extension/src/lib/store.js'
import { readingFromObservation } from '../../extension/src/lib/observation-reading.js'
import { scratchPort, waitForOwnStore } from './scratch-store.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..')
const MIG = join(REPO, 'db', 'migrations')
const SERVER = resolve(HERE, '..', 'src', 'server.mjs')
const UID = '00000000-0000-4000-8000-000000000001'
const OTHER = '00000000-0000-4000-8000-000000000002'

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
  await db.exec(readFileSync(join(REPO, 'db', 'seed.sql'), 'utf8'))
  return db
}

const rejects = (p, re) => assert.rejects(p, e => { assert.match(String(e.message), re); return true })
const save = async (db, toolId, url, ...rest) => (await db.query(
  `select * from save_page_recipe($1, $2${rest.map((_, i) => `, $${i + 3}`).join('')})`,
  [toolId, url, ...rest])).rows[0]
const mark = async (db, id, status) => (await db.query(
  `select * from mark_page_recipe_run($1, $2)`, [id, status])).rows[0]
const recipes = async (db) => (await db.query(`select * from page_recipes order by created_at, id`)).rows

describe('migration 64: page_recipes', () => {
  let db, custom, catalogTool
  before(async () => {
    db = await newStore()
    // A tool someone typed in by hand: no catalog row, so no reader of any kind.
    custom = (await db.query(
      `insert into tools (name, provider) values ('Grok', 'xAI') returning id, catalog_id`)).rows[0]
    catalogTool = (await db.query(`select instantiate_tool('heygen', 'Creator') as id`)).rows[0].id
  })

  test('a page is saved for a tool that has no catalog row', async () => {
    assert.equal(custom.catalog_id, null)
    const r = await save(db, custom.id, 'https://grok.com/dashboard/usage')
    assert.equal(r.tool_id, custom.id)
    assert.equal(r.user_id, UID)
    assert.equal(r.url, 'https://grok.com/dashboard/usage')
    assert.equal(r.refresh_minutes, null, 'the timer is off until someone turns it on')
    assert.equal(r.last_run_at, null)
    assert.equal(r.last_status, null)
  })

  test('the query and the fragment are not kept', async () => {
    const r = await save(db, custom.id, 'https://Grok.com/dashboard/usage?tab=weekly&session=abc123#resets')
    assert.equal(r.url, 'https://grok.com/dashboard/usage')
    const bare = await save(db, catalogTool, 'https://app.heygen.com?from=settings#x')
    assert.equal(bare.url, 'https://app.heygen.com/', 'a bare origin is its root page')
  })

  test('saving again is an update: one page per tool', async () => {
    const first = (await recipes(db)).find(r => r.tool_id === custom.id)
    const again = await save(db, custom.id, 'https://grok.com/dashboard/usage', 60)
    assert.equal(again.id, first.id)
    assert.equal(again.refresh_minutes, 60)
    assert.equal((await recipes(db)).filter(r => r.tool_id === custom.id).length, 1)
  })

  test('the timer has a 30 minute floor, said plainly', async () => {
    await rejects(save(db, custom.id, 'https://grok.com/dashboard/usage', 29), /every 30 minutes at the fastest/)
    await rejects(save(db, custom.id, 'https://grok.com/dashboard/usage', 0), /every 30 minutes at the fastest/)
    await rejects(save(db, custom.id, 'https://grok.com/dashboard/usage', -5), /every 30 minutes at the fastest/)
    assert.equal((await save(db, custom.id, 'https://grok.com/dashboard/usage', 30)).refresh_minutes, 30)
    // The table holds the same floor, for a write that skips the function.
    await rejects(db.query(`update page_recipes set refresh_minutes = 5 where tool_id = $1`, [custom.id]), /check constraint/)
  })

  test('leaving the timer out turns it off', async () => {
    assert.equal((await save(db, custom.id, 'https://grok.com/dashboard/usage')).refresh_minutes, null)
  })

  test('only a web page can be saved', async () => {
    for (const bad of ['chrome://extensions', 'file:///Users/me/usage.html', 'javascript:alert(1)', 'grok.com/usage', '', 'ftp://grok.com/usage']) {
      await rejects(save(db, custom.id, bad), /http or https/)
    }
    await rejects(save(db, custom.id, null), /http or https/)
    await rejects(save(db, custom.id, 'https://me:secret@grok.com/usage'), /username or a password/)
  })

  test('a run is recorded with its outcome', async () => {
    const r = (await recipes(db)).find(x => x.tool_id === custom.id)
    const ok = await mark(db, r.id, 'ok')
    assert.equal(ok.last_status, 'ok')
    assert.ok(ok.last_run_at instanceof Date)
    const out = await mark(db, r.id, 'signed_out')
    assert.equal(out.last_status, 'signed_out')
    assert.ok(out.last_run_at >= ok.last_run_at)
    assert.equal((await mark(db, r.id, 'nothing_found')).last_status, 'nothing_found')
    await rejects(mark(db, r.id, 'broken'), /ok, signed_out or nothing_found/)
    await rejects(mark(db, '00000000-0000-4000-8000-00000000dead', 'ok'), /not found/)
  })

  test('saving the same page again keeps what the last run said; a different page starts clean', async () => {
    const r = (await recipes(db)).find(x => x.tool_id === custom.id)
    await mark(db, r.id, 'ok')
    const same = await save(db, custom.id, 'https://grok.com/dashboard/usage?again=1', 120)
    assert.equal(same.last_status, 'ok')
    assert.ok(same.last_run_at)
    const moved = await save(db, custom.id, 'https://grok.com/billing', 120)
    assert.equal(moved.id, r.id)
    assert.equal(moved.last_status, null)
    assert.equal(moved.last_run_at, null)
    await save(db, custom.id, 'https://grok.com/dashboard/usage')
  })

  test('a tool that does not exist is refused', async () => {
    await rejects(save(db, '00000000-0000-4000-8000-00000000dead', 'https://grok.com/usage'), /tool .* not found/)
    await rejects(save(db, null, 'https://grok.com/usage'), /tool/)
  })

  test("another person's tool and page are out of reach", async () => {
    const mine = (await recipes(db)).find(x => x.tool_id === custom.id)
    await db.exec(`set test.uid = '${OTHER}'`)
    try {
      await rejects(save(db, custom.id, 'https://grok.com/elsewhere'), /not found/)
      await rejects(mark(db, mine.id, 'signed_out'), /not found/)
      // Row level security, checked as the role the policy is written for.
      await db.exec(`grant usage on schema auth to authenticated; set role authenticated`)
      try {
        assert.equal((await db.query(`select * from page_recipes`)).rows.length, 0)
        assert.equal((await db.query(`update page_recipes set url = 'https://evil.example/' returning id`)).rows.length, 0)
        assert.equal((await db.query(`delete from page_recipes returning id`)).rows.length, 0)
        await rejects(db.query(
          `insert into page_recipes (user_id, tool_id, url) values ($1, $2, 'https://evil.example/')`,
          [UID, catalogTool]), /row-level security/)
      } finally {
        await db.exec(`reset role`)
      }
    } finally {
      await db.exec(`set test.uid = ''`)
    }
    const after = (await recipes(db)).find(x => x.tool_id === custom.id)
    assert.equal(after.url, 'https://grok.com/dashboard/usage')
    assert.notEqual(after.last_status, 'signed_out')
  })

  test('the owner reads and removes a page through the table', async () => {
    await db.exec(`set role authenticated`)
    try {
      const mine = (await db.query(`select * from page_recipes`)).rows
      assert.equal(mine.length, 2)
      const gone = (await db.query(`delete from page_recipes where tool_id = $1 returning id`, [catalogTool])).rows
      assert.equal(gone.length, 1)
    } finally {
      await db.exec(`reset role`)
    }
  })

  test('removing the tool removes its page', async () => {
    const t = (await db.query(`insert into tools (name) values ('Short lived') returning id`)).rows[0].id
    await save(db, t, 'https://example.com/usage', 30)
    await db.query(`delete from tools where id = $1`, [t])
    assert.equal((await recipes(db)).filter(r => r.tool_id === t).length, 0)
  })
})

describe('migration 64 through the store, with the extension client', () => {
  let child, dir, cfg, grok

  const post = async (path, body) => {
    const r = await fetch(`${cfg.url}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
      body: JSON.stringify(body),
    })
    assert.ok(r.ok, `${path} -> ${r.status}`)
    return r.json()
  }

  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'tokenburn-recipes-'))
    const port = scratchPort()
    cfg = { url: `http://127.0.0.1:${port}` }
    child = spawn(process.execPath, [SERVER], {
      env: { ...process.env, TOKENBURN_PORT: String(port), TOKENBURN_DATA_DIR: dir, TOKENBURN_SUPPORT_DIR: dir },
      stdio: 'ignore',
    })
    await waitForOwnStore(cfg.url, dir)
    grok = (await post('/rest/v1/tools', { name: 'Grok', provider: 'xAI' }))[0]
    await post('/rest/v1/tools', { name: 'Retired thing', is_active: false })
  })

  after(() => {
    child?.kill('SIGKILL')
    if (dir) rmSync(dir, { recursive: true, force: true })
  })

  const ROWS = [
    { path: 'weekly usage', kind: 'window', label: 'weekly usage', value: { percent: 64 } },
    { path: 'resets available', kind: 'count', label: 'resets available', value: { amount: 2, role: 'remaining' } },
    { path: 'expires', kind: 'expiry', label: 'expires', value: { at: '2026-12-29T12:00:00.000Z' } },
  ]

  test('the picker gets the tools, active first', async () => {
    const tools = await listTools(cfg)
    assert.deepEqual(tools.map(t => [t.name, t.is_active]), [['Grok', true], ['Retired thing', false]])
    assert.ok(tools[0].id)
  })

  test('first capture: the numbers are kept, the page is saved, nothing is tracked yet', async () => {
    const tracked = await recordObservations(cfg, { source: 'page: grok.com', rows: ROWS, toolId: grok.id })
    assert.deepEqual(tracked, [])
    const recipe = await savePageRecipe(cfg, { toolId: grok.id, url: 'https://grok.com/dashboard/usage?x=1#y' })
    assert.equal(recipe.url, 'https://grok.com/dashboard/usage')
    assert.equal(recipe.refresh_minutes, null)
    const marked = await markPageRecipeRun(cfg, recipe.id, 'ok')
    assert.equal(marked.last_status, 'ok')
    assert.deepEqual((await listRecipes(cfg)).map(r => [r.tool_id, r.url, r.last_status]),
      [[grok.id, 'https://grok.com/dashboard/usage', 'ok']])
  })

  test('once a number is tracked, the next read of the page writes a reading', async () => {
    const found = await (await fetch(`${cfg.url}/rest/v1/source_observations?select=id,path&tool_id=eq.${grok.id}`)).json()
    assert.deepEqual(found.map(o => o.path).sort(), ['expires', 'resets available', 'weekly usage'])
    await post('/rest/v1/rpc/track_observation', { p_id: found.find(o => o.path === 'weekly usage').id })

    const now = [{ ...ROWS[0], value: { percent: 71, resets_at: '2026-12-22T00:00:00.000Z' } }, ROWS[1], ROWS[2]]
    const tracked = await recordObservations(cfg, { source: 'page: grok.com', rows: now, toolId: grok.id })
    assert.equal(tracked.length, 1)
    const byPath = new Map(now.map(o => [o.path, o]))
    const rows = tracked
      .map(t => readingFromObservation(byPath.get(t.path), t.bucket_id, { measuredAt: new Date().toISOString(), source: 'page: grok.com' }))
      .filter(Boolean)
    const inserted = await insertReadings(cfg, rows)
    assert.equal(inserted.length, 1)
    assert.equal(inserted[0].via, 'browser_extension')
    assert.equal(inserted[0].confidence, 'scraped')
    const dial = (await bucketStatus(cfg)).find(b => b.bucket_id === tracked[0].bucket_id)
    assert.equal(Number(dial.used_percent), 71)
    assert.equal(dial.tool_name, 'Grok')
  })

  test('the timer floor comes back as a plain sentence', async () => {
    await assert.rejects(
      savePageRecipe(cfg, { toolId: grok.id, url: 'https://grok.com/dashboard/usage', refreshMinutes: 10 }),
      e => { assert.match(e.message, /every 30 minutes at the fastest/); return true })
    const r = await savePageRecipe(cfg, { toolId: grok.id, url: 'https://grok.com/dashboard/usage', refreshMinutes: 60 })
    assert.equal(r.refresh_minutes, 60)
  })

  test('a signed-out run is recorded, and Stop removes the page and nothing else', async () => {
    const [recipe] = await listRecipes(cfg)
    assert.equal((await markPageRecipeRun(cfg, recipe.id, 'signed_out')).last_status, 'signed_out')
    await deletePageRecipe(cfg, recipe.id)
    assert.deepEqual(await listRecipes(cfg), [])
    const kept = await (await fetch(`${cfg.url}/rest/v1/source_observations?select=path&tool_id=eq.${grok.id}`)).json()
    assert.equal(kept.length, 3, 'what the page showed is still under the tool')
    assert.equal((await listTools(cfg)).length, 2)
  })

  test('the extension origin may send the DELETE that Stop needs', async () => {
    const r = await fetch(`${cfg.url}/rest/v1/page_recipes?id=eq.00000000-0000-4000-8000-00000000dead`, {
      method: 'OPTIONS',
      headers: { Origin: 'chrome-extension://' + 'a'.repeat(32), 'Access-Control-Request-Method': 'DELETE' },
    })
    assert.equal(r.status, 204)
    assert.match(r.headers.get('access-control-allow-methods'), /DELETE/)
  })
})
