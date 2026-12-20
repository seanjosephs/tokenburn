// POST /helper/discover and POST /helper/run: the store runs the helper for the
// dashboard, with a fixed command line and nothing from the caller in it.
//
// Three layers. The runner on its own, with a stand-in child process, for the
// rules that are about timing. A real scratch store running the real helper
// against the stand-in claude, codex and agy (helper/test/stand-ins/), with HOME
// an empty directory so nothing of this machine's own logins is read. And a
// second scratch store whose helper is local/test/stand-ins/helper-entry.mjs,
// which prints the command line it was given.
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createStore } from '../../dashboard/src/store-client.mjs'
import { scratchPort, waitForOwnStore } from './scratch-store.mjs'
import { createHelperRunner, HELPER_TIMEOUT_MS } from '../src/helper-run.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..', '..')
const SERVER = join(REPO, 'local', 'src', 'server.mjs')
const STANDINS = join(REPO, 'helper', 'test', 'stand-ins')
const ENTRY_STANDIN = join(HERE, 'stand-ins', 'helper-entry.mjs')
const ISO_LINE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z /

// ---- the runner, with a child process that does what the test says ---------
function fakeChild() {
  const child = new EventEmitter()
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.killed = null
  child.kill = (sig) => { child.killed = sig; setImmediate(() => child.emit('close', null, sig)); return true }
  child.finish = (code, out = '', err = '') => {
    if (out) child.stdout.emit('data', Buffer.from(out))
    if (err) child.stderr.emit('data', Buffer.from(err))
    child.emit('close', code, null)
  }
  return child
}
function fakeRunner(opts = {}) {
  const calls = []
  const runner = createHelperRunner({
    entry: '/app/helper/src/index.mjs', storeUrl: 'http://127.0.0.1:6555', node: '/app/node',
    env: { PATH: '/bin', KEEP: 'me', TOKENBURN_STORE_URL: 'http://127.0.0.1:1' },
    exists: () => true,
    spawn: (cmd, args, options) => { const child = fakeChild(); calls.push({ cmd, args, options, child }); return child },
    ...opts,
  })
  return { runner, calls }
}
const tick = () => new Promise((r) => setImmediate(r))

