// The two evidence scripts run whole, the way mac-evidence.sh runs them, with
// nothing on this machine read: HOME is an empty folder and the claude, codex
// and agy commands are the stand-ins that replay the committed fixtures
// (helper/test/stand-ins/). What this pins: each script reports which sources
// answered and which buckets lit, the report carries no value a reply held,
// and real-run.mjs leaves no store folder behind.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const REPO = resolve('.')
const STANDINS = join(REPO, 'helper', 'test', 'stand-ins')

function run(script, { tmp }) {
  const home = join(tmp, 'home')
  mkdirSync(home, { recursive: true })
  const cfg = join(tmp, 'local-config.json')
  writeFileSync(cfg, '{}')
  return new Promise((done) => {
    const c = spawn(process.execPath, [join(REPO, 'release', 'verify', script)], {
      env: {
        PATH: process.env.PATH,
        HOME: home,
        TMPDIR: tmp,
        USER: 'evidence-tester',
        TOKENBURN_HELPER_CONFIG: cfg,
        TOKENTOOL_CLAUDE_BIN: join(STANDINS, 'claude'),
        TOKENTOOL_CODEX_BIN: join(STANDINS, 'codex'),
        TOKENTOOL_ANTIGRAVITY_BIN: join(STANDINS, 'agy'),
        TOKENBURN_STANDIN_CLAUDE_SHIFT: '1',
        TOKENBURN_STANDIN_CODEX_SHIFT: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    c.stdout.on('data', (d) => { out += d })
    c.stderr.on('data', (d) => { out += d })
    const timer = setTimeout(() => c.kill('SIGKILL'), 280000)
    c.on('close', (code) => { clearTimeout(timer); done({ code, out }) })
  })
}

// What a value looks like in a report: a percent, a date or time, an address,
// a decimal, or a whole number of three digits or more that is not a count the
// report itself states ("17 field(s)", "28 of 28", "65 migrations").
function leaks(out) {
  const found = []
  for (const line of out.split('\n')) {
    if (/%/.test(line)) found.push(line)
    if (/\b\d{4}-\d\d-\d\d|\b\d{1,2}:\d\d\b/.test(line)) found.push(line)
    if (/@[A-Za-z0-9-]+\./.test(line)) found.push(line)
    if (/\b\d+\.\d+\b/.test(line)) found.push(line)
    const stripped = line
      .replace(/\b\d+ (?:field|bucket|reading|migration)s?(?:\(s\))?/g, '')
      .replace(/\b\d+ of \d+\b/g, '')
      .replace(/\bexit \d+\b/g, '')
    if (/\b\d{3,}\b/.test(stripped)) found.push(line)
  }
  return found
}

test('payload-keys lists each reply by field name and type, never a value', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'tb-evidence-keys-'))
  try {
    const { code, out } = await run('payload-keys.mjs', { tmp })
    assert.equal(code, 0, out)
    assert.match(out, /helper config: TOKENBURN_HELPER_CONFIG/)
    assert.match(out, /reply from claude get_usage for claude-code: \d+ field\(s\)/)
    assert.match(out, /^ {4}five_hour\.utilization: number$/m)
    assert.match(out, /reply from codex account\/rateLimits\/read for chatgpt/)
    assert.match(out, /^ {4}rateLimits\.planType: string$/m)
    assert.match(out, /reply from agy usage --json for antigravity/)
    assert.match(out, /claude \(second login\)\n {2}not run: no second login folder/)
    assert.match(out, /^ {2}deepseek: not saved$/m)
    // Every line under a reply is a field path and a JSON type, nothing more.
    const fieldLines = out.split('\n').filter((l) => /^ {4}\S/.test(l) && !l.includes('::'))
    assert.ok(fieldLines.length > 30)
    for (const l of fieldLines) assert.match(l, /^ {4}[\w.[\]]+: (number|string|boolean|null|object|array)$/, l)
    assert.deepEqual(leaks(out), [])
    assert.ok(!out.includes(tmp), 'no path of this machine')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('real-run lights buckets in a scratch store, reports no value, and removes the store', { timeout: 300000 }, async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'tb-evidence-run-'))
  try {
    const { code, out } = await run('real-run.mjs', { tmp })
    assert.equal(code, 0, out)
    assert.match(out, /scratch store: started from this checkout, \d+ migrations applied/)
    assert.match(out, /presets added: (\d+) of \1\b/)
    assert.match(out, /helper run: exit 0/)
    assert.match(out, /^ {2}wrote \d+ reading/m)
    const lit = out.split('\n').filter((l) => l.startsWith('  lit'))
    for (const want of [/Claude Code · 5-hour window/, /ChatGPT|Codex/, /Antigravity/]) {
      assert.ok(lit.some((l) => want.test(l)), `${want} lit:\n${lit.join('\n')}`)
    }
    assert.match(out, /buckets after one real run: \d+ lit, \d+ dark/)
    assert.match(out, /also reported \(fields kept beyond the mapped dials, counts only\):\n {2}\S/)
    assert.deepEqual(leaks(out), [])
    assert.ok(!out.includes(tmp), 'no path of this machine')
    const left = readdirSync(tmp).filter((n) => n.startsWith('tokenburn-evidence-'))
    assert.deepEqual(left, [], 'the scratch store and helper state are deleted')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})
