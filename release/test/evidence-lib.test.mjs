// release/verify/lib.mjs and real-run.mjs's log filter: the parts of the
// evidence scripts that decide what a report may say. The rule they hold: a
// report states facts (present, absent, how old, which source) and never a
// balance, a percentage, a reset time, an account name, a key or a home path.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { scrub, findHelperConfig, storeFactLines, observationLines, fetchStoreFacts, isMain } from '../verify/lib.mjs'
import { helperFacts } from '../verify/real-run.mjs'

test('scrub takes out the home folder, the login name, addresses, ids and keys', () => {
  const s = scrub(
    'read /Users/jroe/.claude as jroe <jane.roe@example.com> acct 3f2b8c1e-5d4a-4b7e-9c1d-2a6f8e0b7c55 key sk-ant-abcdefghijklmnop and ghp_ABCDEFGHIJKLMNOPQR',
    { homeDir: '/Users/jroe', user: 'jroe' },
  )
  assert.equal(s, 'read ~/.claude as <user> <<email>> acct <id> key <key> and <key>')
})

test('scrub leaves ordinary words, short names and plain numbers alone', () => {
  assert.equal(scrub('5-hour window, 3 buckets, user ok', { homeDir: '/', user: 'ab' }), '5-hour window, 3 buckets, user ok')
})

test('the helper config is found in a fixed order and described without its path', () => {
  const have = new Set(['/repo/helper/local-config.json', '/h/Library/Application Support/Tokenburn/local-config.json'])
  const exists = (p) => have.has(p)
  assert.deepEqual(findHelperConfig({ env: {}, home: '/h', repoRoot: '/repo', exists }),
    { where: 'this checkout (helper/local-config.json)', path: '/repo/helper/local-config.json' })
  assert.equal(findHelperConfig({ env: { TOKENBURN_HELPER_CONFIG: '/x.json' }, home: '/h', repoRoot: '/repo', exists: (p) => p === '/x.json' }).where,
    'TOKENBURN_HELPER_CONFIG')
  assert.equal(findHelperConfig({ env: { TOKENBURN_EVIDENCE_CHECKOUT: '/mine' }, home: '/h', repoRoot: '/wt', exists: (p) => p === '/mine/helper/local-config.json' }).where,
    'your checkout (helper/local-config.json)', 'a detached worktree still finds the config of the checkout it came from')
  assert.equal(findHelperConfig({ env: {}, home: '/h', repoRoot: '/none', exists: (p) => p.startsWith('/h/') }).where,
    'the installed app (Application Support)')
  assert.deepEqual(findHelperConfig({ env: {}, home: '/h', repoRoot: '/r', exists: () => false }), { where: 'none found, defaults used', path: null })
})

const NOW = Date.parse('2026-12-19T12:00:00Z')
const BUCKETS = [
  { bucket_id: 'a', tool_name: 'Claude Code', label: '5-hour window', is_active: true, measured_at: '2026-12-19T11:48:00Z', via: 'local_file', confidence: 'measured', is_stale: false, used_percent: 37.5, remaining_amount: 4210 },
  { bucket_id: 'b', tool_name: 'Claude Code', label: 'Weekly', is_active: true, measured_at: '2026-12-16T12:00:00Z', via: 'local_file', confidence: 'measured', is_stale: true },
  { bucket_id: 'c', tool_name: 'DeepSeek', label: 'Balance', is_active: true, measured_at: null },
  { bucket_id: 'd', tool_name: 'Gemini', label: 'Daily prompts', is_active: true, measured_at: null },
  { bucket_id: 'e', tool_name: 'Midjourney', label: 'Fast hours', is_active: true, measured_at: null },
  { bucket_id: 'f', tool_name: 'Retired', label: 'Old', is_active: false, measured_at: '2026-12-19T11:00:00Z' },
]
const SOURCES = [
  { bucket_id: 'a', method: 'local_file', is_enabled: true },
  { bucket_id: 'b', method: 'local_file', is_enabled: true },
  { bucket_id: 'c', method: 'api_endpoint', is_enabled: true },
  { bucket_id: 'd', method: 'browser_extension', is_enabled: true },
  { bucket_id: 'e', method: 'manual', is_enabled: true },
  { bucket_id: 'e', method: 'api_endpoint', is_enabled: false },
]