describe('the helper runner', () => {
  test('discover runs exactly node <entry> --discover --json, pointed at this store', async () => {
    const { runner, calls } = fakeRunner()
    const p = runner.discover()
    await tick()
    assert.equal(calls.length, 1)
    assert.equal(calls[0].cmd, '/app/node')
    assert.deepEqual(calls[0].args, ['/app/helper/src/index.mjs', '--discover', '--json'])
    assert.equal(calls[0].options.env.TOKENBURN_STORE_URL, 'http://127.0.0.1:6555')
    assert.equal(calls[0].options.env.KEEP, 'me', 'the rest of the environment is passed on')
    assert.equal(calls[0].options.stdio[0], 'ignore', 'the child has no stdin to be fed through')
    assert.notEqual(calls[0].options.shell, true)
    calls[0].child.finish(0, '{"found":[],"notOnBoard":[]}\n')
    assert.deepEqual(await p, { status: 200, body: { found: [], notOnBoard: [] } })
  })

  test('run runs exactly node <entry> and reports ok, code, wrote and the log', async () => {
    const { runner, calls } = fakeRunner()
    const p = runner.run()
    await tick()
    assert.deepEqual(calls[0].args, ['/app/helper/src/index.mjs'])
    calls[0].child.finish(0, [
      '2026-12-18T10:00:00.000Z also reported: 9 field(s) kept, 2 tracked reading(s) written',
      '2026-12-18T10:00:01.000Z wrote 6 reading(s), skipped 1 unchanged',
      '',
    ].join('\n'))
    const r = await p
    assert.equal(r.status, 200)
    assert.equal(r.body.ok, true)
    assert.equal(r.body.code, 0)
    assert.equal(r.body.wrote, 8, 'mapped readings plus tracked ones')
    assert.equal(r.body.log.split('\n').length, 2)
    assert.match(r.body.log.split('\n')[1], /^2026-12-18T10:00:01\.000Z wrote 6 reading\(s\)/)
  })

  test('the log is the last 40 lines, stdout and stderr together', async () => {
    const { runner, calls } = fakeRunner()
    const p = runner.run()
    await tick()
    const lines = Array.from({ length: 100 }, (_, i) => `2026-12-18T10:00:00.000Z line ${i + 1}`)
    calls[0].child.finish(1, lines.join('\n') + '\n', 'the last word\n')
    const r = await p
    assert.equal(r.status, 200)
    assert.equal(r.body.ok, false)
    assert.equal(r.body.code, 1)
    assert.equal(r.body.wrote, 0)
    const log = r.body.log.split('\n')
    assert.equal(log.length, 40)
    assert.equal(log[0], '2026-12-18T10:00:00.000Z line 62')
    assert.equal(log[39], 'the last word')
  })

  test('a character split across two chunks of output arrives whole', async () => {
    const { runner, calls } = fakeRunner()
    const p = runner.run()
    await tick()
    const bytes = Buffer.from('2026-12-18T10:00:00.000Z skip claude-code::weekly cap · Fable\n')
    const cut = bytes.indexOf(0xc2) + 1 // inside the two-byte middle dot
    calls[0].child.stdout.emit('data', bytes.subarray(0, cut))
    calls[0].child.stdout.emit('data', bytes.subarray(cut))
    calls[0].child.finish(0)
    assert.equal((await p).body.log, '2026-12-18T10:00:00.000Z skip claude-code::weekly cap · Fable')
  })

  test('a second request while one is running is turned away, and the next one after it runs', async () => {
    const { runner, calls } = fakeRunner()
    const first = runner.run()
    await tick()
    const second = await runner.discover()
    assert.equal(second.status, 409)
    assert.match(second.body.message, /already running/)
    assert.equal((await runner.run()).status, 409)
    assert.equal(calls.length, 1, 'nothing else was started')
    calls[0].child.finish(0, '2026-12-18T10:00:00.000Z nothing to write\n')
    assert.equal((await first).status, 200)
    const third = runner.discover()
    await tick()
    assert.equal(calls.length, 2)
    calls[1].child.finish(0, '{}')
    assert.equal((await third).status, 200)
  })

  test('a child that outlives the time limit is killed and reported as 504', async () => {
    const { runner, calls } = fakeRunner({ timeoutMs: 30 })
    const r = await runner.run()
    assert.equal(calls[0].child.killed, 'SIGKILL')
    assert.equal(r.status, 504)
    assert.match(r.body.message, /stopped/)
    const again = runner.run()
    await tick()
    assert.equal(calls.length, 2, 'the runner is free again')
    calls[1].child.finish(0)
    await again
  })

  test('the time limit is 60 seconds unless a test says otherwise', () => {
    assert.equal(HELPER_TIMEOUT_MS, 60_000)
  })

  test('discover output that is not JSON, or a failed run, is a 502 with the log', async () => {
    const { runner, calls } = fakeRunner()
    const p = runner.discover()
    await tick()
    calls[0].child.finish(1, '', '2026-12-18T10:00:00.000Z error: something\n')
    const r = await p
    assert.equal(r.status, 502)
    assert.match(r.body.message, /could not/)
    assert.match(r.body.log, /error: something/)
  })

  test('a child that cannot start is a 500, and the runner is free again', async () => {
    const { runner, calls } = fakeRunner()
    const p = runner.run()
    await tick()
    calls[0].child.emit('error', Object.assign(new Error('spawn /app/node ENOENT'), { code: 'ENOENT' }))
    const r = await p
    assert.equal(r.status, 500)
    assert.ok(!JSON.stringify(r.body).includes('/app/node'))
    const again = runner.run()
    await tick()
    assert.equal(calls.length, 2)
    calls[1].child.finish(0)
    await again
  })

  test('with no helper beside the store nothing is started', async () => {
    const { runner, calls } = fakeRunner({ exists: () => false })
    const r = await runner.discover()
    assert.equal(r.status, 500)
    assert.equal(calls.length, 0)
  })
})

// ---- two real scratch stores ------------------------------------------------
const servers = []
function startStore(extraEnv) {
  const dir = mkdtempSync(join(tmpdir(), 'tokenburn-helper-endpoints-'))
  const port = scratchPort()
  const url = `http://127.0.0.1:${port}`
  const child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, TOKENBURN_PORT: String(port), TOKENBURN_DATA_DIR: dir, TOKENBURN_SUPPORT_DIR: dir, ...extraEnv },
    stdio: 'ignore',
  })
  const s = { dir, port, url, child }
  servers.push(s)
  return s
}
const post = (url, init = {}) => fetch(url, { method: 'POST', ...init })

