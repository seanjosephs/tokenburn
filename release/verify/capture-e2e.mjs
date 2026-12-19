#!/usr/bin/env node
// Capture, end to end: every pool of every catalog preset, from the thing that
// reads it to the pixel that shows it, on a store that is thrown away afterwards.
//
//   node release/verify/capture-e2e.mjs [--out DIR] [--strict]
//
// What runs here is the product, not a copy of it:
//
//   the store      local/src/server.mjs, as a child on a free loopback port,
//                  keeping its data in a temp directory
//   onboarding     the dashboard's own store client and the two calls its Add
//                  form makes, for all 28 presets
//   the helper     helper/src/index.mjs, as a child, with its config, its state
//                  and its home directory in the same temp directory
//   the CLIs       the stand-ins in helper/test/stand-ins, which answer over
//                  each tool's real protocol from the payloads the matrix names
//   the extension  its parsers, over the text a browser gives for the fixture
//                  pages, written through its own store client
//   Settings       the reading the Credits editor writes for a typed number
//   the dashboard  dashboard/, served by that store, in a real browser
//
// What it expects comes from release/verify/capture-matrix.mjs: which pools are
// fed, with what number, and which Ultra surface each lands on.
//
// Nothing here touches a real account. The helper child gets a temp HOME, so it
// cannot see a real ~/.claude or ~/.codex. Its provider calls are answered from
// the committed samples by a preload that never lets a request leave, and the
// browser refuses any address but the scratch store. Every request each of them
// makes is written down, and one check at the end reads the list.
//
// Each check prints one line. PASS and FAIL mean what they say. KNOWN is a
// check that fails because of a product defect that is already written up: it is
// run and shown every time, and it fails the run only under --strict.
// The exit code is 0 when nothing failed, 1 otherwise.
//
// Screenshots (2x) go to --out, or to a temp directory that is kept. Each load
// of Ultra leaves two: the page as an ordinary 1920x1200 window shows it, and
// the whole of it. Their paths are printed at the end.
//
// To add checks, write a phase at the bottom and put it in PHASES. A phase gets
// the context described at `main` and calls check() once per thing it proves.
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { createRequire } from 'node:module'
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, existsSync, realpathSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve, delimiter } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import {
  PRESET_NAMES, READER_FIXTURES, presetSlugs, bucketRows, rowsForSlug, bucketKey, readerHost,
  dialSlugs, allotmentDialSlugs, replayPayload, secondAccountPayload,
} from './capture-matrix.mjs'
import { INSTALLED_PORT, waitForOwnStore } from '../../local/test/scratch-store.mjs'
import { createStore } from '../../dashboard/src/store-client.mjs'
import {
  groupByTool, mergeBucketRows, ultraLayoutModel, displayToolName, isResetCreditsBucket,
} from '../../dashboard/src/derive.js'
import { formatBalance, dialCreditChipModel, resetCreditsBadgeModel } from '../../dashboard/src/ultra-lib.mjs'
import { bucketMap as extensionBucketMap, insertReadings as extensionInsertReadings } from '../../extension/src/lib/store.js'
import { buildRow as extensionBuildRow, readingKey } from '../../extension/src/lib/rows.js'
import { parseGeminiUsage } from '../../extension/src/lib/gemini.js'
import { parseFlowCredits } from '../../extension/src/lib/flow.js'
import { parseHeyGenCredits } from '../../extension/src/lib/heygen.js'
import { parseOpusCredits } from '../../extension/src/lib/opus.js'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (rel) => readFileSync(join(REPO, rel), 'utf8')

const CLAUDE_SDK = 'helper/src/readers/claude-sdk.mjs'
const CODEX_APP_SERVER = 'helper/src/readers/codex-app-server.mjs'
const ANTIGRAVITY = 'helper/src/readers/antigravity.mjs'
const API_POLLERS = 'helper/src/readers/api-pollers.mjs'
const EXT_GEMINI = 'extension/src/lib/gemini.js'
const EXT_FLOW = 'extension/src/lib/flow.js'
const EXT_HEYGEN = 'extension/src/lib/heygen.js'
const EXT_OPUS = 'extension/src/lib/opus.js'
const STAND_INS = join(REPO, 'helper', 'test', 'stand-ins')

// Product defects this script runs into. The check for each is written as what
// should be true; it is reported as KNOWN until the product is fixed, and as a
// plain PASS from then on.
const KNOWN_DEFECTS = {
  'mistral::monthly usage':
    'the Mistral poller writes a used amount only and the pool has no size, so there is no "left" to print and the rail shows a dash under a fresh reading',
  'windsurf::usage allowance':
    'Settings writes a typed percent as remaining_amount only, and bucket_status works a percent out from a percent reading or a size, so the dial draws an empty ring whatever is typed',
  'flow fixture in a browser':
    'the committed Flow fixture has no styles, so a browser gives its label, number and note as one word ("Google Flow credits825Refreshes on Jul 21"); the parser wants a word boundary after the number and reads nothing. Its own tests pass the raw HTML, where stripping the tags leaves spaces. Whether the live page keeps them apart is not something this fixture can show',
  'stale straight after a reading':
    'a tool whose only clocked pool is in minutes and has no size has no headroom to work out, and toolRollup classes a tool with no headroom as stale (classify in dashboard/src/derive.js), so the rail captions a number typed seconds ago "stale · just now" and greys it',
  'rail number runs into its caption':
    'the rail gives the number a fixed 100px column at 40px type (.ultra-credit-compact in dashboard/index.html), so a dollar amount with cents is wider than its column and prints over the caption beside it',
  'Ultra cuts off what does not fit':
    'above 1200px wide Ultra is exactly one window tall with overflow hidden (.tokenburn-shell.is-ultra, .tokenburn-ultra-page and .ultra-dashboard in dashboard/index.html), so dials and rail numbers below the fold are drawn where nobody can see them and the page cannot scroll to them',
}

// ---- reporting ---------------------------------------------------------------

const results = []
const indent = (text) => String(text).split('\n').slice(0, 8).map((l) => `        ${l}`).join('\n')
function report(tag, name, detail) {
  console.log(`${tag.padEnd(5)} ${name}${detail ? `\n${indent(detail)}` : ''}`)
}

// One thing proved. `fn` throws when it is not true; what it returns, if
// anything, is added to the PASS line as the evidence.
async function check(name, fn) {
  try {
    const note = await fn()
    results.push({ name, outcome: 'pass' })
    report('PASS', note ? `${name}: ${note}` : name)
    return true
  } catch (e) {
    results.push({ name, outcome: 'fail' })
    report('FAIL', name, e?.message || String(e))
    return false
  }
}

