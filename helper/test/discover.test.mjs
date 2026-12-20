// "Find my tools": what is on this machine, said without saying where.
// Every side effect is handed in, so nothing here touches the real disk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discover, formatDiscovery, whichOnPath } from '../src/discover.mjs';
import { resolveClaudeBin } from '../src/readers/claude-sdk.mjs';
import { resolveCodexBin } from '../src/readers/codex-app-server.mjs';
import { resolveAntigravityBin } from '../src/readers/antigravity.mjs';

const HOME = '/home/tester';
const CATALOG = [
  { slug: 'claude-code', name: 'Claude Code' },
  { slug: 'claude-enterprise', name: 'Claude Enterprise' },
  { slug: 'chatgpt', name: 'ChatGPT' },
  { slug: 'antigravity', name: 'Antigravity' },
  { slug: 'cursor', name: 'Cursor' },
  { slug: 'github-copilot', name: 'GitHub Copilot' },
  { slug: 'grok', name: 'Grok / xAI API' },
  { slug: 'windsurf', name: 'Windsurf' },
  { slug: 'gemini-app', name: 'Gemini' },
  { slug: 'deepseek', name: 'DeepSeek API' },
  { slug: 'runway', name: 'Runway' },
  { slug: 'mistral', name: 'Mistral' },
  { slug: 'kling-fal', name: 'Kling (via fal.ai)' },
  { slug: 'heygen', name: 'HeyGen' },
  { slug: 'cloudflare', name: 'Cloudflare' },
  { slug: 'supabase-platform', name: 'Supabase' },
];

// A machine described by the paths that exist and the commands PATH answers.
function machine({ paths = [], onPath = [], env = {}, config = {}, catalogSlugs = CATALOG, boardSlugs = [], home = HOME } = {}) {
  const set = new Set(paths);
  return discover({
    env, home, config, catalogSlugs, boardSlugs,
    exists: (p) => set.has(p),
    which: (cmd) => (onPath.includes(cmd) ? `/somewhere/bin/${cmd}` : null),
    now: Date.parse('2026-12-18T10:00:00Z'),
  });
}
const bySlug = (r, slug) => r.found.find((f) => f.slug === slug);
const kinds = (f) => f.evidence.map((e) => e.kind);

test('an empty machine finds nothing', () => {
  const r = machine();
  assert.deepEqual(r.found, []);
  assert.deepEqual(r.notOnBoard, []);
  assert.equal(r.boardKnown, true);
  assert.equal(r.generatedAt, '2026-12-18T10:00:00.000Z');
});

test('claude, codex and agy in their usual install place are found, and their readers are automatic', () => {
  const r = machine({ paths: [`${HOME}/.local/bin/claude`, '/opt/homebrew/bin/codex', '/usr/local/bin/agy'] });
  assert.deepEqual(r.found.map((f) => f.slug), ['claude-code', 'chatgpt', 'antigravity']);
  for (const f of r.found) {
    assert.deepEqual(kinds(f), ['cli']);
    assert.equal(f.feed, 'automatic');
    assert.equal(f.onBoard, false);
  }
  assert.equal(bySlug(r, 'claude-code').evidence[0].label, 'claude command-line tool');
  assert.equal(bySlug(r, 'chatgpt').evidence[0].label, 'codex command-line tool');
  assert.equal(bySlug(r, 'antigravity').evidence[0].label, 'agy command-line tool');
  assert.equal(bySlug(r, 'chatgpt').name, 'ChatGPT');
  assert.deepEqual(r.notOnBoard, ['claude-code', 'chatgpt', 'antigravity']);
});

test('the three tools are also found on PATH alone', () => {
  const r = machine({ onPath: ['claude', 'codex', 'agy'] });
  assert.deepEqual(r.found.map((f) => f.slug), ['claude-code', 'chatgpt', 'antigravity']);
});