let real, echo, helperDir, controlFile, pidFile

before(async () => {
  helperDir = mkdtempSync(join(tmpdir(), 'tokenburn-helper-endpoints-helper-'))
  mkdirSync(join(helperDir, 'home'))
  // The config names a port nothing listens on. The helper reaches the scratch
  // store only because the store hands it TOKENBURN_STORE_URL; were that lost,
  // the run would fail here and write to no store at all.
  writeFileSync(join(helperDir, 'local-config.json'),
    JSON.stringify({ url: 'http://127.0.0.1:9', activity: { enabled: false, gemini: false }, codexTokens: { enabled: false } }))
  real = startStore({
    HOME: join(helperDir, 'home'),
    TOKENBURN_HELPER_CONFIG: join(helperDir, 'local-config.json'),
    TOKENBURN_HELPER_STATE: join(helperDir, 'state'),
    TOKENTOOL_CLAUDE_BIN: join(STANDINS, 'claude'),
    TOKENTOOL_CODEX_BIN: join(STANDINS, 'codex'),
    TOKENTOOL_ANTIGRAVITY_BIN: join(STANDINS, 'agy'),
    TOKENBURN_STANDIN_CLAUDE_SHIFT: '1',
    TOKENBURN_STANDIN_CODEX_SHIFT: '1',
  })
  controlFile = join(helperDir, 'control.json')
  pidFile = join(helperDir, 'stand-in.pid')
  writeFileSync(controlFile, '{}')
  echo = startStore({
    TOKENBURN_HELPER_ENTRY: ENTRY_STANDIN,
    TOKENBURN_HELPER_TIMEOUT_MS: '2000',
    TOKENBURN_STANDIN_HELPER_CONTROL: controlFile,
  })
  await Promise.all([waitForOwnStore(real.url, real.dir), waitForOwnStore(echo.url, echo.dir)])
  const store = createStore(real.url)
  // Antigravity is left off the board on purpose.
  for (const [slug, plan] of [['claude-code', 'Max'], ['chatgpt', 'Pro']]) {
    const r = await store.rpc('instantiate_tool', { p_slug: slug, p_plan: plan })
    assert.equal(r.error, null, `${slug}: ${r.error?.message}`)
  }
})

after(() => {
  for (const s of servers) { s.child.kill('SIGKILL'); rmSync(s.dir, { recursive: true, force: true }) }
  if (helperDir) rmSync(helperDir, { recursive: true, force: true })
})

