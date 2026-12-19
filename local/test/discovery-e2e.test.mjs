// Discovery, end to end, with nothing mocked but the three command-line tools:
// the real store, the real helper, and stand-in `claude`, `codex` and `agy`
// binaries that replay the committed fixtures over each tool's own protocol
// (helper/test/stand-ins/).
//
// What it proves: a field no reader maps shows up in the store after one helper
// run; pressing Track (the RPC the dashboard calls) creates a bucket; the next
// helper run writes that field as an ordinary reading, with no code change.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createStore } from '../../dashboard/src/store-client.mjs'
import { scratchPort, waitForOwnStore } from './scratch-store.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..', '..')
const SERVER = join(REPO, 'local', 'src', 'server.mjs')
const HELPER = join(REPO, 'helper', 'src', 'index.mjs')
const STANDINS = join(REPO, 'helper', 'test', 'stand-ins')

let child, dir, store, url, helperDir

// One real helper run. HOME is a bare directory, so nothing on this machine's
// own ~/.claude or ~/.codex is read: every number comes from a stand-in.
function runHelper(extraEnv = {}) {
  return new Promise((resolveRun, reject) => {
    const p = spawn(process.execPath, [HELPER], {
      env: {
        PATH: process.env.PATH,
        HOME: join(helperDir, 'home'),
        TOKENBURN_HELPER_CONFIG: join(helperDir, 'local-config.json'),
        TOKENBURN_HELPER_STATE: join(helperDir, 'state'),
        TOKENTOOL_CLAUDE_BIN: join(STANDINS, 'claude'),
        TOKENTOOL_CODEX_BIN: join(STANDINS, 'codex'),
        TOKENTOOL_ANTIGRAVITY_BIN: join(STANDINS, 'agy'),
        TOKENBURN_STANDIN_CLAUDE_SHIFT: '1',
        TOKENBURN_STANDIN_CODEX_SHIFT: '1',
        ...extraEnv,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    p.stdout.on('data', (c) => { out += c })
    p.stderr.on('data', (c) => { out += c })
    p.on('error', reject)
    p.on('close', (code) => resolveRun({ code, out }))
  })
}

const observations = async (slug) => (await store.from('source_observations').select('*').eq('tool_slug', slug)).data

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tokenburn-discovery-'))
  helperDir = mkdtempSync(join(tmpdir(), 'tokenburn-discovery-helper-'))
  const port = scratchPort()
  url = `http://127.0.0.1:${port}`
  writeFileSync(join(helperDir, 'local-config.json'), JSON.stringify({ url, activity: { enabled: false, gemini: false }, codexTokens: { enabled: false } }))
  child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, TOKENBURN_PORT: String(port), TOKENBURN_DATA_DIR: dir, TOKENBURN_SUPPORT_DIR: dir },
    stdio: 'ignore',
  })
  await waitForOwnStore(url, dir)
  store = createStore(url)
  for (const [slug, plan] of [['claude-code', 'Max'], ['chatgpt', 'Pro'], ['antigravity', null]]) {
    const r = await store.rpc('instantiate_tool', { p_slug: slug, p_plan: plan })
    assert.equal(r.error, null, `${slug}: ${r.error?.message}`)
  }
})

after(() => {
  child?.kill('SIGKILL')
  for (const d of [dir, helperDir]) if (d) rmSync(d, { recursive: true, force: true })
})

test('one helper run writes the mapped dials and keeps everything else the sources sent', async () => {
  const { code, out } = await runHelper()
  assert.equal(code, 0, out)
  assert.match(out, /wrote \d+ reading\(s\)/, out)
  assert.match(out, /also reported: \d+ field\(s\) kept/, out)

  const status = (await store.from('bucket_status').select('*')).data
  const fed = (label) => status.find((b) => b.label === label && b.used_percent != null)
  for (const label of ['5-hour window', 'weekly cap', 'weekly cap · Fable', 'Gemini · 5-hour', 'Gemini · weekly', 'Partner models']) {
    assert.ok(fed(label), `${label} has a reading`)
  }

  const claude = await observations('claude-code')
  assert.deepEqual(claude.map((o) => o.path).sort(), [
    'extra_usage.disabled_reason', 'extra_usage.is_enabled', 'extra_usage.used_credits',
    'extra_usage.utilization', 'nimbus_quill', 'seven_day_opus', 'seven_day_sonnet',
  ])
  assert.ok(claude.every((o) => o.status === 'found' && o.source === 'claude get_usage'))

  // The Codex stand-in is filed under ChatGPT, the tool it feeds.
  const chatgpt = await observations('chatgpt')
  const plan = chatgpt.find((o) => o.kind === 'plan')
  assert.equal(plan.value.text, 'pro')
  assert.ok(chatgpt.some((o) => /spendControlReached$/.test(o.path) && o.kind === 'flag'))
  assert.equal((await observations('codex')).length, 0)

  const agy = await observations('antigravity')
  const partner5h = agy.find((o) => o.kind === 'window')
  assert.match(partner5h.path, /buckets\[3p-5h\]$/)
  assert.equal(Number(partner5h.value.percent), 10)
})