test('the TOKENTOOL_*_BIN overrides count when the file is there, and do not when it is not', () => {
  const env = { TOKENTOOL_CLAUDE_BIN: '/x/claude', TOKENTOOL_CODEX_BIN: '/x/codex', TOKENTOOL_ANTIGRAVITY_BIN: '/x/agy' };
  const there = machine({ env, paths: ['/x/claude', '/x/codex', '/x/agy'] });
  assert.deepEqual(there.found.map((f) => f.slug), ['claude-code', 'chatgpt', 'antigravity']);
  // The readers would run exactly that path and fail, so a tool elsewhere on
  // PATH is not what they would use.
  const gone = machine({ env, onPath: ['claude', 'codex', 'agy'] });
  assert.deepEqual(gone.found, []);
});

test('config binPath wins over the environment, as it does in the readers', () => {
  const r = machine({
    env: { TOKENTOOL_CLAUDE_BIN: '/x/claude' },
    paths: ['/x/claude', '/cfg/codex', '/cfg/agy'],
    config: { claudeSdk: { binPath: '/cfg/claude' }, codexAppServer: { binPath: '/cfg/codex' }, antigravity: { binPath: '/cfg/agy' } },
  });
  assert.deepEqual(r.found.map((f) => f.slug), ['chatgpt', 'antigravity']);
});

test('the reader resolvers take the same injected machine', () => {
  const on = { env: {}, home: '/h', exists: (p) => p === '/h/.local/bin/claude' || p === '/h/.local/bin/codex' || p === '/h/.local/bin/agy' };
  assert.equal(resolveClaudeBin({}, on), '/h/.local/bin/claude');
  assert.equal(resolveCodexBin({}, on), '/h/.local/bin/codex');
  assert.equal(resolveAntigravityBin({}, on), '/h/.local/bin/agy');
  const bare = { env: {}, home: '/h', exists: () => false };
  assert.equal(resolveClaudeBin({}, bare), 'claude');
  assert.equal(resolveCodexBin({}, bare), 'codex');
  assert.equal(resolveAntigravityBin({}, bare), 'agy');
  assert.equal(resolveClaudeBin({}, { ...bare, env: { TOKENTOOL_CLAUDE_BIN: '/e/claude' } }), '/e/claude');
  assert.equal(resolveCodexBin({}, { ...bare, env: { TOKENTOOL_CODEX_BIN: '/e/codex' } }), '/e/codex');
  assert.equal(resolveAntigravityBin({}, { ...bare, env: { TOKENTOOL_ANTIGRAVITY_BIN: '/e/agy' } }), '/e/agy');
});

test('cursor, gh, grok, devin and gemini on PATH are found, with no automatic reader', () => {
  const r = machine({ onPath: ['cursor', 'gh', 'grok', 'devin', 'gemini'] });
  assert.deepEqual(r.found.map((f) => f.slug), ['cursor', 'github-copilot', 'grok', 'windsurf', 'gemini-app']);
  assert.deepEqual(r.found.map((f) => f.evidence[0].label), [
    'cursor command-line tool', 'gh command-line tool', 'grok command-line tool',
    'devin command-line tool', 'gemini command-line tool',
  ]);
  for (const f of r.found) {
    assert.match(f.note, /Capture this page or type it in/);
    assert.notEqual(f.feed, 'automatic');
  }
  // A key poller exists for these three; the other two have a page or nothing.
  assert.equal(bySlug(r, 'cursor').feed, 'needs_key');
  assert.equal(bySlug(r, 'github-copilot').feed, 'needs_key');
  assert.equal(bySlug(r, 'grok').feed, 'needs_key');
  assert.equal(bySlug(r, 'gemini-app').feed, 'page');
  assert.equal(bySlug(r, 'windsurf').feed, 'page');
});

test('a no-reader tool in a usual install place is found when PATH is the bare one a background job gets', () => {
  const r = machine({ paths: ['/opt/homebrew/bin/gh', `${HOME}/.local/bin/cursor`] });
  assert.deepEqual(r.found.map((f) => f.slug), ['cursor', 'github-copilot']);
});