// A check the product is known to fail, with the reason.
async function known(name, reason, fn) {
  try {
    await fn()
    results.push({ name, outcome: 'pass' })
    report('PASS', `${name} (listed as a known defect, and it no longer reproduces: take it off KNOWN_DEFECTS)`)
  } catch (e) {
    results.push({ name, outcome: 'known' })
    report('KNOWN', name, `${reason}\n${e?.message || e}`)
  }
}

// A check the rest of the run stands on. When it fails there is nothing useful
// left to check, so the run stops there.
class Stop extends Error {}
async function step(name, fn) {
  if (!(await check(name, fn))) throw new Stop(name)
}

// ---- small tools ---------------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const unwrap = ({ data, error }, what) => {
  if (error) throw new Error(`${what}: ${error.message}`)
  return data
}
const isLoopbackHost = (host) => ['127.0.0.1', 'localhost', '::1'].includes(String(host).replace(/^\[|\]$/g, ''))

// Any port the system hands out, except the one an installed Tokenburn uses.
async function freePort() {
  for (;;) {
    const port = await new Promise((done, fail) => {
      const s = createServer()
      s.once('error', fail)
      s.listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => done(p)) })
    })
    if (port !== INSTALLED_PORT) return port
  }
}

// The environment a child gets: a way to find node, the temp home, and what is
// passed here. Nothing else of this process's environment goes along, so a
// child can find no real login, key or config directory through it.
function childEnv(ctx, extra = {}) {
  return {
    PATH: [dirname(process.execPath), process.env.PATH || ''].join(delimiter),
    HOME: ctx.home,
    USERPROFILE: ctx.home,
    TMPDIR: ctx.tmp,
    ...extra,
  }
}

function run(command, args, { env, cwd = REPO, timeoutMs = 120000 } = {}) {
  return new Promise((done) => {
    const child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (d) => { out += d })
    child.stderr.on('data', (d) => { out += d })
    const timer = setTimeout(() => { out += '\n(killed: no exit within the time allowed)'; child.kill('SIGKILL') }, timeoutMs)
    child.on('error', (e) => { clearTimeout(timer); done({ code: -1, out: `${out}\n${e.message}` }) })
    child.on('exit', (code) => { clearTimeout(timer); done({ code, out }) })
  })
}

async function stopChild(child) {
  if (!child || child.exitCode != null || child.signalCode != null) return
  const gone = new Promise((r) => child.once('exit', r))
  child.kill('SIGTERM')
  const hard = setTimeout(() => { try { child.kill('SIGKILL') } catch {} }, 3000)
  await gone
  clearTimeout(hard)
}

// The reading Settings writes when a number is typed into a pool
// (saveManualBalance in dashboard/src/app.js): the amount left, and a used
// amount and percent only when the pool has a size to work them out against.
function settingsReading(bucket, remaining, allotment = null) {
  const row = {
    bucket_id: bucket.bucket_id,
    measured_at: new Date().toISOString(),
    remaining_amount: remaining,
    via: 'manual',
    confidence: 'manual',
    raw: { source: 'value_manual_balance', tool: bucket.tool, label: bucket.label, reset_at: null, rollover: false },
  }
  if (allotment != null && allotment > 0) {
    const used = Math.max(0, allotment - remaining)
    row.used_amount = used
    row.used_percent = Math.max(0, Math.min(100, (used / allotment) * 100))
  }
  return row
}

// The number typed into each manual pool: distinct per pool, and under 100 so
// it is a valid percent for the one manual percent pool.
const manualRows = () => bucketRows().filter((r) => !r.autoFed)
const typedAmount = (row) => 11 + manualRows().indexOf(row)

// What the dashboard holds after a load (load() in dashboard/src/app.js), asked
// of the store the same way: the same selects, the same merge, the same grouping.
async function board(ctx) {
  const status = unwrap(await ctx.store.from('bucket_status').select('*'), 'bucket_status')
  const tools = unwrap(await ctx.store.from('tools').select('id,name,provider,plan,is_active'), 'tools')
  const meta = unwrap(await ctx.store.from('limit_buckets').select('id,label,rollover,anchor_at,reset_interval,purchasable'), 'limit_buckets')
  // The loader hangs the newest reading's raw payload on each reset-credits
  // pool, which is where the badge finds each credit's own expiry.
  for (const b of status.filter(isResetCreditsBucket)) {
    const newest = unwrap(await ctx.store.from('readings').select('raw').eq('bucket_id', b.bucket_id)
      .order('measured_at', { ascending: false }).limit(1), 'readings')
    if (newest[0]?.raw) b.raw = newest[0].raw
  }
  const buckets = mergeBucketRows(status, meta, tools)
  const byId = new Map(buckets.map((b) => [b.bucket_id, b]))
  const activeTools = Object.fromEntries(tools.map((t) => [displayToolName(t.name), t.is_active !== false]))
  const paidTools = Object.fromEntries(tools.map((t) => [displayToolName(t.name), !!t.plan && !/^free$/i.test(t.plan)]))
  return {
    buckets, tools, rollups: groupByTool(buckets), activeTools, paidTools,
    bucketFor: (row) => byId.get(ctx.pools.get(bucketKey(row))?.bucket_id) || null,
  }
}

// ---- the browser ---------------------------------------------------------------

// Playwright is not a dependency of this repo. It is looked up wherever Node
// can already find it (a global install on NODE_PATH counts).
function loadPlaywright() {
  try { return createRequire(import.meta.url)('playwright') }
  catch (e) {
    throw new Error(`Playwright is not installed where Node can find it (${e.code || e.message}). `
      + 'Install it once with "npm install -g playwright && npx playwright install chromium", '
      + 'and set NODE_PATH to the output of "npm root -g".')
  }
}

