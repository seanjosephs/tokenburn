// "Find my tools" card shaping: pure, node --test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findMyToolsRows, findMyToolsEmpty, FEED_LABELS } from '../src/discover-lib.mjs';

const F = (slug, name, evidence, feed, onBoard, note = '') => ({ slug, name, evidence, feed, onBoard, note });
const cli = (cmd) => ({ kind: 'cli', label: `${cmd} command-line tool` });
const dir = (label) => ({ kind: 'config_dir', label });
const key = (name) => ({ kind: 'api_key', label: `${name} API key saved` });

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
];

// One of everything the helper can report.
const EVERYTHING = {
  generatedAt: '2026-12-18T10:00:00.000Z',
  boardKnown: true,
  found: [
    F('claude-code', 'Claude Code', [cli('claude'), dir('Claude login folder')], 'automatic', true, 'The helper reads this on its own.'),
    F('claude-enterprise', 'Claude Enterprise', [dir('second Claude login folder')], 'manual', false,
      'This login is read through the claude command-line tool, which was not found on this machine.'),
    F('chatgpt', 'ChatGPT', [cli('codex')], 'automatic', false, 'The helper reads this on its own.'),
    F('antigravity', 'Antigravity', [cli('agy')], 'manual', false, 'This reader is turned off in the helper config.'),
    F('cursor', 'Cursor', [cli('cursor')], 'needs_key', false, 'Filled once an API key is saved in the helper config. Until then, Capture this page or type it in.'),
    F('grok', 'Grok / xAI API', [cli('grok'), dir('Grok login folder'), key('grok')], 'automatic', true, 'The helper reads this on its own with the saved API key.'),
    F('windsurf', 'Windsurf', [cli('devin')], 'page', false, 'No automatic reader for this yet; Capture this page or type it in.'),
    F('gemini-app', 'Gemini', [cli('gemini')], 'page', true, 'No automatic reader for this yet; Capture this page or type it in.'),
    F('deepseek', 'DeepSeek API', [key('deepseek')], 'automatic', false, 'The helper reads this on its own with the saved API key.'),
  ],
  notOnBoard: ['claude-enterprise', 'chatgpt', 'antigravity', 'cursor', 'windsurf', 'deepseek'],
};
const row = (rows, slug) => rows.find((r) => r.slug === slug);

test('the example: a command-line tool with a reader', () => {
  const rows = findMyToolsRows({ found: [F('claude-code', 'Claude Code', [cli('claude')], 'automatic', false)], notOnBoard: ['claude-code'], boardKnown: true }, CATALOG);
  assert.deepEqual(rows, [{
    slug: 'claude-code',
    name: 'Claude Code',
    summary: 'claude command-line tool found. Fills its dials on its own.',
    action: 'add',
    feedLabel: 'Auto-fed',
    onBoard: false,
  }]);
});

test('rows not on the board come first, in the order the helper gave them', () => {
  const rows = findMyToolsRows(EVERYTHING, CATALOG);
  assert.deepEqual(rows.map((r) => r.slug), [
    'claude-enterprise', 'chatgpt', 'antigravity', 'cursor', 'windsurf', 'deepseek',
    'claude-code', 'grok', 'gemini-app',
  ]);
  assert.deepEqual(rows.map((r) => r.action), ['add', 'add', 'add', 'add', 'add', 'add', 'none', 'none', 'none']);
});

test('several pieces of evidence read as one list', () => {
  const rows = findMyToolsRows(EVERYTHING, CATALOG);
  assert.equal(row(rows, 'claude-code').summary, 'claude command-line tool and Claude login folder found. Fills its dials on its own.');
  assert.equal(row(rows, 'grok').summary, 'grok command-line tool, Grok login folder and grok API key found. Fills its dials on its own.');
  assert.equal(row(rows, 'deepseek').summary, 'deepseek API key found. Fills its dials on its own.');
});

test('each feed has its own sentence and label', () => {
  const rows = findMyToolsRows(EVERYTHING, CATALOG);
  assert.equal(row(rows, 'chatgpt').feedLabel, 'Auto-fed');
  assert.equal(row(rows, 'cursor').feedLabel, 'Needs an API key');
  assert.equal(row(rows, 'cursor').summary,
    'cursor command-line tool found. Fills its dials once an API key is saved in the helper config. Until then, Capture this page or type it in.');
  assert.equal(row(rows, 'windsurf').feedLabel, 'From its page');
  assert.equal(row(rows, 'windsurf').summary,
    'devin command-line tool found. No automatic reader for this yet. Capture this page or type it in.');
  assert.equal(row(rows, 'claude-enterprise').feedLabel, 'Typed in');
  assert.equal(row(rows, 'claude-enterprise').summary,
    'second Claude login folder found. This login is read through the claude command-line tool, which was not found on this machine.');
  assert.equal(row(rows, 'antigravity').summary, 'agy command-line tool found. This reader is turned off in the helper config.');
  assert.deepEqual(Object.keys(FEED_LABELS).sort(), ['automatic', 'manual', 'needs_key', 'page']);
});

