// Capture paths: every pool of every catalog preset, from the thing that reads
// it to the place it lands on Ultra.
//
// release/verify/capture-matrix.mjs states, for each of the catalog's pools,
// which reader writes it, under what key, and which Ultra surface shows it.
// That file is only worth having if it is true, so this suite proves each row
// against the things it describes rather than against a copy of them:
//
//   the catalog    every migration plus the seed, in a real Postgres (PGlite),
//                  with all 28 presets onboarded the way the dashboard does it
//   the readers    the real reader functions, run over the committed fixtures
//   the store      the readings they produce, read back through bucket_status
//   the dashboard  the real placement functions from dashboard/src
//
// A row that stops being true fails here until the matrix says the new truth.
// Where a check fails because the product is wrong rather than the matrix, it
// is kept as written and marked `todo` with the reason, so it is run and shown
// on every pass without turning the suite red. Search for PRODUCT DEFECT.
import { test, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CAPTURE_MATRIX, PRESET_NAMES, WINDOW_SECONDS, HELPER_KEY_ALIASES, READER_FIXTURES,
  presetSlugs, bucketRows, rowsForSlug, bucketKey, autoFedKeys, readerFiles, readerHost,
  dialSlugs, allotmentDialSlugs, replayPayload, secondAccountPayload,
} from '../../release/verify/capture-matrix.mjs'
import { bucketMap as helperBucketMap } from '../../helper/src/store.mjs'
import { buildRow as helperBuildRow, readingKey } from '../../helper/src/rows.mjs'
import { computeSdkReadings } from '../../helper/src/readers/claude-sdk.mjs'
import { computeAppServerReadings } from '../../helper/src/readers/codex-app-server.mjs'
import { parseAntigravityUsage } from '../../helper/src/readers/antigravity.mjs'
import { readApiPollers } from '../../helper/src/readers/api-pollers.mjs'
import { bucketMap as extensionBucketMap } from '../../extension/src/lib/store.js'
import { buildRow as extensionBuildRow } from '../../extension/src/lib/rows.js'
import { parseGeminiUsage } from '../../extension/src/lib/gemini.js'
import { parseFlowCredits } from '../../extension/src/lib/flow.js'
import { parseHeyGenCredits } from '../../extension/src/lib/heygen.js'
import { parseOpusCredits } from '../../extension/src/lib/opus.js'
import {
  groupByTool, mergeBucketRows, ultraLayoutModel, ultraPlacementByName, displayToolName,
  gaugeCapable, isResetCreditsBucket, headroom,
} from '../../dashboard/src/derive.js'
import {
  ultraStageSlots, gaugeBandModels, dialCreditChipModel, resetCreditsBadgeModel,
} from '../../dashboard/src/ultra-lib.mjs'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const MIG = join(REPO, 'db', 'migrations')
const UID = '00000000-0000-4000-8000-000000000001'
const read = (rel) => readFileSync(join(REPO, rel), 'utf8')

const CLAUDE_SDK = 'helper/src/readers/claude-sdk.mjs'
const CODEX_APP_SERVER = 'helper/src/readers/codex-app-server.mjs'
const ANTIGRAVITY = 'helper/src/readers/antigravity.mjs'
const API_POLLERS = 'helper/src/readers/api-pollers.mjs'
const EXT_GEMINI = 'extension/src/lib/gemini.js'
const EXT_FLOW = 'extension/src/lib/flow.js'
const EXT_HEYGEN = 'extension/src/lib/heygen.js'
const EXT_OPUS = 'extension/src/lib/opus.js'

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

// The two clients ask the store for bucket_slugs over HTTP. This answers that
// one request from the in-process store, so the clients' own key-building code
// runs here, alias and all, instead of a copy of it.
const slugsFetch = (db) => async (url) => {
  const u = new URL(url)
  assert.equal(u.pathname, '/rest/v1/bucket_slugs', `unexpected request ${u.pathname}`)
  const { rows } = await db.query('select bucket_id, label, slug from bucket_slugs')
  return { ok: true, status: 200, json: async () => rows, text: async () => JSON.stringify(rows) }
}
async function withGlobalFetch(fn, run) {
  const real = globalThis.fetch
  globalThis.fetch = fn
  try { return await run() } finally { globalThis.fetch = real }
}