// A fresh browser context: nothing remembered from an earlier load, every
// request written down, and anything that is not the scratch store refused
// before it leaves.
async function newContext(ctx, name) {
  const context = await ctx.browser.newContext({ viewport: { width: 1920, height: 1200 }, deviceScaleFactor: 2 })
  const problems = []
  await context.route('**/*', (route) => {
    const url = route.request().url()
    if (/^(data|blob|about):/.test(url)) return route.continue()
    ctx.requests.push({ from: `browser (${name})`, url })
    let allowed = false
    try { allowed = new URL(url).origin === ctx.url } catch {}
    return allowed ? route.continue() : route.abort()
  })
  context.on('page', (page) => {
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`) })
    page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
    page.on('requestfailed', (r) => problems.push(`request failed: ${r.url()} (${r.failure()?.errorText || 'no reason given'})`))
    page.on('response', (r) => { if (r.status() >= 400) problems.push(`HTTP ${r.status()}: ${r.url()}`) })
  })
  ctx.contexts.push(context)
  return { context, problems }
}

// What Ultra is showing, read off the page: each dial with its ring labels, its
// chip and its badge; each number on the credit rail; each pool ring.
const readUltra = (page) => page.evaluate(() => {
  const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : null)
  const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right } }
  // Where the characters are, which is not where the element's own box is when
  // the text is wider than the column it was given.
  const inkBox = (el) => { const r = document.createRange(); r.selectNodeContents(el); return box(r) }
  const gauges = [...document.querySelectorAll('[data-ultra-gauge]')].map((g) => {
    const chip = g.querySelector('.ultra-credit-chip')
    const chipParts = chip ? chip.querySelectorAll('span') : []
    return {
      tool: g.getAttribute('data-ultra-gauge'),
      rings: [...g.querySelectorAll('.ultra-ring-label')].map(text),
      chip: chip ? { amount: text(chipParts[0]), label: text(chipParts[1]) } : null,
      badge: text(g.querySelector('.ultra-reset-badge')),
      box: box(g),
    }
  })
  const rail = [...document.querySelectorAll('.ultra-credit-compact')].map((c) => {
    const icon = c.querySelector('.ultra-credit-icon-compact')
    const mark = icon && (icon.querySelector('img[alt]') || icon.querySelector('span[title]'))
    const balance = c.querySelector('.ultra-credit-balance-compact')
    const caption = c.querySelector('.ultra-credit-countdown-compact')
    return {
      tool: mark ? (mark.getAttribute('alt') || mark.getAttribute('title')) : null,
      balance: text(balance),
      label: text(c.querySelector('.ultra-credit-bucket-label')),
      caption: text(caption),
      box: box(c),
      balanceInk: balance ? inkBox(balance) : null,
      captionInk: caption ? inkBox(caption) : null,
    }
  })
  const pools = [...document.querySelectorAll('[data-ultra-pool]')].map((p) => p.getAttribute('data-ultra-pool'))
  const scroller = document.scrollingElement
  return {
    gauges, rail, pools,
    window: { width: window.innerWidth, height: window.innerHeight },
    canScroll: scroller.scrollHeight > window.innerHeight + 1,
  }
})

// What Ultra drew that is not inside the window.
const cutOff = (dom) => [
  ...dom.gauges.filter((g) => g.box.bottom > dom.window.height + 1).map((g) => `${g.tool} (dial)`),
  ...dom.rail.filter((e) => e.box.bottom > dom.window.height + 1).map((e) => `${e.tool}${e.label ? ` ${e.label}` : ''} (${e.balance})`),
]

// Open the dashboard in a fresh context and wait until Ultra has drawn `dials`
// dials. Two readings and two screenshots come back:
//
//   asSeen  the page in an ordinary 1920x1200 window
//   dom     the same page with the window made tall enough to hold all of it
//
// Ultra is one window tall and does not scroll, so "full page" has to be made
// by growing the window; a full-page screenshot of the ordinary window would
// stop at its bottom edge. The checks read `dom`, where everything is drawn.
//
// The first-run "Set up Tokenburn" card is closed with its own hide button
// before anything is measured: it prints the absolute path of this checkout,
// which does not belong in a picture that may be passed around.
async function loadUltra(ctx, name, dials, shot) {
  const { context, problems } = await newContext(ctx, name)
  const page = await context.newPage()
  await page.goto(`${ctx.url}/#/ultra`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('main.ultra-dashboard', { timeout: 60000 })
  try {
    await page.waitForFunction((n) => document.querySelectorAll('[data-ultra-gauge]').length === n, dials, { timeout: 30000 })
  } catch { /* the checks that follow say what was drawn instead */ }
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.evaluate(() => document.fonts?.ready).catch(() => {})
  const hide = page.locator('.setup-guide-dismiss')
  if (await hide.count()) await hide.first().click()
  await sleep(900)

  const snap = async (suffix) => {
    const path = join(ctx.out, `${shot}-${suffix}.png`)
    await page.screenshot({ path, fullPage: true })
    ctx.screenshots.push(path)
  }
  const asSeen = await readUltra(page)
  await snap('as-seen-1920x1200')

  let dom = asSeen
  for (let i = 0; i < 4; i++) {
    const lowest = Math.max(0, ...dom.gauges.map((g) => g.box.bottom), ...dom.rail.map((e) => e.box.bottom))
    if (lowest + 48 <= dom.window.height) break
    await page.setViewportSize({ width: dom.window.width, height: Math.ceil(lowest + 48) })
    await sleep(900)
    dom = await readUltra(page)
  }
  await snap('full')
  await context.close()
  return { dom, asSeen, problems }
}

// ---- where the matrix says a pool is, for one population of the stage ----------

const isResetRow = (row) => row.label === 'reset credits'

// `phase` is 'before' or 'after' the three dial-after-allotment pools have been
// given a size. `staged` is the set of tool names expected to draw a dial.
function whereOnBoard(row, phase, staged) {
  if (row.label == null) return 'none'
  const name = PRESET_NAMES[row.slug]
  // Off the stage a tool keeps every number on the rail, except a reset count,
  // which only ever shows as a badge on a dial.
  if (!staged.has(name)) {
    if (row.foldsInto && staged.has(PRESET_NAMES[row.foldsInto])) return 'folded'
    return isResetRow(row) ? 'hidden' : 'rail'
  }
  if (row.surface === 'dial-after-allotment') return phase === 'after' ? 'dial' : row.beforeAllotment
  return phase === 'after' ? (row.afterAllotment ?? row.surface) : row.surface
}

// One check per preset: what the page shows for it against what the matrix says.
async function checkBoard(ctx, tag, dom, phase, stagedNames) {
  const staged = new Set(stagedNames)
  const b = await board(ctx)
  const now = Date.now()
  const gaugeOf = (name) => dom.gauges.find((g) => g.tool === name)

  await check(`${tag}: the stage draws a dial for exactly ${stagedNames.length} tools`, () => {
    assert.deepEqual(dom.gauges.map((g) => g.tool).sort(), [...staged].sort())
    assert.deepEqual(dom.pools, [], 'no pool ring was expected on this board')
    return dom.gauges.map((g) => g.tool).join(', ')
  })

  for (const slug of presetSlugs()) {
    const name = PRESET_NAMES[slug]
    await check(`${tag}: ${name}`, () => {
      const want = rowsForSlug(slug).map((row) => ({ row, where: whereOnBoard(row, phase, staged) }))
      const gauge = gaugeOf(name)
      const mine = dom.rail.filter((e) => e.tool === name)
      const notes = []

      if (want.every((w) => w.where === 'none')) {
        assert.equal(gauge, undefined, 'a preset with no pools drew a dial')
        assert.equal(mine.length, 0, 'a preset with no pools has a number on the rail')
        return 'no pools, so nothing is drawn'
      }

      if (staged.has(name)) {
        assert.ok(gauge, 'no dial on the stage')
        const rings = want.filter((w) => w.where === 'dial').length
        assert.equal(gauge.rings.length, rings, `expected ${rings} ring(s), the dial labels ${JSON.stringify(gauge.rings)}`)
        notes.push(`dial, ${rings} ring${rings === 1 ? '' : 's'} (${gauge.rings.join(', ')})`)
      } else {
        assert.equal(gauge, undefined, 'drew a dial, and the matrix says it has none here')
      }

      for (const { row, where } of want) {
        const key = bucketKey(row)
        const bucket = b.bucketFor(row)
        assert.ok(bucket, `${key} is not in bucket_status`)
        if (where === 'chip') {
          const model = dialCreditChipModel(bucket, now)
          assert.ok(model, `${key} has no balance for a chip`)
          assert.ok(gauge.chip, `${key}: the dial has no chip`)
          assert.equal(gauge.chip.amount, model.amountText, `${key} chip`)
          notes.push(`chip ${gauge.chip.amount} ${gauge.chip.label || ''}`.trim())
        } else if (where === 'badge') {
          const model = resetCreditsBadgeModel(bucket, now)
          assert.ok(model, `${key} has nothing for a badge`)
          assert.ok(gauge.badge && gauge.badge.includes(model.shortText), `${key}: the badge reads ${JSON.stringify(gauge.badge)}, expected ${model.shortText}`)
          notes.push(`badge "${gauge.badge}"`)
        } else if (where === 'folded') {
          const host = gaugeOf(PRESET_NAMES[row.foldsInto])
          const model = dialCreditChipModel({ ...bucket, label: 'flow credits' }, now)
          assert.ok(host?.chip, `${key}: ${PRESET_NAMES[row.foldsInto]}'s dial has no chip to carry it`)
          assert.equal(host.chip.amount, model.amountText, `${key} folded chip`)
          assert.match(host.chip.label || '', /^flow/, `${key} folded chip label`)
          notes.push(`on ${PRESET_NAMES[row.foldsInto]}'s dial as chip ${host.chip.amount} ${host.chip.label}`)
        } else if (where === 'rail') {
          const railRows = want.filter((w) => w.where === 'rail')
          const entry = railRows.length === 1 && mine.length === 1 ? mine[0] : mine.find((e) => e.label === row.label)
          assert.ok(entry, `${key}: no number on the rail (the rail has ${JSON.stringify(mine)})`)
          if (entry.label != null) assert.equal(entry.label, row.label, `${key} rail label`)
          if (!(key in KNOWN_DEFECTS)) {
            assert.notEqual(entry.balance, '—', `${key}: the rail prints a dash`)
            assert.equal(entry.balance, formatBalance(bucket.remaining, bucket.unit), `${key} rail number`)
          }
          notes.push(`rail ${entry.balance}${railRows.length > 1 ? ` (${row.label})` : ''}`)
        }
      }
      // A hidden pool, and a folded one, has no rail entry: the count says so.
      const railCount = want.filter((w) => w.where === 'rail').length
      assert.equal(mine.length, railCount, `the rail shows ${mine.length} number(s) for ${name}, expected ${railCount}: ${JSON.stringify(mine)}`)
      const hidden = want.filter((w) => w.where === 'hidden').map((w) => w.row.label)
      if (hidden.length) notes.push(`not shown: ${hidden.join(', ')}`)
      return notes.join('; ')
    })
  }

  await check(`${tag}: the rail holds no number the matrix does not account for`, () => {
    const expected = bucketRows().filter((row) => whereOnBoard(row, phase, staged) === 'rail').length
    const strangers = dom.rail.filter((e) => !Object.values(PRESET_NAMES).includes(e.tool))
    assert.deepEqual(strangers, [], 'rail entries for tools the catalog does not have')
    assert.equal(dom.rail.length, expected)
    return `${expected} numbers`
  })
}

// ---- phases ----------------------------------------------------------------------

async function startStore(ctx) {
  await step('a scratch store starts on a free loopback port and keeps its data in the temp directory', async () => {
    ctx.port = await freePort()
    ctx.url = `http://127.0.0.1:${ctx.port}`
    const dataDir = join(ctx.root, 'store-data')
    const supportDir = join(ctx.root, 'store-support')
    mkdirSync(dataDir); mkdirSync(supportDir)
    const child = spawn(process.execPath, [join(REPO, 'local', 'src', 'server.mjs')], {
      cwd: REPO,
      env: childEnv(ctx, {
        TOKENBURN_PORT: String(ctx.port),
        TOKENBURN_DATA_DIR: dataDir,
        TOKENBURN_SUPPORT_DIR: supportDir,
        TOKENBURN_DASHBOARD: join(REPO, 'dashboard'),
      }),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    ctx.storeChild = child
    ctx.storeLog = ''
    child.stdout.on('data', (d) => { ctx.storeLog += d })
    child.stderr.on('data', (d) => { ctx.storeLog += d })
    const exited = new Promise((_, fail) => child.once('exit', (code) => fail(new Error(`the store exited (${code}) before it answered:\n${ctx.storeLog}`))))
    exited.catch(() => {})
    // waitForOwnStore refuses a store that keeps its data anywhere else, so a
    // port clash can never send these writes to an installed Tokenburn.
    const health = await Promise.race([waitForOwnStore(ctx.url, dataDir), exited])
    // Everything this script itself sends goes through one fetch that writes
    // the address down first.
    ctx.fetch = (url, init) => { ctx.requests.push({ from: 'this script', url: String(url) }); return fetch(url, init) }
    ctx.store = createStore(ctx.url, { fetch: ctx.fetch })
    return `${ctx.url}, data in ${health.dataDir}`
  })
}

async function onboardEveryPreset(ctx) {
  await step('all 28 presets are added the way the Add form adds them, each with a plan', async () => {
    const catalog = unwrap(await ctx.store.from('tool_catalog').select('slug,name,provider'), 'tool_catalog')
    assert.deepEqual(catalog.map((c) => c.slug).sort(), presetSlugs())
    let own = 0
    let attached = 0
    for (const slug of presetSlugs()) {
      const c = catalog.find((x) => x.slug === slug)
      assert.equal(c.name, PRESET_NAMES[slug], slug)
      // submitOnboard in dashboard/src/app.js: a tool whose provider already has
      // an active subscription joins it; any other gets one of its own.
      const subs = unwrap(await ctx.store.from('subscriptions').select('*'), 'subscriptions')
      const same = subs.find((s) => s.status !== 'canceled' && String(s.provider || '').toLowerCase() === String(c.provider || '').toLowerCase())
      if (same) {
        unwrap(await ctx.store.rpc('onboard_tool_on_subscription', { p_slug: slug, p_subscription_id: same.id }), `onboard ${slug}`)
        attached++
      } else {
        unwrap(await ctx.store.rpc('onboard_subscription', {
          p_slug: slug,
          p_plan_label: `${c.name} plan`,
          p_cadence: 'monthly',
          p_price: 20,
          p_plan_catalog_id: null,
          p_catalog_as_of: null,
          p_billing_anchor: null,
          p_managed_via: 'provider_direct',
        }), `onboard ${slug}`)
        own++
      }
    }
    const slugs = unwrap(await ctx.store.from('bucket_slugs').select('*'), 'bucket_slugs')
    ctx.pools = new Map(slugs.map((r) => [`${r.slug}::${r.label}`, r]))
    assert.deepEqual([...ctx.pools.keys()].sort(), bucketRows().map(bucketKey).sort(), 'the pools the store made are not the pools the matrix lists')
    return `${own} with a subscription of their own, ${attached} joined to one their provider already had, ${ctx.pools.size} pools`
  })
}

// Everything the helper child needs, written into the temp directory: the
// payloads the stand-in CLIs replay, the answers for the provider hosts, the
// preload that gives those answers, and the helper's own config.
function prepareHelper(ctx) {
  const now = Date.now()
  const dir = join(ctx.root, 'helper')
  const bin = join(dir, 'bin')
  mkdirSync(bin, { recursive: true })
  const fixtureText = (file) => (READER_FIXTURES[file].file ? read(READER_FIXTURES[file].file) : null)
  const put = (name, value) => { const p = join(dir, name); writeFileSync(p, JSON.stringify(value)); return p }

  const claude = replayPayload(CLAUDE_SDK, fixtureText(CLAUDE_SDK), now)
  const claudeFirst = put('claude-first-account.json', claude)
  const claudeSecond = put('claude-second-account.json', secondAccountPayload(claude))
  const codex = put('codex-rate-limits.json', replayPayload(CODEX_APP_SERVER, fixtureText(CODEX_APP_SERVER), now))
  const agy = put('agy-usage.json', replayPayload(ANTIGRAVITY, null, now))

  // The helper reads the second Claude account by running the same command with
  // CLAUDE_CONFIG_DIR set to that login's directory. The stand-in replays one
  // payload, so this chooses the payload by that directory and then hands over
  // to the stand-in, which does all the talking.
  const enterpriseDir = join(ctx.home, '.claude-enterprise')
  mkdirSync(enterpriseDir, { recursive: true })
  const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`
  const claudeBin = join(bin, 'claude')
  writeFileSync(claudeBin, [
    '#!/bin/sh',
    `if [ "$CLAUDE_CONFIG_DIR" = ${q(enterpriseDir)} ]; then`,
    `  TOKENBURN_STANDIN_CLAUDE_FIXTURE=${q(claudeSecond)}`,
    'else',
    `  TOKENBURN_STANDIN_CLAUDE_FIXTURE=${q(claudeFirst)}`,
    'fi',
    'export TOKENBURN_STANDIN_CLAUDE_FIXTURE',
    `exec ${q(join(STAND_INS, 'claude'))} "$@"`,
    '',
  ].join('\n'))
  chmodSync(claudeBin, 0o755)

  const api = READER_FIXTURES[API_POLLERS]
  const answers = Object.fromEntries(Object.entries(api.byHost).map(
    ([host, a]) => [host, a.file ? JSON.parse(read(a.file)) : a.standIn]))
  const answersPath = put('provider-answers.json', answers)
  const netLog = join(dir, 'requests.jsonl')
  writeFileSync(netLog, '')

  // Loaded into the helper before its own code. It answers a provider host from
  // the samples and passes a loopback address through, and writes down both.
  // The real fetch is never called for anything that is not on this machine.
  const preload = join(dir, 'no-network.mjs')
  writeFileSync(preload, `import { appendFileSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
const LOG = ${JSON.stringify(netLog)}
const answers = JSON.parse(readFileSync(${JSON.stringify(answersPath)}, 'utf8'))
const note = (o) => appendFileSync(LOG, JSON.stringify(o) + '\\n')
note({ event: 'start', script: process.argv[1] || null, home: homedir() })
const real = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url)
  const host = url.hostname.replace(/^\\[|\\]$/g, '')
  if (host === '127.0.0.1' || host === 'localhost' || host === '::1') {
    note({ event: 'fetch', origin: url.origin, path: url.pathname, external: false })
    return real(input, init)
  }
  const body = answers[url.hostname]
  note({ event: 'fetch', origin: url.origin, path: url.pathname, external: true, answered: body !== undefined })
  const reply = body !== undefined ? body : { error: 'capture-e2e has no stand-in for this host' }
  return new Response(JSON.stringify(reply), { status: body !== undefined ? 200 : 502, headers: { 'content-type': 'application/json' } })
}
`)

  const config = put('local-config.json', {
    url: ctx.url,
    claudeEnterprise: { configDir: enterpriseDir },
    apiKeys: api.apiKeys,
  })
  const stateDir = join(dir, 'state')
  mkdirSync(stateDir)

  ctx.helper = {
    netLog,
    hosts: Object.keys(api.byHost).sort(),
    env: childEnv(ctx, {
      TOKENBURN_HELPER_CONFIG: config,
      TOKENBURN_HELPER_STATE: stateDir,
      TOKENTOOL_CLAUDE_BIN: claudeBin,
      TOKENTOOL_CODEX_BIN: join(STAND_INS, 'codex'),
      TOKENTOOL_ANTIGRAVITY_BIN: join(STAND_INS, 'agy'),
      TOKENBURN_STANDIN_CODEX_FIXTURE: codex,
      TOKENBURN_STANDIN_AGY_FIXTURE: agy,
      NODE_OPTIONS: `--import ${pathToFileURL(preload).href}`,
    }),
  }
}

const helperLog = (out) => out.split('\n').filter(Boolean).map((l) => l.replace(/^\S+Z /, ''))

async function runTheHelper(ctx) {
  const helperRows = bucketRows().filter((r) => r.autoFed && readerHost(r.reader) === 'helper')
  let first = null

  await step('the helper runs once against the stand-in CLIs and the sampled provider answers', async () => {
    for (const name of ['claude', 'codex', 'agy']) assert.ok(existsSync(join(STAND_INS, name)), `helper/test/stand-ins/${name} is missing`)
    prepareHelper(ctx)
    first = await run(process.execPath, [join(REPO, 'helper', 'src', 'index.mjs')], { env: ctx.helper.env })
    ctx.helper.firstRun = first.out
    assert.equal(first.code, 0, `the helper exited ${first.code}:\n${first.out}`)
    return `exit 0, ${helperLog(first.out).length} log lines`
  })

  await check(`the helper writes one reading for each of the ${helperRows.length} pools the matrix says it feeds`, () => {
    const wrote = /wrote (\d+) reading\(s\)/.exec(first.out)
    assert.ok(wrote, `no "wrote N reading(s)" line:\n${helperLog(first.out).join('\n')}`)
    assert.equal(Number(wrote[1]), helperRows.length, helperLog(first.out).join('\n'))
    return wrote[0]
  })

  await check('every key the helper emits resolves to a pool (no "nothing tracked under that name")', () => {
    const skipped = helperLog(first.out).filter((l) => /nothing tracked under that name/.test(l))
    assert.deepEqual(skipped, [])
    const complaints = helperLog(first.out).filter((l) => /reader error|so no reading|skipped:|error:/.test(l))
    assert.deepEqual(complaints, [], 'the helper logged a reader that could not read')
  })

  await check('a second run finds nothing changed and writes nothing', async () => {
    const again = await run(process.execPath, [join(REPO, 'helper', 'src', 'index.mjs')], { env: ctx.helper.env })
    assert.equal(again.code, 0, again.out)
    const line = helperLog(again.out).find((l) => /nothing to write/.test(l))
    assert.ok(line, `expected "nothing to write":\n${helperLog(again.out).join('\n')}`)
    assert.match(line, new RegExp(`\\(${helperRows.length} unchanged\\)`))
    return line
  })

  await check('the helper and the CLIs it started saw the temp home, never the real one', () => {
    const events = readFileSync(ctx.helper.netLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    ctx.helper.events = events
    const starts = events.filter((e) => e.event === 'start')
    assert.ok(starts.length > 0, 'the preload never ran')
    for (const s of starts) assert.equal(s.home, ctx.home, `${s.script} ran with home ${s.home}`)
    const scripts = new Set(starts.map((s) => s.script))
    for (const name of ['claude', 'codex', 'agy']) {
      assert.ok(scripts.has(join(STAND_INS, name)), `the stand-in ${name} was never started (started: ${[...scripts].join(', ')})`)
    }
    assert.notEqual(realpathSync(ctx.home), realpathSync(process.env.HOME || tmpdir()), 'the temp home is the real home')
    return `${starts.length} processes, all with HOME=${ctx.home}`
  })

  await check('the helper asked each provider host once per run, and every one was answered from a sample on this machine', () => {
    const fetches = ctx.helper.events.filter((e) => e.event === 'fetch')
    const external = fetches.filter((e) => e.external)
    assert.deepEqual([...new Set(external.map((e) => new URL(e.origin).hostname))].sort(), ctx.helper.hosts)
    assert.deepEqual(external.filter((e) => !e.answered), [], 'a provider host had no sample to answer from')
    // Two runs so far, one call to each host in each.
    for (const host of ctx.helper.hosts) {
      assert.equal(external.filter((e) => new URL(e.origin).hostname === host).length, 2, `calls to ${host}`)
    }
    const local = fetches.filter((e) => !e.external)
    assert.ok(local.length > 0)
    for (const e of local) assert.equal(e.origin, ctx.url, `the helper talked to ${e.origin}, which is not the scratch store`)
    for (const e of fetches) ctx.requests.push({ from: e.external ? 'the helper (answered locally, never sent)' : 'the helper', url: `${e.origin}${e.path}`, answeredLocally: !!e.external })
    return `${external.length} provider calls answered locally (${ctx.helper.hosts.join(', ')}), ${local.length} calls to the scratch store`
  })
}

async function runTheExtension(ctx) {
  const now = Date.now()
  const extensionRows = bucketRows().filter((r) => r.autoFed && readerHost(r.reader) === 'extension')
  let readings = []

  const say = (r) => `${readingKey(r)} ${r.used_percent != null ? `${r.used_percent}%` : r.remaining_amount}`

  await check('the extension parsers read their fixtures', () => {
    // Each parser gets what its own tests give it: the committed fixture file
    // for Gemini and Flow, and the matrix's stand-in text for the two pages
    // that have no committed fixture.
    readings = [
      ...parseGeminiUsage(read(READER_FIXTURES[EXT_GEMINI].file), { capturedAt: now }),
      ...parseFlowCredits(read(READER_FIXTURES[EXT_FLOW].file), { capturedAt: now }),
      ...parseHeyGenCredits(READER_FIXTURES[EXT_HEYGEN].standIn, { capturedAt: now }),
      ...parseOpusCredits(READER_FIXTURES[EXT_OPUS].standIn, { capturedAt: now }),
    ]
    assert.deepEqual(readings.map(readingKey).sort(), extensionRows.map((r) => r.readerKey).sort())
    return readings.map(say).join(', ')
  })

  // In Chrome the content scripts send document.body.innerText, not the page's
  // HTML. This asks a real browser for that text from each fixture page and
  // runs the parser over it, which is the closest a fixture gets to a visit.
  const { context } = await newContext(ctx, 'fixture pages')
  const page = await context.newPage()
  const innerText = async (file) => {
    await page.setContent(read(READER_FIXTURES[file].file))
    return page.evaluate(() => (document.body ? document.body.innerText || '' : ''))
  }
  const sameAsFixture = (fromBrowser, file) => {
    const want = readings.filter((r) => extensionRows.some((row) => row.reader === file && row.readerKey === readingKey(r)))
    assert.deepEqual(fromBrowser.map(say).sort(), want.map(say).sort())
    return fromBrowser.map(say).join(', ')
  }
  const geminiText = await innerText(EXT_GEMINI)
  const flowText = await innerText(EXT_FLOW)
  await context.close()
  await check('the Gemini parser reads the same numbers from the text a browser gives for its fixture page',
    () => sameAsFixture(parseGeminiUsage(geminiText, { capturedAt: now }), EXT_GEMINI))
  await known('the Flow parser reads the same number from the text a browser gives for its fixture page',
    KNOWN_DEFECTS['flow fixture in a browser'],
    () => sameAsFixture(parseFlowCredits(flowText, { capturedAt: now }), EXT_FLOW))

  await check(`the extension's store client writes its ${extensionRows.length} readings`, async () => {
    // handleReadings in extension/src/background/service-worker.js.
    const cfg = { url: ctx.url, fetch: ctx.fetch }
    const map = await extensionBucketMap(cfg)
    const rows = readings.map((r) => {
      const id = map.get(readingKey(r))
      assert.ok(id, `${readingKey(r)} resolves to no pool through the extension's bucket map`)
      return extensionBuildRow(r, id)
    })
    const inserted = await extensionInsertReadings(cfg, rows)
    assert.equal(inserted.length, extensionRows.length)
    return `${inserted.length} rows`
  })
}

async function typeTheManualPools(ctx) {
  await check(`Settings-shaped readings go into the ${manualRows().length} pools nothing reads`, async () => {
    for (const row of manualRows()) {
      const pool = ctx.pools.get(bucketKey(row))
      const reading = settingsReading({ bucket_id: pool.bucket_id, tool: PRESET_NAMES[row.slug], label: row.label }, typedAmount(row))
      unwrap(await ctx.store.from('readings').insert(reading), `reading for ${bucketKey(row)}`)
    }
    return manualRows().map((r) => `${bucketKey(r)}=${typedAmount(r)}`).slice(0, 4).join(', ') + ', ...'
  })
}

async function readBackFromTheStore(ctx) {
  const status = unwrap(await ctx.store.from('bucket_status').select('*'), 'bucket_status')
  const byId = new Map(status.map((s) => [s.bucket_id, s]))
  const statusFor = (row) => byId.get(ctx.pools.get(bucketKey(row)).bucket_id)

  await check('bucket_status hands back every auto-fed pool with the number its reader was given', () => {
    for (const row of bucketRows().filter((r) => r.autoFed)) {
      const s = statusFor(row)
      const key = bucketKey(row)
      assert.ok(s?.measured_at, `${key} has no reading`)
      assert.equal(s.via, row.declaredFeed, `${key} via`)
      assert.equal(s.is_stale, false, `${key} reads stale straight after a reading`)
      const column = { used_percent: 'used_percent', remaining_amount: 'remaining', used_amount: 'used' }
      for (const [field, value] of Object.entries(row.fixtureReading)) {
        assert.equal(Number(s[column[field]]), value, `${key} ${field}`)
      }
    }
    return `${bucketRows().filter((r) => r.autoFed).length} pools`
  })

  await check('bucket_status hands back every typed pool with the number typed', () => {
    for (const row of manualRows()) {
      const s = statusFor(row)
      assert.equal(Number(s.remaining), typedAmount(row), bucketKey(row))
      assert.equal(s.via, 'manual', bucketKey(row))
    }
    return `${manualRows().length} pools`
  })

  const windsurf = bucketRows().find((r) => bucketKey(r) === 'windsurf::usage allowance')
  await known('a percent typed into Windsurf in Settings gives its ring something to draw', KNOWN_DEFECTS[bucketKey(windsurf)], () => {
    const s = statusFor(windsurf)
    assert.notEqual(s.used_percent, null, `bucket_status.used_percent is null for a typed ${typedAmount(windsurf)}% left`)
  })
}

async function ultraAsOnboarded(ctx) {
  const staged = dialSlugs().map((s) => PRESET_NAMES[s])
  const tag = 'Ultra, as onboarded'
  const { dom, asSeen, problems } = await loadUltra(ctx, 'as onboarded', staged.length, '01-ultra-as-onboarded')
  await checkBoard(ctx, tag, dom, 'before', staged)

  await check(`${tag}: no dial yet for the tools whose pool has no size`, () => {
    for (const slug of allotmentDialSlugs()) {
      assert.equal(dom.gauges.find((g) => g.tool === PRESET_NAMES[slug]), undefined, PRESET_NAMES[slug])
    }
    return allotmentDialSlugs().map((s) => PRESET_NAMES[s]).join(', ')
  })

  const mistral = dom.rail.find((e) => e.tool === PRESET_NAMES.mistral)
  await known(`${tag}: Mistral's fresh reading prints a number on the rail`, KNOWN_DEFECTS['mistral::monthly usage'], () => {
    assert.ok(mistral, 'Mistral is not on the rail')
    assert.notEqual(mistral.balance, '—', 'the rail prints a dash for Mistral')
  })

  await known(`${tag}: a number typed a moment ago is not captioned stale`, KNOWN_DEFECTS['stale straight after a reading'], () => {
    const stale = dom.rail.filter((e) => /stale\s*·/i.test(e.caption || ''))
    assert.deepEqual(stale.map((e) => `${e.tool}${e.label ? ` ${e.label}` : ''}: "${e.caption}"`), [])
  })

  await known(`${tag}: no rail number prints over its caption`, KNOWN_DEFECTS['rail number runs into its caption'], () => {
    const over = dom.rail.filter((e) => e.balanceInk && e.captionInk
      && e.balanceInk.right > e.captionInk.left + 1
      && e.balanceInk.bottom > e.captionInk.top && e.balanceInk.top < e.captionInk.bottom)
    assert.deepEqual(over.map((e) => `${e.tool} ${e.balance} runs ${Math.round(e.balanceInk.right - e.captionInk.left)}px into "${e.caption}"`), [])
  })

  await known(`${tag}: in a 1920x1200 window everything Ultra drew is on screen or can be scrolled to`, KNOWN_DEFECTS['Ultra cuts off what does not fit'], () => {
    const lost = asSeen.canScroll ? [] : cutOff(asSeen)
    assert.deepEqual(lost, [], `${lost.length} of ${asSeen.gauges.length + asSeen.rail.length} things drawn are below the bottom edge, and the page does not scroll`)
  })

  await check(`${tag}: the page logged no error`, () => { assert.deepEqual(problems, []) })
}

async function typeTheSizes(ctx) {
  await check('a size and a reading typed into each dial-after-allotment pool', async () => {
    const targets = bucketRows().filter((r) => r.surface === 'dial-after-allotment')
    for (const row of targets) {
      const pool = ctx.pools.get(bucketKey(row))
      // What the Credits editor does: the size goes on the pool, then the
      // reading that follows carries a used amount and a percent.
      unwrap(await ctx.store.from('limit_buckets').update({ allotment: 300 }).eq('id', pool.bucket_id), `size for ${bucketKey(row)}`)
      unwrap(await ctx.store.from('readings').insert(
        settingsReading({ bucket_id: pool.bucket_id, tool: PRESET_NAMES[row.slug], label: row.label }, 120, 300)), `reading for ${bucketKey(row)}`)
    }
    const status = unwrap(await ctx.store.from('bucket_status').select('*'), 'bucket_status')
    for (const row of targets) {
      const s = status.find((x) => x.bucket_id === ctx.pools.get(bucketKey(row)).bucket_id)
      assert.equal(Number(s.used_percent), 60, bucketKey(row))
    }
    return `${targets.map(bucketKey).join(', ')}: 120 left of 300`
  })
}

async function ultraWithNineCapable(ctx) {
  const tag = 'Ultra, sizes typed, automatic layout'
  const capable = [...dialSlugs(), ...allotmentDialSlugs()].map((s) => PRESET_NAMES[s])
  // Which six of the nine the automatic layout keeps is the layout code's own
  // answer, asked of the same rows the page is given.
  const b = await board(ctx)
  const layout = ultraLayoutModel(b.rollups, { activeTools: b.activeTools, paidTools: b.paidTools })
  const staged = layout.gauges.map((g) => g.tool)
  const { dom, problems } = await loadUltra(ctx, 'sizes typed', staged.length, '02-ultra-sizes-typed-automatic')

  await check(`${tag}: nine tools can draw a dial and the stage holds six`, () => {
    assert.equal(capable.length, 9)
    assert.equal(layout.capacity, 6)
    assert.equal(staged.length, 6)
    assert.ok(staged.every((t) => capable.includes(t)))
    return `on the rail instead: ${capable.filter((t) => !staged.includes(t)).join(', ')}`
  })
  await checkBoard(ctx, tag, dom, 'after', staged)
  await check(`${tag}: the page logged no error`, () => { assert.deepEqual(problems, []) })
}

async function ultraWithEveryDialPlaced(ctx) {
  const tag = 'Ultra, all nine dials placed'
  const stageSlugs = [...dialSlugs(), ...allotmentDialSlugs()]
  const railSlugs = presetSlugs().filter((s) => !stageSlugs.includes(s) && bucketRows().some((r) => r.slug === s))
  const toolId = (slug) => ctx.pools.get(bucketKey(bucketRows().find((r) => r.slug === slug))).tool_id

  await check('a saved placement (set_ultra_placement) puts all nine on the stage', async () => {
    const entries = [
      ...stageSlugs.map((slug, position) => ({ tool_id: toolId(slug), surface: 'stage', position })),
      ...railSlugs.map((slug, position) => ({ tool_id: toolId(slug), surface: 'rail', position })),
    ]
    const saved = unwrap(await ctx.store.rpc('set_ultra_placement', { p_entries: entries }), 'set_ultra_placement')
    assert.equal(saved.length, entries.length)
    return `${stageSlugs.length} on the stage, ${railSlugs.length} on the rail`
  })

  const staged = stageSlugs.map((s) => PRESET_NAMES[s])
  const { dom, problems } = await loadUltra(ctx, 'all nine placed', staged.length, '03-ultra-all-nine-dials')
  await checkBoard(ctx, tag, dom, 'after', staged)
  await check(`${tag}: the dials stand in the saved order`, () => {
    assert.deepEqual(dom.gauges.map((g) => g.tool), staged)
  })
  await check(`${tag}: the page logged no error`, () => { assert.deepEqual(problems, []) })

  await check('clearing the placement returns Ultra to the automatic layout', async () => {
    unwrap(await ctx.store.rpc('set_ultra_placement', { p_entries: [] }), 'set_ultra_placement')
    assert.deepEqual(unwrap(await ctx.store.from('ultra_placement').select('tool_id,surface,position'), 'ultra_placement'), [])
  })
}

async function nothingLeftTheMachine(ctx) {
  await check('every request made by this script, the helper and the browser went to the scratch store', () => {
    const origin = (u) => { try { return new URL(u).origin } catch { return u } }
    const sent = ctx.requests.filter((r) => !r.answeredLocally)
    const elsewhere = sent.filter((r) => origin(r.url) !== ctx.url)
    assert.deepEqual(elsewhere, [], 'requests to an address that is not the scratch store')
    assert.ok(sent.every((r) => isLoopbackHost(new URL(r.url).hostname)))
    const count = (prefix) => sent.filter((r) => r.from.startsWith(prefix)).length
    const stubbed = ctx.requests.length - sent.length
    return `${sent.length} requests, all to ${ctx.url} (this script ${count('this script')}, the helper ${count('the helper')}, the browser ${count('browser')}); `
      + `${stubbed} provider calls were answered from samples and never sent`
  })
}

// The run, in order. Append a phase here to add checks.
const PHASES = [
  startStore,
  onboardEveryPreset,
  runTheHelper,
  runTheExtension,
  typeTheManualPools,
  readBackFromTheStore,
  ultraAsOnboarded,
  typeTheSizes,
  ultraWithNineCapable,
  ultraWithEveryDialPlaced,
  nothingLeftTheMachine,
]

// ---- main ------------------------------------------------------------------------

function parseArgs(argv) {
  const args = { out: null, strict: false }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') args.out = argv[++i]
    else if (argv[i].startsWith('--out=')) args.out = argv[i].slice(6)
    else if (argv[i] === '--strict') args.strict = true
    else if (argv[i] === '--help' || argv[i] === '-h') args.help = true
    else throw new Error(`unknown argument ${argv[i]}`)
  }
  if (args.out === undefined) throw new Error('--out needs a directory')
  return args
}