test('config folders are evidence: Claude, a second Claude login, Codex, Antigravity and Grok', () => {
  const r = machine({ paths: [
    `${HOME}/.claude`, `${HOME}/.claude-enterprise`, `${HOME}/.codex`,
    `${HOME}/.gemini/antigravity-cli`, `${HOME}/.grok`,
  ] });
  assert.deepEqual(r.found.map((f) => f.slug), ['claude-code', 'claude-enterprise', 'chatgpt', 'antigravity', 'grok']);
  for (const f of r.found) assert.deepEqual(kinds(f), ['config_dir']);
  assert.equal(bySlug(r, 'claude-enterprise').evidence[0].label, 'second Claude login folder');
  // ~/.claude and ~/.codex are read straight from disk, so those two are automatic.
  assert.equal(bySlug(r, 'claude-code').feed, 'automatic');
  assert.equal(bySlug(r, 'chatgpt').feed, 'automatic');
  // The second login and Antigravity are read through a command-line tool that is not here.
  assert.equal(bySlug(r, 'claude-enterprise').feed, 'manual');
  assert.match(bySlug(r, 'claude-enterprise').note, /claude command-line tool/);
  assert.equal(bySlug(r, 'antigravity').feed, 'manual');
  assert.match(bySlug(r, 'antigravity').note, /agy command-line tool/);
  assert.equal(bySlug(r, 'grok').feed, 'needs_key');
});

test('a second Claude login is automatic once the claude tool is there, and follows claudeEnterprise.configDir', () => {
  const r = machine({
    paths: ['/elsewhere/work-claude', '/usr/local/bin/claude'],
    config: { claudeEnterprise: { configDir: '/elsewhere/work-claude' } },
  });
  const ent = bySlug(r, 'claude-enterprise');
  assert.deepEqual(kinds(ent), ['config_dir']);
  assert.equal(ent.feed, 'automatic');
  // The default folder is not looked at once the config names another.
  const other = machine({ paths: [`${HOME}/.claude-enterprise`], config: { claudeEnterprise: { configDir: '/elsewhere/work-claude' } } });
  assert.equal(bySlug(other, 'claude-enterprise'), undefined);
});

test('a reader turned off in the config is not called automatic', () => {
  const r = machine({
    paths: [`${HOME}/.claude-enterprise`, '/usr/local/bin/claude', '/usr/local/bin/agy'],
    config: { claudeEnterprise: { enabled: false }, antigravity: { enabled: false } },
  });
  assert.equal(bySlug(r, 'claude-enterprise').feed, 'manual');
  assert.match(bySlug(r, 'claude-enterprise').note, /turned off/);
  assert.equal(bySlug(r, 'antigravity').feed, 'manual');
  assert.match(bySlug(r, 'antigravity').note, /turned off/);
});

test('saved API keys are evidence by name, and make their preset automatic', () => {
  const r = machine({ config: { apiKeys: {
    deepseek: 'sk-deepseek-SECRET', runway: 'key_runway_SECRET', mistral: 'mistral-SECRET',
    grok: 'xai-SECRET', kling: 'fal-SECRET', cursor: 'cursor-SECRET',
    github: { user: 'octo-person', token: 'github_pat_SECRET' },
  } } });
  assert.deepEqual(r.found.map((f) => f.slug).sort(),
    ['cursor', 'deepseek', 'github-copilot', 'grok', 'kling-fal', 'mistral', 'runway']);
  for (const f of r.found) {
    assert.deepEqual(kinds(f), ['api_key']);
    assert.equal(f.feed, 'automatic');
  }
  assert.equal(bySlug(r, 'kling-fal').evidence[0].label, 'kling API key saved');
  assert.equal(bySlug(r, 'github-copilot').evidence[0].label, 'github API key saved');
});

test('an empty, blank or half-filled key entry is not a saved key', () => {
  const r = machine({ config: { apiKeys: {
    deepseek: '', runway: '   ', mistral: null, github: { user: 'octo-person', token: '' }, somethingElse: 'x',
  } } });
  assert.deepEqual(r.found, []);
});

test('a key value, its length and its prefix never reach the output', () => {
  const secret = 'sk-9f8e7d6c5b4a';
  const r = machine({ onPath: ['gh'], config: { apiKeys: { deepseek: secret, github: { user: 'octo-person', token: 'github_pat_ZZZ' } } } });
  const out = JSON.stringify(r) + formatDiscovery(r);
  assert.ok(!out.includes(secret));
  assert.ok(!out.includes('sk-'));
  assert.ok(!out.includes('github_pat'));
  assert.ok(!out.includes('octo-person'));
  assert.ok(!out.includes(String(secret.length)));
});