// Run every reader for real, over its committed fixture (or stand-in), with the
// fixtures' clocks moved to now. Answers readerKey -> { reading, host }.
async function replayReaders(now = Date.now()) {
  const out = new Map()
  const logs = []
  const add = (rows, host) => { for (const r of rows) out.set(readingKey(r), { reading: r, host }) }
  const fixtureText = (file) => (READER_FIXTURES[file].file ? read(READER_FIXTURES[file].file) : null)

  const claude = replayPayload(CLAUDE_SDK, fixtureText(CLAUDE_SDK), now)
  add(computeSdkReadings(claude, { now }), 'helper')
  add(computeSdkReadings(secondAccountPayload(claude), { now, tool: 'claude-enterprise' }), 'helper')

  add(computeAppServerReadings(replayPayload(CODEX_APP_SERVER, fixtureText(CODEX_APP_SERVER), now), { now }), 'helper')
  add(parseAntigravityUsage(JSON.stringify(replayPayload(ANTIGRAVITY, null, now)), { now }), 'helper')

  const api = READER_FIXTURES[API_POLLERS]
  add(await readApiPollers({
    config: { apiKeys: api.apiKeys },
    log: (line) => logs.push(line),
    fetch: async (url) => {
      const answer = api.byHost[new URL(url).hostname]
      if (!answer) throw new Error(`the matrix has no stand-in for ${new URL(url).hostname}`)
      const body = answer.file ? JSON.parse(read(answer.file)) : answer.standIn
      return { ok: true, status: 200, json: async () => body }
    },
  }), 'helper')

  add(parseGeminiUsage(read(READER_FIXTURES[EXT_GEMINI].file), { capturedAt: now }), 'extension')
  add(parseFlowCredits(read(READER_FIXTURES[EXT_FLOW].file), { capturedAt: now }), 'extension')
  add(parseHeyGenCredits(READER_FIXTURES[EXT_HEYGEN].standIn, { capturedAt: now }), 'extension')
  add(parseOpusCredits(READER_FIXTURES[EXT_OPUS].standIn, { capturedAt: now }), 'extension')
  return { emitted: out, logs }
}

// The reading Settings writes when a number is typed into a pool
// (saveManualBalance in dashboard/src/app.js): the amount left, and a used
// amount and percent only when the pool has a size to work them out against.
function settingsReading(bucket, remaining) {
  const row = {
    bucket_id: bucket.bucket_id,
    measured_at: new Date().toISOString(),
    remaining_amount: remaining,
    via: 'manual',
    confidence: 'manual',
    raw: { source: 'value_manual_balance', tool: bucket.tool_name, label: bucket.label },
  }
  const allotment = bucket.allotment != null ? Number(bucket.allotment) : null
  if (allotment != null && allotment > 0) {
    const used = Math.max(0, allotment - remaining)
    row.used_amount = used
    row.used_percent = Math.max(0, Math.min(100, (used / allotment) * 100))
  }
  return row
}

async function insertReading(db, row) {
  const cols = Object.keys(row)
  const values = cols.map((c) => (c === 'raw' ? JSON.stringify(row[c]) : row[c]))
  const slots = cols.map((c, i) => (c === 'raw' ? `$${i + 1}::jsonb` : `$${i + 1}`))
  await db.query(`insert into readings (${cols.join(', ')}) values (${slots.join(', ')})`, values)
}