// The context every phase is given:
//
//   root, home, tmp   the temp directory, and the HOME and TMPDIR children get
//   out               where screenshots go
//   url, port         the scratch store
//   store             the dashboard's store client, pointed at it
//   fetch             a fetch that writes each address down first
//   pools             "<slug>::<label>" -> the bucket_slugs row
//   browser           Chromium; newContext(ctx, name) opens a guarded context
//   requests          every request made so far, by whom
//   screenshots       paths written so far
async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log('node release/verify/capture-e2e.mjs [--out DIR] [--strict]')
    return 0
  }
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'tokenburn-capture-e2e-')))
  const out = args.out ? resolve(args.out) : realpathSync(mkdtempSync(join(tmpdir(), 'tokenburn-capture-shots-')))
  mkdirSync(out, { recursive: true })
  const ctx = {
    root, out, home: join(root, 'home'), tmp: join(root, 'tmp'),
    requests: [], screenshots: [], contexts: [], pools: new Map(),
    storeChild: null, browser: null,
  }
  mkdirSync(ctx.home); mkdirSync(ctx.tmp)

  // The store child goes down whatever happens: at the end, on a failure, and
  // when this script is interrupted.
  const killNow = () => { try { ctx.storeChild?.kill('SIGKILL') } catch {} }
  process.once('exit', killNow)
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => { killNow(); process.exit(1) })

  let crashed = null
  try {
    await step('a browser is available', async () => {
      ctx.browser = await loadPlaywright().chromium.launch()
      return `Chromium ${ctx.browser.version()}`
    })
    for (const phase of PHASES) await phase(ctx)
  } catch (e) {
    if (!(e instanceof Stop)) {
      crashed = e
      results.push({ name: 'the run', outcome: 'fail' })
      report('FAIL', 'the run stopped on an error no check caught', e?.stack || String(e))
    }
    if (ctx.storeLog) console.log(`\nstore log:\n${indent(ctx.storeLog.trim().split('\n').slice(-12).join('\n'))}`)
    if (ctx.helper?.firstRun) console.log(`\nhelper log:\n${indent(helperLog(ctx.helper.firstRun).slice(-12).join('\n'))}`)
  } finally {
    for (const c of ctx.contexts) await c.close().catch(() => {})
    await ctx.browser?.close().catch(() => {})
    await stopChild(ctx.storeChild)
    rmSync(root, { recursive: true, force: true })
  }

  const count = (outcome) => results.filter((r) => r.outcome === outcome).length
  const failed = count('fail') + (args.strict ? count('known') : 0)
  console.log('')
  if (ctx.screenshots.length) {
    console.log('screenshots:')
    for (const p of ctx.screenshots) console.log(`  ${p}`)
  }
  console.log(`${count('pass')} passed, ${count('fail')} failed, ${count('known')} known product defect(s)${args.strict ? ' (counted as failures: --strict)' : ''}`)
  console.log(failed || crashed ? 'RESULT: FAIL' : 'RESULT: PASS')
  return failed || crashed ? 1 : 0
}

main().then((code) => process.exit(code), (e) => { console.error(e); process.exit(1) })
