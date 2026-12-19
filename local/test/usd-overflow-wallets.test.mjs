// Tests for migration 50 — usd overflow wallets. [TT-078]
//
// Claude Code's `usage credits` is pay-as-you-go money drawn only once a plan
// cap is hit, and its balance never expires; migration 20 had shaped it as a
// monthly renewing_allotment because claude.ai shows a "Resets" date beside it
// (that date is the spend counter). ChatGPT has the same overflow semantics and
// had no wallet at all.
//
// What these lock down:
//   * both templates are non-expiring prepaid balances with no cycle, and the
//     Claude label still matches what extension/src/lib/claude-usage.js writes;
//   * instantiate_tool('chatgpt') now yields the wallet, purchasable;
//   * an existing Claude wallet is reshaped (anchor + interval cleared) and an
//     existing ChatGPT tool gains the wallet plus its ingestion source;
//   * bucket_template_gaps (migration 48) is clean afterwards;
//   * the wallet's burn history is untouched — that burn is now True Cost;
//   * re-running is inert;
//   * migration 55 (TT-088) retires the Claude wallet softly: its template is
//     gone, the extension no longer writes to it, and its readings and burn
//     history stay.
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
const MIGRATION_50 = '20260701000050_usd_overflow_wallets.sql'
const MIGRATION_55 = '20260701000055_retire_claude_usage_credits.sql'

const allFiles = () => readdirSync(MIG).filter(f => f.endsWith('.sql')).sort()

const apply = async (db, files) => {
  for (const f of files) await db.exec(readFileSync(join(MIG, f), 'utf8'))
}

async function newStore(files) {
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
  await apply(db, files)
  await db.query(`insert into auth.users(id,email) values ($1,'t@local') on conflict do nothing`, [UID])
  await db.exec(readFileSync(join(REPO, 'db', 'seed.sql'), 'utf8'))
  return db
}

const template = async (db, slug) => (await db.query(`
  select t.kind::text, t.reset_kind::text, t.unit::text, t.default_allotment, t.reset_interval, t.purchasable
    from catalog_bucket_templates t
    join tool_catalog c on c.id = t.catalog_id
   where c.slug = $1 and t.label = 'usage credits'`, [slug])).rows

const wallets = async (db, slug) => (await db.query(`
  select b.id, b.kind::text, b.reset_kind::text, b.unit::text, b.anchor_at, b.reset_interval,
         b.allotment, b.purchasable, b.is_active
    from limit_buckets b
    join tools t on t.id = b.tool_id
    join tool_catalog c on c.id = t.catalog_id
   where c.slug = $1 and b.label = 'usage credits'`, [slug])).rows

const gaps = async (db) => (await db.query(`select * from bucket_template_gaps`)).rows

describe('the catalog presets', () => {
  let db
  before(async () => { db = await newStore(allFiles()) })

  test('Claude Code: no usage-credits template since migration 55 (TT-088)', async () => {
    assert.deepEqual(await template(db, 'claude-code'), [])
    await db.query(`select instantiate_tool('claude-code')`)
    assert.deepEqual(await wallets(db, 'claude-code'), [])
  })

  test('the extension no longer writes a usage-credits row (TT-088)', async () => {
    // The Claude scraper itself is gone (TT-073), so the claim is checked
    // against every extension source file rather than one that may not exist.
    const dir = join(REPO, 'extension', 'src')
    const files = readdirSync(dir, { recursive: true }).filter(f => f.endsWith('.js'))
    assert.ok(files.length > 0, 'no extension sources found')
    for (const f of files) {
      assert.doesNotMatch(readFileSync(join(dir, f), 'utf8'), /label:\s*'usage credits'/, f)
    }
  })

  test('ChatGPT: the same wallet, manual-fed and purchasable', async () => {
    const [t] = await template(db, 'chatgpt')
    assert.ok(t, 'no chatgpt usage credits template')
    assert.equal(t.kind, 'prepaid_balance')
    assert.equal(t.reset_kind, 'none')
    assert.equal(t.unit, 'usd')
    assert.equal(t.reset_interval, null)
    assert.equal(t.purchasable, true)
  })

  test("a fresh ChatGPT instantiation gets two buckets, the wallet among them (migration 53 retired the windows)", async () => {
    await db.query(`select instantiate_tool('chatgpt')`)
    const labels = (await db.query(`
      select b.label from limit_buckets b join tools t on t.id = b.tool_id
        join tool_catalog c on c.id = t.catalog_id where c.slug = 'chatgpt' order by b.label`)).rows.map(r => r.label)
    // migration 53 retired ChatGPT's 5-hour and 3-hour windows; a fresh onboard gets the weekly cap and the wallet
    assert.deepEqual(labels, ['codex credits', 'reset credits', 'usage credits', 'weekly cap'])
    const [w] = await wallets(db, 'chatgpt')
    assert.equal(w.anchor_at, null)
    assert.equal(w.reset_kind, 'none')
    assert.equal(w.purchasable, true)
    assert.deepEqual(await gaps(db), [])
  })
})