test('a key name the pollers do not know is never echoed', () => {
  const r = machine({ config: { apiKeys: { 'someone@example.com': 'x', deepseek: 'k' } } });
  assert.ok(!JSON.stringify(r).includes('example.com'));
});

test('evidence of every kind for one preset is listed together', () => {
  const r = machine({ onPath: ['grok'], paths: [`${HOME}/.grok`], config: { apiKeys: { grok: 'k' } } });
  const grok = bySlug(r, 'grok');
  assert.deepEqual(kinds(grok), ['cli', 'config_dir', 'api_key']);
  assert.equal(grok.feed, 'automatic');
});

test('onBoard follows boardSlugs, and notOnBoard lists the rest in order', () => {
  const r = machine({ onPath: ['claude', 'codex', 'agy', 'gh'], boardSlugs: ['chatgpt', 'github-copilot'] });
  assert.equal(bySlug(r, 'claude-code').onBoard, false);
  assert.equal(bySlug(r, 'chatgpt').onBoard, true);
  assert.equal(bySlug(r, 'antigravity').onBoard, false);
  assert.equal(bySlug(r, 'github-copilot').onBoard, true);
  assert.deepEqual(r.notOnBoard, ['claude-code', 'antigravity']);
  // A Set works as well as an array.
  const s = machine({ onPath: ['claude'], boardSlugs: new Set(['claude-code']) });
  assert.equal(bySlug(s, 'claude-code').onBoard, true);
});

test('with no store to ask, onBoard is null and the board is reported as unknown', () => {
  const r = machine({ onPath: ['claude', 'gemini'], catalogSlugs: null, boardSlugs: null });
  assert.deepEqual(r.found.map((f) => [f.slug, f.onBoard]), [['claude-code', null], ['gemini-app', null]]);
  assert.equal(r.notOnBoard, null);
  assert.equal(r.boardKnown, false);
  // Names come from the built-in list when there is no catalog to read them from.
  assert.equal(bySlug(r, 'claude-code').name, 'Claude Code');
  assert.equal(bySlug(r, 'gemini-app').name, 'Gemini');
  assert.match(formatDiscovery(r), /store is not running/i);
});

test('only presets the catalog has are reported; plain slugs work as a catalog too', () => {
  const r = machine({ onPath: ['claude', 'codex', 'gh'], catalogSlugs: ['claude-code', 'github-copilot'] });
  assert.deepEqual(r.found.map((f) => f.slug), ['claude-code', 'github-copilot']);
  assert.equal(bySlug(r, 'claude-code').name, 'Claude Code');
});

test('the catalog name is used when the catalog gives one', () => {
  const r = machine({ onPath: ['claude'], catalogSlugs: [{ slug: 'claude-code', name: 'Claude Code (renamed)' }] });
  assert.equal(bySlug(r, 'claude-code').name, 'Claude Code (renamed)');
});

test('nothing in the output says where anything is or whose machine this is', () => {
  const home = '/Users/some one';
  const r = machine({
    home,
    env: { TOKENTOOL_CODEX_BIN: `${home}/bin/codex`, PATH: `${home}/bin:/usr/bin` },
    paths: [
      `${home}/.local/bin/claude`, `${home}/bin/codex`, `${home}/tools/agy`,
      `${home}/.claude`, `${home}/work login`, `${home}/.codex`,
      `${home}/.gemini/antigravity-cli`, `${home}/.grok`,
    ],
    onPath: ['cursor', 'gh', 'grok', 'devin', 'gemini'],
    config: {
      antigravity: { binPath: `${home}/tools/agy` },
      claudeEnterprise: { configDir: `${home}/work login` },
      apiKeys: { deepseek: 'sk-abc', github: { user: 'some one', token: 't' } },
    },
  });
  assert.equal(r.found.length, 10, 'every preset with evidence is in the output under test');
  for (const text of [JSON.stringify(r), formatDiscovery(r)]) {
    assert.ok(!text.includes('/Users/'), 'no absolute path');
    assert.ok(!text.includes('some one'), 'no user name');
    assert.ok(!text.includes('work login'), 'no folder name from the config');
    assert.ok(!text.includes('sk-abc'), 'no key');
    assert.ok(!/\/(bin|tools|home|opt|usr)\b/.test(text), 'no path fragment');
    assert.ok(!text.includes('@'), 'no email');
  }
});