test('a typed-in tool with no note still gets a plain sentence', () => {
  const rows = findMyToolsRows({ found: [F('antigravity', 'Antigravity', [dir('Antigravity login folder')], 'manual', false)], boardKnown: true }, CATALOG);
  assert.equal(rows[0].summary, 'Antigravity login folder found. Its numbers are typed in.');
});

test('the catalog decides the name, and a preset the catalog lacks cannot be added', () => {
  const result = { boardKnown: true, found: [
    F('chatgpt', 'ChatGPT', [cli('codex')], 'automatic', false),
    F('mistral', 'Mistral', [key('mistral')], 'automatic', false),
  ] };
  const rows = findMyToolsRows(result, [{ slug: 'chatgpt', name: 'ChatGPT (Codex)' }]);
  assert.equal(row(rows, 'chatgpt').name, 'ChatGPT (Codex)');
  assert.equal(row(rows, 'chatgpt').action, 'add');
  assert.equal(row(rows, 'mistral').name, 'Mistral');
  assert.equal(row(rows, 'mistral').action, 'none');
  // With no catalog loaded yet, the helper's own answer stands.
  assert.deepEqual(findMyToolsRows(result, null).map((r) => r.action), ['add', 'add']);
});

test('when the board is unknown nothing is offered to add, and those rows sit between', () => {
  const rows = findMyToolsRows({ boardKnown: false, notOnBoard: null, found: [
    F('claude-code', 'Claude Code', [cli('claude')], 'automatic', true),
    F('chatgpt', 'ChatGPT', [cli('codex')], 'automatic', null),
    F('antigravity', 'Antigravity', [cli('agy')], 'automatic', false),
  ] }, CATALOG);
  assert.deepEqual(rows.map((r) => [r.slug, r.action, r.onBoard]), [
    ['antigravity', 'add', false], ['chatgpt', 'none', null], ['claude-code', 'none', true],
  ]);
});

test('a missing or malformed result gives no rows and does not throw', () => {
  for (const bad of [null, undefined, {}, { found: null }, { found: 'x' }, { message: 'The helper is already running.' }]) {
    assert.deepEqual(findMyToolsRows(bad, CATALOG), []);
  }
  const odd = findMyToolsRows({ found: [null, { slug: 'claude-code' }, { name: 'no slug' }] }, CATALOG);
  assert.deepEqual(odd.map((r) => r.slug), ['claude-code']);
  assert.equal(odd[0].summary, 'Found on this machine. Its numbers are typed in.');
  assert.equal(odd[0].feedLabel, 'Typed in');
});

test('an evidence kind this file has not met is still read out by its label', () => {
  const rows = findMyToolsRows({ boardKnown: true, found: [
    F('gemini-app', 'Gemini', [{ kind: 'extension', label: 'Tokenburn extension' }], 'page', false),
  ] }, CATALOG);
  assert.equal(rows[0].summary, 'Tokenburn extension found. No automatic reader for this yet. Capture this page or type it in.');
});

test('findMyToolsEmpty: text when there is nothing new, null when there is', () => {
  assert.equal(findMyToolsEmpty(EVERYTHING), null);
  assert.equal(findMyToolsEmpty({ boardKnown: true, found: [], notOnBoard: [] }),
    'Nothing on this machine matches a tool in the catalog.');
  assert.equal(findMyToolsEmpty({ boardKnown: true, notOnBoard: [], found: [F('claude-code', 'Claude Code', [cli('claude')], 'automatic', true)] }),
    'Everything found on this machine is already on the board.');
  // Board unknown, tools found: there are rows to show, so no empty text.
  assert.equal(findMyToolsEmpty({ boardKnown: false, notOnBoard: null, found: [F('claude-code', 'Claude Code', [cli('claude')], 'automatic', null)] }), null);
  assert.equal(findMyToolsEmpty(null), 'Nothing on this machine matches a tool in the catalog.');
});

test('copy rules: no em dash, nothing about the person, plain sentences', () => {
  const texts = [
    ...findMyToolsRows(EVERYTHING, CATALOG).flatMap((r) => [r.summary, r.feedLabel]),
    ...findMyToolsRows({ found: [{ slug: 'x' }, F('antigravity', 'Antigravity', [dir('Antigravity login folder')], 'manual', null)] }, null).map((r) => r.summary),
    ...Object.values(FEED_LABELS),
    findMyToolsEmpty({ found: [] }),
    findMyToolsEmpty({ boardKnown: true, found: [F('claude-code', 'Claude Code', [cli('claude')], 'automatic', true)] }),
  ];
  assert.ok(texts.length > 20);
  for (const t of texts) {
    assert.equal(typeof t, 'string');
    assert.ok(!/[\u2014\u2013]/.test(t), `no dash: ${t}`);
    assert.ok(!/\byou\b|\byour\b|haven't|should|missing|forgot|must|need to|please/i.test(t), `nothing about the person: ${t}`);
    assert.ok(!/[!;]/.test(t), `plain: ${t}`);
    assert.ok(!/\s{2,}|\.\./.test(t), `tidy: ${t}`);
  }
  for (const r of findMyToolsRows(EVERYTHING, CATALOG)) assert.match(r.summary, /\.$/);
});