describe('repairing an existing store', () => {
  let db, claudeWallet

  before(async () => {
    // Pre-state built by hand: seed.sql now ships the new shapes (and, since
    // migration 55, no Claude wallet at all), so a Claude wallet is inserted in
    // migration 20's shape (monthly fixed reset, an anchor), and a ChatGPT tool
    // is created with only its window buckets — exactly the store this
    // migration has to repair.
    db = await newStore(allFiles())
    const claude = (await db.query(`select instantiate_tool('claude-code') id`)).rows[0].id
    claudeWallet = (await db.query(`
      insert into limit_buckets (tool_id, label, kind, reset_kind, intent, feed_style, unit,
                                 reset_interval, anchor_at, user_id)
      values ($1, 'usage credits', 'renewing_allotment', 'fixed', 'conserve', 'snapshot', 'usd',
              interval '1 mon', '2026-08-11T00:00:00Z', $2) returning id`, [claude, UID])).rows[0].id

    const chat = (await db.query(`
      insert into tools (catalog_id, name, provider, plan, is_active, user_id)
      select c.id, 'ChatGPT', 'OpenAI', 'Pro', true, $1 from tool_catalog c where c.slug = 'chatgpt' returning id`, [UID])).rows[0].id
    for (const [label, unit, iv] of [['weekly cap', 'percent', '7 days']]) {
      await db.query(`
        insert into limit_buckets (tool_id, label, kind, reset_kind, intent, feed_style, unit, reset_interval, user_id)
        values ($1, $2, 'renewing_allotment', 'rolling', 'maximize', 'snapshot', $3::usage_unit, $4::interval, $5)`,
        [chat, label, unit, iv, UID])
    }
    const beforeGaps = (await gaps(db)).map(g => g.missing_label).sort()
    assert.deepEqual(beforeGaps, ['codex credits', 'reset credits', 'usage credits'], 'the hand-built ChatGPT tool is missing its wallet — the gap the migration closes')

    // The live overflow event, verbatim: used 12.52 -> 36.26 on 2026-08-27.
    await db.query(`insert into readings (bucket_id, measured_at, used_amount, remaining_amount, via, confidence, user_id)
                    values ($1, '2026-08-26T00:09:45Z', 12.52, 39.42, 'browser_extension', 'scraped', $2),
                           ($1, '2026-08-27T13:09:46Z', 36.26, 15.68, 'browser_extension', 'scraped', $2)`, [claudeWallet, UID])

    await apply(db, [MIGRATION_50])
  })

  test('the Claude wallet becomes a balance with no cycle; anchor and interval are gone', async () => {
    const [w] = await wallets(db, 'claude-code')
    assert.equal(w.kind, 'prepaid_balance')
    assert.equal(w.reset_kind, 'none')
    assert.equal(w.anchor_at, null)
    assert.equal(w.reset_interval, null)
    assert.equal(w.allotment, null)
    assert.equal(w.is_active, true)
  })

  test('the ChatGPT tool gains the wallet and its ingestion source', async () => {
    const rows = await wallets(db, 'chatgpt')
    assert.equal(rows.length, 1)
    assert.equal(rows[0].reset_kind, 'none')
    assert.equal(rows[0].unit, 'usd')
    assert.equal(rows[0].purchasable, true)
    const src = (await db.query(`select method::text, feasibility::text from ingestion_sources where bucket_id = $1`, [rows[0].id])).rows
    assert.deepEqual(src, [{ method: 'manual', feasibility: 'manual' }])
  })

  test('bucket_template_gaps is clean after migration 61 backfill', async () => {
    const remainingGaps = (await gaps(db)).map(g => g.missing_label).sort()
    assert.deepEqual(remainingGaps, ['codex credits', 'reset credits'])
  })

  test("the wallet's burn history survives — that burn is what True Cost now counts", async () => {
    const r = (await db.query(`select units_burned from daily_burn where bucket_id = $1 and units_burned > 0`, [claudeWallet])).rows
    assert.equal(r.length, 1)
    assert.equal(Number(r[0].units_burned), 23.74)
  })

  test('re-running the migration changes nothing', async () => {
    const before = [await wallets(db, 'claude-code'), await wallets(db, 'chatgpt')]
    const n = (await db.query(`select count(*)::int n from ingestion_sources`)).rows[0].n
    await apply(db, [MIGRATION_50])
    assert.deepEqual([await wallets(db, 'claude-code'), await wallets(db, 'chatgpt')], before)
    assert.equal((await db.query(`select count(*)::int n from ingestion_sources`)).rows[0].n, n)
  })
})