// What the dashboard holds after a load (load() in dashboard/src/app.js): the
// same three selects, the same merge, the same grouping, and the two flags the
// automatic Ultra layout filters on. JSON round-tripped, because that is how
// the rows reach the browser.
async function board(db) {
  const wire = (rows) => JSON.parse(JSON.stringify(rows))
  const status = wire((await db.query('select * from bucket_status')).rows)
  const tools = wire((await db.query('select id, name, provider, plan, is_active from tools')).rows)
  const meta = wire((await db.query('select id, label, rollover, anchor_at, reset_interval, purchasable from limit_buckets')).rows)
  // The loader hangs the newest reading's raw payload on each reset-credits
  // pool, which is where the badge finds each credit's own expiry.
  for (const b of status.filter(isResetCreditsBucket)) {
    const { rows } = await db.query(
      `select raw from readings where bucket_id = $1 and raw is not null order by measured_at desc limit 1`, [b.bucket_id])
    if (rows[0]) b.raw = wire(rows[0].raw)
  }
  const buckets = mergeBucketRows(status, meta, tools)
  const activeTools = Object.fromEntries(tools.map((t) => [displayToolName(t.name), t.is_active !== false]))
  const paidTools = Object.fromEntries(tools.map((t) => [displayToolName(t.name), !!t.plan && !/^free$/i.test(t.plan)]))
  return { buckets, tools, rollups: groupByTool(buckets), activeTools, paidTools }
}

// Where each pool lands, by bucket id, for one population of tools. Built from
// what the stage and rail are handed: a dial's rings are the bands UltraGauge
// draws, its chip and badge are the two models it mounts, and the rail is the
// list UltraCreditRail prints. A pool on none of them is hidden.
function surfaces(rollups, opts) {
  const now = Date.now()
  const layout = ultraLayoutModel(rollups, opts)
  const stage = ultraStageSlots(layout)
  const at = new Map()
  for (const slot of stage.slots) {
    if (slot.kind === 'pool') { at.set(slot.bucket.bucket_id, 'pool'); continue }
    const g = slot.rollup
    for (const band of gaugeBandModels(g)) at.set(band.bucket.bucket_id, 'dial')
    if (g.bonusPool && dialCreditChipModel(g.bonusPool, now)) at.set(g.bonusPool.bucket_id, 'chip')
    if (g.resetCredits && resetCreditsBadgeModel(g.resetCredits, now)) at.set(g.resetCredits.bucket_id, 'badge')
  }
  for (const entry of stage.railEntries) at.set(entry.bucket.bucket_id, 'rail')
  return { layout, stage, surfaceOf: (bucketId) => at.get(bucketId) ?? 'hidden' }
}