test('the human listing names each tool, what was found and whether it is on the board', () => {
  const r = machine({ onPath: ['claude', 'gh'], paths: [`${HOME}/.claude`], boardSlugs: ['claude-code'] });
  const text = formatDiscovery(r);
  assert.match(text, /Claude Code/);
  assert.match(text, /claude command-line tool/);
  assert.match(text, /Claude login folder/);
  assert.match(text, /on the board/);
  assert.match(text, /GitHub Copilot/);
  assert.match(text, /not on the board/);
  assert.ok(!text.includes('\u2014'), 'no em dash');
  assert.match(formatDiscovery(machine()), /nothing/i);
});

test('whichOnPath finds an executable in a PATH directory and nothing else', () => {
  const env = { PATH: '/a:/b::/c' };
  const isExecutable = (p) => p === '/b/tool';
  assert.equal(whichOnPath('tool', { env, isExecutable }), '/b/tool');
  assert.equal(whichOnPath('other', { env, isExecutable }), null);
  assert.equal(whichOnPath('tool', { env: {}, isExecutable }), null);
  // A name with a slash in it is not a command name.
  assert.equal(whichOnPath('../b/tool', { env, isExecutable }), null);
});

// ---- the command line: `--discover [--json]` ------------------------------
// The real helper as a child process. HOME is an empty directory and the three
// tools are the stand-ins, so nothing of this machine's own logins is read.
// (The usual install places, /opt/homebrew/bin and /usr/local/bin, are real, so
// these assert on what must be there and not on the whole list.)
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardSlugs } from '../src/store.mjs';

const HELPER_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const INDEX = join(HELPER_DIR, 'src', 'index.mjs');
const STANDINS = join(HELPER_DIR, 'test', 'stand-ins');
// A loopback port nothing listens on: the store is "not running".
const NO_STORE = 'http://127.0.0.1:9';