test('store facts say lit, dark, waiting or by hand, with an age and never a value', () => {
  const lines = storeFactLines({ buckets: BUCKETS, sources: SOURCES, now: NOW })
  assert.deepEqual(lines, [
    '  lit   Claude Code · 5-hour window: via local_file, measured, measured 12 min ago (declared local_file)',
    '  lit   Claude Code · Weekly: via local_file, measured, measured 3 d ago, stale (declared local_file)',
    '  dark  DeepSeek · Balance: declared api_endpoint, no reading has arrived',
    '  wait  Gemini · Daily prompts: fed by the browser extension, no reading yet',
    '  hand  Midjourney · Fast hours: typed in by hand, nothing entered yet',
  ])
  const text = lines.join('\n')
  assert.ok(!/37\.5|4210|%/.test(text), 'no reading value')
  assert.ok(!/2026-12/.test(text), 'no date of use')
  assert.ok(!text.includes('Retired'), 'an inactive bucket is left out')
})

test('ages read in minutes, then hours, then days', () => {
  const at = (mins) => storeFactLines({ buckets: [{ ...BUCKETS[0], measured_at: new Date(NOW - mins * 60000).toISOString() }], sources: SOURCES, now: NOW })[0]
  assert.match(at(119), /measured 119 min ago/)
  assert.match(at(120), /measured 2 h ago/)
  assert.match(at(2879), /measured 48 h ago/)
  assert.match(at(2880), /measured 2 d ago/)
})

test('observations are counted by tool and source, nothing else', () => {
  assert.deepEqual(observationLines(null), ['  this store has no observations table (it predates 0.2.0)'])
  assert.deepEqual(observationLines([]), ['  none kept'])
  const lines = observationLines([
    { tool_slug: 'codex', source: 'codex app-server', kind: 'flag', status: 'found', value: { on: true } },
    { tool_slug: 'codex', source: 'codex app-server', kind: 'window', status: 'tracked' },
    { tool_slug: null, source: 'page: billing.jane.roe@example.com', kind: 'balance', status: 'ignored' },
  ])
  assert.deepEqual(lines, [
    '  a tool added by hand · page: <email>: 0 found, 0 tracked, 1 ignored',
    '  codex · codex app-server: 1 found, 1 tracked, 0 ignored',
  ])
})

test('store facts are fetched from the four paths that carry no values worth hiding', async () => {
  const asked = []
  const fetch = async (u) => {
    asked.push(u)
    const body = u.endsWith('/healthz') ? { ok: true } : []
    return { ok: !u.includes('source_observations'), status: u.includes('source_observations') ? 404 : 200, json: async () => body }
  }
  const facts = await fetchStoreFacts('http://127.0.0.1:6555', { fetch })
  assert.equal(facts.observations, null, 'an older store without the table still reports')
  assert.deepEqual(asked.map((u) => u.replace('http://127.0.0.1:6555', '').split('?')[0]),
    ['/healthz', '/rest/v1/bucket_status', '/rest/v1/ingestion_sources', '/rest/v1/source_observations'])
  const selected = asked.find((u) => u.includes('bucket_status'))
  assert.ok(!/used_percent|remaining_amount|used_amount|resets_at/.test(selected), 'no reading value is even asked for')
})

test('the helper log keeps counts and problems, and drops everything else', () => {
  const out = [
    '2026-12-19T11:00:00.123Z wrote 7 reading(s)',
    '2026-12-19T11:00:00.124Z claude-code 5-hour window used 37.5% resets 2026-12-19T15:00:00Z',
    'also reported: 12 field(s) kept',
    'reader error: codex app-server for jane.roe@example.com: spawn failed',
    'antigravity gave no readings',
    'balance 4210 credits',
  ].join('\n')
  assert.deepEqual(helperFacts(out), [
    '  wrote 7 reading(s)',
    '  also reported: 12 field(s) kept',
    '  reader error: codex app-server for <email>: spawn failed',
    '  antigravity gave no readings',
  ])
})

test('isMain matches the same script reached through a symlink', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tb-ismain-'))
  try {
    const target = join(dir, 'script.mjs')
    const link = join(dir, 'link.mjs')
    writeFileSync(target, '')
    symlinkSync(target, link)
    assert.equal(isMain(pathToFileURL(target).href, link), true)
    assert.equal(isMain(pathToFileURL(target).href, undefined), false)
    assert.equal(isMain(pathToFileURL(target).href, join(dir, 'other.mjs')), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