test('Track, then the next run writes the field as a reading, with no code change', async () => {
  const pool = (await observations('claude-code')).find((o) => o.path === 'nimbus_quill')
  const tracked = await store.rpc('track_observation', { p_id: pool.id, p_label: 'Second pool' })
  assert.equal(tracked.error, null, tracked.error?.message)

  const partner = (await observations('antigravity')).find((o) => o.kind === 'window')
  assert.equal((await store.rpc('track_observation', { p_id: partner.id, p_label: 'Partner · 5-hour' })).error, null)

  const { code, out } = await runHelper()
  assert.equal(code, 0, out)
  assert.match(out, /2 tracked reading\(s\) written/, out)

  const status = (await store.from('bucket_status').select('*')).data
  const second = status.find((b) => b.label === 'Second pool')
  assert.ok(second, 'the tracked pool is a bucket Ultra can read')
  assert.equal(Number(second.used_percent), 0)
  assert.equal(second.unit, 'percent')
  const p5 = status.find((b) => b.label === 'Partner · 5-hour')
  assert.equal(Number(p5.used_percent), 10)

  // Tracked fields are still in the list, marked tracked; they are not re-offered.
  const after = await observations('claude-code')
  assert.equal(after.find((o) => o.path === 'nimbus_quill').status, 'tracked')
  assert.equal(after.filter((o) => o.status === 'found').length, 6)
})

test('a field the source starts sending later is picked up on its own', async () => {
  const fixture = join(helperDir, 'claude-new-field.json')
  writeFileSync(fixture, JSON.stringify({
    five_hour: { utilization: 5, resets_at: null },
    resets_available: 3,
    model_scoped: [{ display_name: 'Opus', utilization: 71, resets_at: null }],
  }))
  const { code, out } = await runHelper({ TOKENBURN_STANDIN_CLAUDE_FIXTURE: fixture, TOKENBURN_STANDIN_CLAUDE_SHIFT: '' })
  assert.equal(code, 0, out)
  const found = (await observations('claude-code')).filter((o) => o.status === 'found')
  assert.deepEqual(found.map((o) => [o.path, o.kind]).sort(), [
    ['model_scoped[Opus]', 'window'],
    ['resets_available', 'count'],
  ])
  // The tracked pool was not in this reply. It stays tracked and keeps its bucket.
  const second = (await observations('claude-code')).find((o) => o.path === 'nimbus_quill')
  assert.equal(second.status, 'tracked')
})

test('a dry run prints what it would keep and writes nothing', async () => {
  const before = (await store.from('source_observations').select('id,last_seen_at')).data
  const p = await new Promise((resolveRun) => {
    const c = spawn(process.execPath, [HELPER, '--dry-run'], {
      env: {
        PATH: process.env.PATH, HOME: join(helperDir, 'home'),
        TOKENBURN_HELPER_CONFIG: join(helperDir, 'local-config.json'),
        TOKENBURN_HELPER_STATE: join(helperDir, 'state'),
        TOKENTOOL_CLAUDE_BIN: join(STANDINS, 'claude'), TOKENTOOL_CODEX_BIN: join(STANDINS, 'codex'),
        TOKENTOOL_ANTIGRAVITY_BIN: join(STANDINS, 'agy'),
        TOKENBURN_STANDIN_CLAUDE_SHIFT: '1', TOKENBURN_STANDIN_CODEX_SHIFT: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    c.stdout.on('data', (d) => { out += d })
    c.on('close', (code) => resolveRun({ code, out }))
  })
  assert.equal(p.code, 0, p.out)
  assert.match(p.out, /also reported · claude-code · seven day opus: nothing reported \(empty, claude get_usage\)/)
  assert.match(p.out, /also reported · chatgpt · .*plan type: pro \(plan, codex account\/rateLimits\/read\)/)
  const afterRows = (await store.from('source_observations').select('id,last_seen_at')).data
  assert.deepEqual(afterRows, before)
})