describe('the endpoints, against the real helper', () => {
  test('GET is refused on both: these run a program, so only POST', async () => {
    for (const path of ['/helper/discover', '/helper/run']) {
      const r = await fetch(real.url + path)
      assert.equal(r.status, 405, path)
      assert.equal(r.headers.get('allow'), 'POST')
    }
  })

  test('a page from anywhere else is refused on both', async () => {
    for (const path of ['/helper/discover', '/helper/run']) {
      const r = await post(real.url + path, { headers: { Origin: 'https://evil.example' } })
      assert.equal(r.status, 403, path)
    }
    // The dashboard's own origin is let through.
    const own = await post(real.url + '/helper/discover', { headers: { Origin: real.url } })
    assert.equal(own.status, 200)
    assert.equal(own.headers.get('access-control-allow-origin'), real.url)
  })

  test('POST /helper/run runs the helper once and its readings land in this store', async () => {
    const r = await post(real.url + '/helper/run')
    assert.equal(r.status, 200)
    const body = await r.json()
    assert.equal(body.ok, true, body.log)
    assert.equal(body.code, 0)
    assert.ok(body.wrote > 0, body.log)
    assert.match(body.log, /wrote \d+ reading\(s\)/)
    assert.ok(body.log.split('\n').every((l) => ISO_LINE.test(l)), `every line keeps its timestamp:\n${body.log}`)
    assert.deepEqual(Object.keys(body).sort(), ['code', 'log', 'ok', 'wrote'])

    const status = (await createStore(real.url).from('bucket_status').select('*')).data
    const fed = (label) => status.find((b) => b.label === label && b.used_percent != null)
    for (const label of ['5-hour window', 'weekly cap', 'weekly cap · Fable']) assert.ok(fed(label), `${label} has a reading`)
    const readings = (await createStore(real.url).from('readings').select('id')).data
    assert.equal(readings.length, body.wrote, 'wrote counts the readings in the store')
  })

  test('POST /helper/discover lists the three tools by their command-line tool, with the right board flags', async () => {
    const r = await post(real.url + '/helper/discover')
    assert.equal(r.status, 200)
    const body = await r.json()
    assert.equal(body.boardKnown, true)
    const expected = { 'claude-code': true, chatgpt: true, antigravity: false }
    for (const [slug, onBoard] of Object.entries(expected)) {
      const f = body.found.find((x) => x.slug === slug)
      assert.ok(f, `${slug} is found`)
      assert.ok(f.evidence.some((e) => e.kind === 'cli'), `${slug} is found by its command-line tool`)
      assert.equal(f.onBoard, onBoard, slug)
      assert.equal(f.feed, 'automatic')
    }
    assert.ok(body.notOnBoard.includes('antigravity'))
    assert.ok(!body.notOnBoard.includes('claude-code') && !body.notOnBoard.includes('chatgpt'))
    const text = JSON.stringify(body)
    assert.ok(!text.includes(STANDINS) && !text.includes(helperDir), 'no path in what the dashboard is given')
  })
})

describe('the endpoints, against a helper that prints what it was started with', () => {
  const control = (c) => writeFileSync(controlFile, JSON.stringify(c))

  test('nothing in the request reaches the helper: the command line is the fixed one', async () => {
    control({})
    const hostile = {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ args: ['--dry-run', '--instantiate', 'x'], argv: ['--watch'], flags: '--import-token-usage /etc/passwd', entry: '/bin/sh', env: { TOKENBURN_STORE_URL: 'http://127.0.0.1:1' } }),
    }
    const d = await post(echo.url + '/helper/discover?args=--dry-run&--watch', hostile)
    assert.equal(d.status, 200)
    assert.deepEqual(await d.json(), { argv: ['--discover', '--json'], storeUrl: echo.url })

    const run = await post(echo.url + '/helper/run?--dry-run', hostile)
    assert.equal(run.status, 200)
    const body = await run.json()
    assert.deepEqual(JSON.parse(body.log), { argv: [], storeUrl: echo.url })

    const text = await post(echo.url + '/helper/run', { headers: { 'Content-Type': 'text/plain' }, body: '--dry-run' })
    assert.deepEqual(JSON.parse((await text.json()).log), { argv: [], storeUrl: echo.url })
  })

  test('a second POST while the helper is running gets 409 and a plain message', async () => {
    control({ sleepMs: 900 })
    const first = post(echo.url + '/helper/run')
    await new Promise((r) => setTimeout(r, 300))
    for (const path of ['/helper/discover', '/helper/run']) {
      const second = await post(echo.url + path)
      assert.equal(second.status, 409, path)
      assert.match((await second.json()).message, /already running/)
    }
    const r = await first
    assert.equal(r.status, 200)
    assert.equal((await r.json()).ok, true)
  })

  test('a helper that does not finish in time is stopped, and the answer is 504', async () => {
    control({ sleepMs: 30000, pidFile })
    const started = Date.now()
    const r = await post(echo.url + '/helper/run')
    assert.equal(r.status, 504)
    assert.match((await r.json()).message, /stopped/)
    assert.ok(Date.now() - started < 10000, 'the answer comes at the time limit, not when the helper would have finished')
    const pid = Number(readFileSync(pidFile, 'utf8'))
    await new Promise((res) => setTimeout(res, 200))
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, 'the helper process is gone')

    control({})
    const next = await post(echo.url + '/helper/discover')
    assert.equal(next.status, 200, 'the next request is served')
  })

  test('static dashboard files send Cache-Control: no-store so WKWebView never serves stale UI', async () => {
    const r = await fetch(echo.url + '/compact.html')
    assert.equal(r.status, 200)
    assert.equal(r.headers.get('cache-control'), 'no-store')
  })
})