describe('capture paths: the matrix against the catalog, the readers and Ultra', () => {
  let db
  // "<slug>::<label>" -> the bucket_slugs row, for every onboarded pool.
  let poolByKey
  // readerKey -> { reading, host }, from running the real readers.
  let emitted
  let pollerLogs

  const pool = (row) => poolByKey.get(bucketKey(row))
  const toolName = (slug) => PRESET_NAMES[slug]

  before(async () => {
    db = await newStore()
    // Every preset, added the way the dashboard's Add form does it: one
    // subscription with a plan and a price (onboard_subscription, migration 33).
    for (const slug of presetSlugs()) {
      await db.query(`select * from onboard_subscription($1, $2, 'monthly', 20)`, [slug, `${toolName(slug)} plan`])
    }
    const { rows } = await db.query('select * from bucket_slugs')
    poolByKey = new Map(rows.map((r) => [`${r.slug}::${r.label}`, r]))
    ;({ emitted, logs: pollerLogs } = await replayReaders())
  })

  // ---- (a) the matrix is exactly the catalog --------------------------------

  test('the matrix names all 28 presets, under the names the catalog gives them', async () => {
    const { rows } = await db.query('select slug, name from tool_catalog order by slug')
    assert.equal(rows.length, 28)
    assert.deepEqual(presetSlugs(), rows.map((r) => r.slug))
    for (const r of rows) assert.equal(PRESET_NAMES[r.slug], r.name, r.slug)
    for (const row of CAPTURE_MATRIX) assert.ok(row.slug in PRESET_NAMES, `unknown slug ${row.slug}`)
    for (const slug of presetSlugs()) assert.ok(rowsForSlug(slug).length > 0, `${slug} has no row`)
  })

  test('every catalog pool template is a matrix row, and every matrix row is a template', async () => {
    const { rows } = await db.query(
      `select c.slug, t.label, t.unit::text as unit, t.method::text as method,
              extract(epoch from t.reset_interval)::int as interval_s
         from catalog_bucket_templates t join tool_catalog c on c.id = t.catalog_id`)
    const fromCatalog = new Map(rows.map((r) => [`${r.slug}::${r.label}`, r]))
    const fromMatrix = new Map(bucketRows().map((r) => [bucketKey(r), r]))
    assert.equal(bucketRows().length, fromMatrix.size, 'a pool appears twice in the matrix')
    assert.deepEqual([...fromMatrix.keys()].sort(), [...fromCatalog.keys()].sort())
    for (const [key, row] of fromMatrix) {
      const t = fromCatalog.get(key)
      assert.equal(row.unit, t.unit, `${key} unit`)
      assert.equal(row.declaredFeed, t.method, `${key} declared feed`)
      assert.equal(row.window == null ? null : WINDOW_SECONDS[row.window], t.interval_s, `${key} window`)
    }
  })

  test('a preset with no templates has one placeholder row, and only such a preset has one', async () => {
    const { rows } = await db.query(
      `select c.slug from tool_catalog c
        where not exists (select 1 from catalog_bucket_templates t where t.catalog_id = c.id)`)
    const placeholders = CAPTURE_MATRIX.filter((r) => r.label == null)
    assert.deepEqual(placeholders.map((r) => r.slug).sort(), rows.map((r) => r.slug).sort())
    for (const r of placeholders) {
      assert.equal(r.surface, 'none', r.slug)
      assert.equal(rowsForSlug(r.slug).length, 1, r.slug)
    }
    assert.ok(bucketRows().every((r) => r.surface !== 'none'), 'a real pool cannot have surface none')
  })

  test('an onboarded tool carries each pool with the unit, feed and cadence the matrix states', async () => {
    const { rows } = await db.query(
      `select c.slug, b.label, b.unit::text as unit, s.method::text as method, s.cadence_seconds,
              extract(epoch from b.reset_interval)::int as interval_s
         from limit_buckets b
         join tools t on t.id = b.tool_id
         join tool_catalog c on c.id = t.catalog_id
         left join ingestion_sources s on s.bucket_id = b.id`)
    assert.equal(rows.length, bucketRows().length)
    const live = new Map(rows.map((r) => [`${r.slug}::${r.label}`, r]))
    for (const row of bucketRows()) {
      const b = live.get(bucketKey(row))
      assert.ok(b, `${bucketKey(row)} was not created by onboarding`)
      assert.equal(b.unit, row.unit, bucketKey(row))
      assert.equal(b.method, row.declaredFeed, bucketKey(row))
      assert.equal(b.interval_s, row.window == null ? null : WINDOW_SECONDS[row.window], bucketKey(row))
      if (row.autoFed) assert.equal(b.cadence_seconds, row.everySeconds, `${bucketKey(row)} cadence`)
    }
  })

  // ---- (b) every reader key reaches a pool -----------------------------------

  test("every helper key resolves through the helper's own bucket map, codex alias included", async () => {
    const map = await withGlobalFetch(slugsFetch(db), () => helperBucketMap({ url: 'http://127.0.0.1:1' }))
    for (const row of bucketRows().filter((r) => r.autoFed && readerHost(r.reader) === 'helper')) {
      assert.equal(map.get(row.readerKey), pool(row).bucket_id, `${row.readerKey} does not reach ${bucketKey(row)}`)
    }
    // The alias the matrix documents is the one the helper really applies.
    for (const [alias, slug] of Object.entries(HELPER_KEY_ALIASES)) {
      const aliased = bucketRows().filter((r) => r.slug === slug)
      assert.ok(aliased.length > 0)
      for (const row of aliased) assert.equal(map.get(`${alias}::${row.label}`), pool(row).bucket_id, `${alias}::${row.label}`)
    }
  })

  test("every extension key resolves through the extension's own bucket map, which has no alias", async () => {
    const map = await extensionBucketMap({ url: 'http://127.0.0.1:1', fetch: slugsFetch(db) })
    const rows = bucketRows().filter((r) => r.autoFed && readerHost(r.reader) === 'extension')
    assert.ok(rows.length > 0)
    for (const row of rows) {
      assert.equal(row.readerKey, bucketKey(row), `${row.readerKey}: an extension key must be the pool's own key`)
      assert.equal(map.get(row.readerKey), pool(row).bucket_id, row.readerKey)
    }
  })

  test('a key is claimed by one pool only', () => {
    const keys = autoFedKeys()
    assert.equal(new Set(keys).size, keys.length)
  })

  // ---- (c) what is declared automatic has a reader, and the reader is real ---

  test('a pool declared automatic has a reader; a manual one has none', () => {
    for (const row of bucketRows()) {
      const automatic = row.declaredFeed === 'api_endpoint' || row.declaredFeed === 'browser_extension'
      assert.equal(!!row.reader, automatic, `${bucketKey(row)} is declared ${row.declaredFeed}`)
      assert.equal(row.autoFed, automatic, `${bucketKey(row)} autoFed`)
      assert.equal(row.readerKey != null, automatic, `${bucketKey(row)} readerKey`)
      if (!automatic) continue
      // The helper feeds what is declared api_endpoint, the extension the rest.
      assert.equal(readerHost(row.reader), row.declaredFeed === 'browser_extension' ? 'extension' : 'helper', bucketKey(row))
      assert.ok(row.needs, `${bucketKey(row)} says nothing about what it needs`)
      assert.ok(row.source, `${bucketKey(row)} says nothing about what it reads`)
    }
  })

  test('each reader file exists and spells the label it is said to write', () => {
    const quoted = (text, s) => text.includes(`'${s}'`) || text.includes(`"${s}"`)
    for (const file of readerFiles()) assert.ok(existsSync(join(REPO, file)), `${file} does not exist`)
    const helperIndex = read('helper/src/index.mjs')
    for (const row of bucketRows().filter((r) => r.autoFed)) {
      const [emitSlug, emitLabel] = row.readerKey.split('::')
      assert.equal(emitLabel, row.label, `${row.readerKey}: a reader writes the pool's label byte for byte`)
      const source = read(row.reader)
      const labelSource = row.labelIn ? read(row.labelIn) : source
      assert.ok(quoted(labelSource, row.label), `${row.labelIn || row.reader} does not contain the label '${row.label}'`)
      if (row.labelIn) {
        assert.ok(existsSync(join(REPO, row.labelIn)))
        assert.ok(source.includes(row.labelIn.split('/').pop()), `${row.reader} does not import ${row.labelIn}`)
      }
      // The tool name half of the key is set in the reader, or handed to it by
      // the helper's entry point (the second Claude account).
      assert.ok(quoted(source, emitSlug) || quoted(helperIndex, emitSlug),
        `neither ${row.reader} nor helper/src/index.mjs names the tool '${emitSlug}'`)
      for (const fallback of row.fallbacks || []) {
        assert.ok(quoted(read(fallback), row.label), `fallback ${fallback} does not contain '${row.label}'`)
      }
    }
  })

  test('run over their fixtures, the readers write exactly the keys the matrix claims', () => {
    assert.deepEqual([...emitted.keys()].sort(), autoFedKeys().sort(),
      `reader log: ${pollerLogs.join(' | ') || 'nothing'}`)
    for (const row of bucketRows().filter((r) => r.autoFed)) {
      const { reading, host } = emitted.get(row.readerKey)
      assert.equal(host, readerHost(row.reader), row.readerKey)
      assert.equal(reading.via, row.declaredFeed, `${row.readerKey} via`)
      for (const [field, value] of Object.entries(row.fixtureReading)) {
        assert.equal(reading[field], value, `${row.readerKey} ${field}`)
      }
    }
  })

  // ---- (d) a reading goes in and bucket_status hands it to Ultra --------------

  // What Ultra reads off a bucket_status row (derive.js and app.js).
  const ULTRA_FIELDS = [
    'bucket_id', 'tool_id', 'tool_name', 'provider', 'plan', 'label', 'kind', 'reset_kind', 'intent', 'unit',
    'is_active', 'allotment', 'remaining', 'used', 'used_percent', 'reset_at', 'seconds_left',
    'pct_window_elapsed', 'measured_at', 'via', 'confidence', 'is_stale', 'alert_level',
    'reading_expired', 'last_used_percent', 'last_remaining', 'rollover',
  ]
  // The number typed into each manual pool: distinct per pool, and under 100 so
  // it is a valid "available (%)" for the one manual percent pool.
  const typedAmount = (row) => 11 + bucketRows().filter((r) => !r.autoFed).indexOf(row)

  test('each pool takes a representative reading and bucket_status returns it', async () => {
    for (const row of bucketRows()) {
      const p = pool(row)
      const build = row.autoFed && readerHost(row.reader) === 'extension' ? extensionBuildRow : helperBuildRow
      const reading = row.autoFed
        ? build(emitted.get(row.readerKey).reading, p.bucket_id)
        : settingsReading(p, typedAmount(row))
      assert.ok(reading, `${bucketKey(row)}: no row to insert`)
      await insertReading(db, reading)

      const { rows: [s] } = await db.query('select * from bucket_status where bucket_id = $1', [p.bucket_id])
      for (const field of ULTRA_FIELDS) assert.ok(field in s, `bucket_status has no ${field}`)
      const key = bucketKey(row)
      assert.equal(s.tool_name, toolName(row.slug), key)
      assert.equal(s.label, row.label, key)
      assert.equal(s.unit, row.unit, key)
      assert.equal(s.is_active, true, key)
      assert.equal(s.is_stale, false, `${key} reads stale straight after a reading`)
      assert.equal(s.reading_expired, false, key)
      assert.equal(s.via, reading.via, key)
      assert.equal(s.confidence, reading.confidence, key)
      assert.equal(new Date(s.measured_at).getTime(), Date.parse(reading.measured_at), `${key} measured_at`)
      if (reading.used_percent != null) assert.equal(Number(s.used_percent), reading.used_percent, `${key} used_percent`)
      if (reading.remaining_amount != null) assert.equal(Number(s.remaining), reading.remaining_amount, `${key} remaining`)
      if (reading.used_amount != null) assert.equal(Number(s.used), reading.used_amount, `${key} used`)
      if (reading.resets_at != null) {
        assert.equal(new Date(s.reset_at).getTime(), Date.parse(reading.resets_at), `${key} reset_at`)
        assert.ok(Number(s.seconds_left) > 0, `${key} seconds_left`)
      }
      // A window pool has a clock to draw around once it has been read.
      if (row.surface === 'dial') assert.ok(s.reset_at != null, `${key} has no reset time to draw a window around`)
    }
  })

  // ---- (e) each pool lands on the surface the matrix says ---------------------

  const expectedBefore = (row) => (row.surface === 'dial-after-allotment' ? row.beforeAllotment : row.surface)
  const expectedAfter = (row) => (row.surface === 'dial-after-allotment' ? 'dial' : (row.afterAllotment ?? row.surface))

  // One tool at a time, so the six-dial ceiling of the automatic layout never
  // decides the answer: this is the rule for the tool, not for a crowded board.
  async function assertEachPresetAlone(expected, when) {
    const b = await board(db)
    for (const slug of presetSlugs()) {
      const rows = rowsForSlug(slug)
      const own = b.rollups.filter((r) => r.tool === toolName(slug))
      if (rows[0].surface === 'none') {
        assert.equal(own.length, 0, `${slug} has no pools, so nothing to group`)
        const empty = surfaces(own, b)
        assert.equal(empty.stage.slots.length + empty.stage.railEntries.length, 0, slug)
        continue
      }
      assert.equal(own.length, 1, `${slug} groups into one tool`)
      const { surfaceOf } = surfaces(own, b)
      for (const row of rows) {
        assert.equal(surfaceOf(pool(row).bucket_id), expected(row), `${bucketKey(row)} ${when}`)
      }
    }
  }

  test('with a reading in every pool, each preset lands where the matrix says', async () => {
    await assertEachPresetAlone(expectedBefore, 'before any size is typed in')
    // A dial-after-allotment pool does not draw yet, and says where it sits.
    for (const slug of allotmentDialSlugs()) {
      const b = await board(db)
      const own = b.rollups.find((r) => r.tool === toolName(slug))
      assert.equal(gaugeCapable(own), false, `${slug} must not draw a dial before its pool has a size`)
    }
  })

  test('the automatic layout draws a dial for exactly the dial presets', async () => {
    const b = await board(db)
    const { layout } = surfaces(b.rollups, b)
    assert.deepEqual(layout.gauges.map((g) => g.tool).sort(), dialSlugs().map(toolName).sort())
    assert.ok(layout.gauges.length <= layout.capacity)
  })

  test('a dial preset with no plan draws no dial, and its numbers stay on the rail', async () => {
    const b = await board(db)
    for (const slug of dialSlugs()) {
      const own = b.rollups.filter((r) => r.tool === toolName(slug))
      const { stage, surfaceOf } = surfaces(own, { activeTools: b.activeTools, paidTools: { ...b.paidTools, [toolName(slug)]: false } })
      assert.equal(stage.slots.length, 0, `${slug} drew on the stage with no plan`)
      for (const row of rowsForSlug(slug)) {
        // Reset credits only ever show as a badge on a dial, so they have no rail form.
        assert.equal(surfaceOf(pool(row).bucket_id), isResetCreditsBucket(row) ? 'hidden' : 'rail', bucketKey(row))
      }
    }
  })

  test('an inactive tool is on no surface at all', async () => {
    const b = await board(db)
    for (const slug of [...dialSlugs(), 'heygen', 'deepseek']) {
      const own = b.rollups.filter((r) => r.tool === toolName(slug))
      const { stage } = surfaces(own, { activeTools: { ...b.activeTools, [toolName(slug)]: false }, paidTools: b.paidTools })
      assert.equal(stage.slots.length + stage.railEntries.length, 0, slug)
    }
  })

  test('typing a size into a dial-after-allotment pool earns the tool its dial', async () => {
    const targets = bucketRows().filter((r) => r.surface === 'dial-after-allotment')
    assert.deepEqual(targets.map((r) => r.slug).sort(), allotmentDialSlugs())
    for (const row of targets) {
      const p = pool(row)
      // What Settings does when a grant is typed: the size goes on the pool,
      // and the reading that follows carries a used amount and percent.
      await db.query('update limit_buckets set allotment = 300 where id = $1', [p.bucket_id])
      await insertReading(db, settingsReading({ ...p, allotment: 300 }, 120))
      const { rows: [s] } = await db.query('select * from bucket_status where bucket_id = $1', [p.bucket_id])
      assert.equal(Number(s.used_percent), 60, bucketKey(row))
    }
    await assertEachPresetAlone(expectedAfter, 'after a size is typed in')
  })

  test('nine tools can draw a dial; the automatic layout shows six and rails the rest', async () => {
    const b = await board(db)
    const capable = [...dialSlugs(), ...allotmentDialSlugs()].map(toolName)
    assert.equal(capable.length, 9)
    const { layout, surfaceOf } = surfaces(b.rollups, b)
    assert.equal(layout.capacity, 6)
    assert.equal(layout.gauges.length, 6)
    const staged = new Set(layout.gauges.map((g) => g.tool))
    assert.ok([...staged].every((t) => capable.includes(t)))
    // A tool pushed off the stage keeps every number on the rail.
    for (const slug of [...dialSlugs(), ...allotmentDialSlugs()].filter((s) => !staged.has(toolName(s)))) {
      for (const row of rowsForSlug(slug)) {
        assert.equal(surfaceOf(pool(row).bucket_id), isResetCreditsBucket(row) ? 'hidden' : 'rail', bucketKey(row))
      }
    }
  })

  test('a saved placement puts all nine dials on the stage and every rail number on the rail', async () => {
    const stageTools = [...dialSlugs(), ...allotmentDialSlugs()]
    const railTools = presetSlugs().filter((s) => !stageTools.includes(s) && bucketRows().some((r) => r.slug === s))
    const toolId = (slug) => bucketRows().filter((r) => r.slug === slug).map((r) => pool(r).tool_id)[0]
    const entries = [
      ...stageTools.map((slug, position) => ({ tool_id: toolId(slug), surface: 'stage', position })),
      ...railTools.map((slug, position) => ({ tool_id: toolId(slug), surface: 'rail', position })),
    ]
    await db.query('select * from set_ultra_placement($1::jsonb)', [JSON.stringify(entries)])
    const saved = (await db.query('select tool_id, surface, position from ultra_placement')).rows
    const b = await board(db)
    const placement = ultraPlacementByName(saved, b.tools)
    const { layout, surfaceOf } = surfaces(b.rollups, { activeTools: b.activeTools, paidTools: b.paidTools, placement })
    assert.deepEqual(layout.gauges.map((g) => g.tool), stageTools.map(toolName))
    for (const row of bucketRows()) {
      assert.equal(surfaceOf(pool(row).bucket_id), expectedAfter(row), `${bucketKey(row)} on the placed board`)
    }
    await db.query(`select * from set_ultra_placement('[]'::jsonb)`)
  })

  test('the chip, the badge and the Google Flow fold are mounted where the matrix says', () => {
    // app.js imports React and cannot be imported here, so what it mounts is
    // read from its text, the way dashboard/test does.
    const app = read('dashboard/src/app.js')
    assert.match(app, /<\$\{UltraCreditChip\} bucket=\$\{g\.bonusPool\}/)
    assert.match(app, /<\$\{UltraResetBadge\} bucket=\$\{g\.resetCredits\}/)
    const flow = bucketRows().find((r) => r.slug === 'google-flow')
    assert.equal(flow.foldsInto, 'antigravity')
    assert.match(app, /agyOnStage && flowCreditBucket/)
    assert.match(app, /railEntries\.filter\(\(e\) => e\.tool !== "Google Flow"\)/)
  })

  // ---- product defects this suite found ---------------------------------------
  // Each assertion states what should be true. It is not weakened to pass.

  test('PRODUCT DEFECT: a percent pool typed in Settings fills its ring', {
    todo: 'Settings writes remaining_amount only for a percent pool with no size (saveManualBalance, dashboard/src/app.js), and bucket_status derives used_percent only from a percent reading or an allotment, so the Windsurf dial draws an empty ring whatever is typed',
  }, async () => {
    const row = bucketRows().find((r) => r.slug === 'windsurf')
    const { rows: [s] } = await db.query('select * from bucket_status where bucket_id = $1', [pool(row).bucket_id])
    assert.equal(Number(s.remaining), typedAmount(row), 'the typed number did reach the store')
    assert.equal(headroom(JSON.parse(JSON.stringify(s))), typedAmount(row), 'the dial reads the typed percent as what is left')
  })

  test('PRODUCT DEFECT: every auto-fed rail pool has a number the rail can print', {
    todo: 'the Mistral poller writes used_amount only and the pool has no size, so bucket_status.remaining is null and the rail prints a dash under a fresh reading (formatBalance(bucket.remaining) in UltraCreditRail, dashboard/src/app.js)',
  }, async () => {
    const b = await board(db)
    for (const row of bucketRows().filter((r) => r.autoFed && r.surface === 'rail')) {
      const bucket = b.buckets.find((x) => x.bucket_id === pool(row).bucket_id)
      assert.ok(bucket.remaining != null, `${bucketKey(row)} has a fresh reading and nothing to print`)
    }
  })

  // ---- the reader's page -------------------------------------------------------

  test('docs/CAPTURE-PATHS.md covers every preset', () => {
    const doc = read('docs/CAPTURE-PATHS.md')
    for (const slug of presetSlugs()) {
      assert.ok(doc.includes(`\`${slug}\``), `docs/CAPTURE-PATHS.md never mentions \`${slug}\``)
      assert.ok(doc.includes(toolName(slug)), `docs/CAPTURE-PATHS.md never names ${toolName(slug)}`)
    }
    assert.match(doc, /^## What each provider exposes$/m)
  })
})