function runCli(args, { config = {}, env = {}, rawConfig = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tb-discover-'));
  mkdirSync(join(dir, 'home'));
  writeFileSync(join(dir, 'local-config.json'), rawConfig ?? JSON.stringify(config));
  return new Promise((done, reject) => {
    const p = spawn(process.execPath, [INDEX, ...args], {
      env: {
        PATH: dirname(process.execPath),
        HOME: join(dir, 'home'),
        TOKENBURN_HELPER_CONFIG: join(dir, 'local-config.json'),
        TOKENBURN_HELPER_STATE: join(dir, 'state'),
        TOKENTOOL_CLAUDE_BIN: join(STANDINS, 'claude'),
        TOKENTOOL_CODEX_BIN: join(STANDINS, 'codex'),
        TOKENTOOL_ANTIGRAVITY_BIN: join(STANDINS, 'agy'),
        TOKENBURN_STORE_URL: NO_STORE,
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '', stderr = '';
    p.stdout.on('data', (c) => { stdout += c; });
    p.stderr.on('data', (c) => { stderr += c; });
    p.on('error', reject);
    p.on('close', (code) => { rmSync(dir, { recursive: true, force: true }); done({ code, stdout, stderr, dir }); });
  });
}

// A stand-in store: just the two reads --discover makes.
function fakeStore({ catalog, board }) {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push(req.url);
    const send = (body) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.url.startsWith('/rest/v1/tool_catalog')) return send(catalog);
    if (req.url.startsWith('/rest/v1/bucket_slugs')) return send(board);
    res.writeHead(404); res.end('{}');
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done({
    url: `http://127.0.0.1:${server.address().port}`, seen, close: () => server.close(),
  })));
}

test('boardSlugs lists each tracked catalog slug once', async () => {
  const store = await fakeStore({ catalog: [], board: [
    { slug: 'chatgpt' }, { slug: 'chatgpt' }, { slug: null }, { slug: 'antigravity' },
  ] });
  try {
    assert.deepEqual(await boardSlugs({ url: store.url }), ['chatgpt', 'antigravity']);
    assert.match(store.seen[0], /^\/rest\/v1\/bucket_slugs\?select=slug/);
  } finally { store.close(); }
});

test('--discover --json prints one JSON document and nothing else, with the store stopped', async () => {
  const { code, stdout, stderr } = await runCli(['--discover', '--json']);
  assert.equal(code, 0, stderr);
  const r = JSON.parse(stdout);
  assert.equal(stdout.trim().split('\n').length, 1, 'one line, one document');
  assert.equal(r.boardKnown, false);
  assert.equal(r.notOnBoard, null);
  for (const slug of ['claude-code', 'chatgpt', 'antigravity']) {
    const f = r.found.find((x) => x.slug === slug);
    assert.ok(f, `${slug} is found`);
    assert.ok(f.evidence.some((e) => e.kind === 'cli'), `${slug} is found by its command-line tool`);
    assert.equal(f.onBoard, null);
    assert.equal(f.feed, 'automatic');
  }
  assert.ok(!stdout.includes(STANDINS), 'no path in the output');
});

test('--discover --json keeps stdout clean when the config file is not JSON', async () => {
  const { code, stdout, stderr } = await runCli(['--discover', '--json'], { rawConfig: '{ not json' });
  assert.equal(code, 0, stderr);
  assert.doesNotThrow(() => JSON.parse(stdout));
  assert.match(stderr, /bad local-config\.json/);
});

test('--discover prints a plain listing and says the store is not running', async () => {
  const { code, stdout, stderr } = await runCli(['--discover']);
  assert.equal(code, 0, stderr);
  assert.match(stdout, /Found on this machine:/);
  assert.match(stdout, /Claude Code \(claude-code\)/);
  assert.match(stdout, /claude command-line tool/);
  assert.match(stdout, /store is not running/);
  assert.ok(!/^\d{4}-\d\d-\d\dT/m.test(stdout), 'no log timestamps in the listing');
  assert.ok(!stdout.includes(STANDINS));
});

test('--discover asks the store named by TOKENBURN_STORE_URL for the catalog and the board', async () => {
  const store = await fakeStore({
    catalog: [{ slug: 'claude-code', name: 'Claude Code' }, { slug: 'chatgpt', name: 'ChatGPT' }],
    board: [{ slug: 'chatgpt' }],
  });
  try {
    // The config file names another port; the environment wins.
    const { code, stdout, stderr } = await runCli(['--discover', '--json'], {
      config: { url: NO_STORE }, env: { TOKENBURN_STORE_URL: store.url },
    });
    assert.equal(code, 0, stderr);
    const r = JSON.parse(stdout);
    assert.equal(r.boardKnown, true);
    // Antigravity is not in this catalog, so it is not reported.
    assert.deepEqual(r.found.map((f) => [f.slug, f.onBoard]), [['claude-code', false], ['chatgpt', true]]);
    assert.deepEqual(r.notOnBoard, ['claude-code']);
  } finally { store.close(); }
});

test('TOKENBURN_STORE_URL must be on this machine, like the config url', async () => {
  const { code, stdout, stderr } = await runCli(['--discover', '--json'], { env: { TOKENBURN_STORE_URL: 'https://example.com' } });
  assert.notEqual(code, 0);
  assert.match(stderr, /TOKENBURN_STORE_URL must be on this machine/);
  assert.equal(stdout, '');
});

test('wrangler and supabase CLIs surface Cloudflare and Supabase as page-fed presets', () => {
  const r = machine({ onPath: ['wrangler', 'supabase', 'gh'] });
  const cf = bySlug(r, 'cloudflare');
  const sb = bySlug(r, 'supabase-platform');
  const gh = bySlug(r, 'github-copilot');
  assert.ok(cf && cf.feed === 'page');
  assert.deepEqual(cf.evidence, [{ kind: 'cli', label: 'wrangler command-line tool' }]);
  assert.ok(sb && sb.feed === 'page');
  assert.deepEqual(sb.evidence, [{ kind: 'cli', label: 'supabase command-line tool' }]);
  assert.ok(gh && gh.feed === 'needs_key');
});