describe('migration 55: the Claude wallet retires softly (TT-088)', () => {
  let db, claudeWallet
  before(async () => {
    db = await newStore(allFiles())
    const claude = (await db.query(`select instantiate_tool('claude-code') id`)).rows[0].id
    claudeWallet = (await db.query(`
      insert into limit_buckets (tool_id, label, kind, reset_kind, intent, feed_style, unit, user_id)
      values ($1, 'usage credits', 'prepaid_balance', 'none', 'conserve', 'snapshot', 'usd', $2)
      returning id`, [claude, UID])).rows[0].id
    await db.query(`insert into readings (bucket_id, measured_at, used_amount, remaining_amount, via, confidence, user_id)
                    values ($1, '2026-08-26T00:09:45Z', 12.52, 39.42, 'browser_extension', 'scraped', $2),
                           ($1, '2026-08-27T13:09:46Z', 36.26, 15.68, 'browser_extension', 'scraped', $2)`, [claudeWallet, UID])
    await db.query(`select instantiate_tool('chatgpt')`)
    await apply(db, [MIGRATION_55])
  })

  test('the Claude wallet is inactive; ChatGPT keeps its wallet', async () => {
    const [claude] = await wallets(db, 'claude-code')
    assert.equal(claude.is_active, false)
    const [chat] = await wallets(db, 'chatgpt')
    assert.equal(chat.is_active, true)
  })

  test('its readings and burn history stay', async () => {
    const n = (await db.query(`select count(*)::int n from readings where bucket_id = $1`, [claudeWallet])).rows[0].n
    assert.equal(n, 2)
    const r = (await db.query(`select units_burned from daily_burn where bucket_id = $1 and units_burned > 0`, [claudeWallet])).rows
    assert.equal(Number(r[0].units_burned), 23.74)
  })

  test('bucket_template_gaps stays clean and re-running is inert', async () => {
    assert.deepEqual(await gaps(db), [])
    const before = await wallets(db, 'claude-code')
    await apply(db, [MIGRATION_55])
    assert.deepEqual(await wallets(db, 'claude-code'), before)
  })
})
