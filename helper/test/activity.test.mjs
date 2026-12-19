// Activity reader — pure block math + end-to-end scan over synthetic fixtures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  readActivity, dayKey, mergeInstant, blocksToMinutes,
  parseClaudeActivityLine, parseCodexActivityLine,
} from '../src/readers/activity.mjs';

const MIN = 60_000;
const GAP = 15 * MIN;

// ---- pure block math ----

test('mergeInstant: events within the gap join one block; beyond it start another', () => {
  const blocks = [];
  const t0 = Date.parse('2026-07-03T15:00:00Z');
  mergeInstant(blocks, t0, GAP);
  mergeInstant(blocks, t0 + 5 * MIN, GAP);   // same block
  mergeInstant(blocks, t0 + 40 * MIN, GAP);  // > 15min after -> new block
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks[0], [t0, t0 + 5 * MIN]);
});

test('mergeInstant: an out-of-order event can bridge two blocks into one', () => {
  const blocks = [];
  const t0 = Date.parse('2026-07-03T15:00:00Z');
  mergeInstant(blocks, t0, GAP);
  mergeInstant(blocks, t0 + 28 * MIN, GAP);  // two blocks (28 > 15)
  assert.equal(blocks.length, 2);
  mergeInstant(blocks, t0 + 14 * MIN, GAP);  // lands between, touches both
  assert.equal(blocks.length, 1);
  assert.deepEqual(blocks[0], [t0, t0 + 28 * MIN]);
});

test('blocksToMinutes: spans sum; a single instant still counts one minute', () => {
  const t0 = Date.parse('2026-07-03T15:00:00Z');
  assert.equal(blocksToMinutes([[t0, t0 + 30 * MIN], [t0 + 3_600_000, t0 + 3_600_000]]), 31);
});

// ---- line parsers ----

test('claude line: assistant carries a turn key; user carries only presence', () => {
  const a = parseClaudeActivityLine(JSON.stringify({
    type: 'assistant', timestamp: '2026-07-03T15:00:00Z', sessionId: 's-1',
    message: { id: 'msg_1', usage: {} },
  }));
  assert.equal(a.turnKey, 'msg_1');
  assert.equal(a.sessionId, 's-1');
  const u = parseClaudeActivityLine(JSON.stringify({
    type: 'user', timestamp: '2026-07-03T15:00:10Z', sessionId: 's-1', message: {},
  }));
  assert.equal(u.turnKey, undefined);
  assert.ok(u.tsMs > 0);
  assert.equal(parseClaudeActivityLine('not json'), null);
});

test('codex line: turn_context is a turn; session_meta yields cwd', () => {
  const t = parseCodexActivityLine(JSON.stringify({ timestamp: '2026-07-03T15:00:00Z', type: 'turn_context', payload: {} }));
  assert.equal(t.isTurn, true);
  const m = parseCodexActivityLine(JSON.stringify({
    timestamp: '2026-07-03T15:00:00Z', type: 'session_meta', payload: { meta: { cwd: '/Users/x/proj-a' } },
  }));
  assert.equal(m.cwd, '/Users/x/proj-a');
});

// ---- end-to-end over synthetic trees ----

function claudeLine(ts, type, sessionId, msgId) {
  return JSON.stringify(type === 'assistant'
    ? { type, timestamp: ts, sessionId, message: { id: msgId, usage: {} } }
    : { type, timestamp: ts, sessionId, message: {} }) + '\n';
}
function codexLine(ts, type, payload = {}) {
  return JSON.stringify({ timestamp: ts, type, payload }) + '\n';
}

test('readActivity: aggregates sessions/turns/minutes/projects per local day, incrementally', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tt-activity-'));
  try {
    const claudeDir = join(root, 'claude');
    const codexDir = join(root, 'codex');
    const statePath = join(root, 'state.json');
    // two claude projects, two sessions in one, one in the other
    const pA = join(claudeDir, '-Users-x-proj-a'); mkdirSync(pA, { recursive: true });
    const pB = join(claudeDir, '-Users-x-proj-b'); mkdirSync(pB, { recursive: true });
    // NOW anchors the test; events sit ~2h back on the same local day... use a
    // fixed "now" late in a day and events shortly before it, so local-day
    // bucketing is deterministic in any tz.
    // 20:00 on this machine's own clock: every event below then falls on one
    // local day. A fixed UTC instant straddled local midnight in UTC+5:30.
    const now = new Date(2026, 6, 3, 20, 0, 0).getTime();
    const T = (minAgo) => new Date(now - minAgo * MIN).toISOString();

    writeFileSync(join(pA, 'sess-1.jsonl'),
      claudeLine(T(120), 'user', 'sess-1')
      + claudeLine(T(119), 'assistant', 'sess-1', 'm1')
      + claudeLine(T(118), 'assistant', 'sess-1', 'm1') // same message streamed twice -> ONE turn
      + claudeLine(T(80), 'assistant', 'sess-1', 'm2'), // >15min gap -> second block
    );
    writeFileSync(join(pB, 'sess-2.jsonl'),
      claudeLine(T(60), 'user', 'sess-2')
      + claudeLine(T(59), 'assistant', 'sess-2', 'm3'),
    );
    const cdxDay = join(codexDir, '2026', '07', '03'); mkdirSync(cdxDay, { recursive: true });
    writeFileSync(join(cdxDay, 'rollout-x.jsonl'),
      codexLine(T(45), 'session_meta', { cwd: '/Users/x/proj-c' })
      + codexLine(T(44), 'turn_context')
      + codexLine(T(43), 'response_item')
      + codexLine(T(20), 'turn_context'),
    );

    const rows = await readActivity({ claudeDir, claudeEnterpriseDir: join(root, 'nope-ent'), codexDir, antigravityDir: join(root, 'nope-agy'), statePath, now });
    const claude = rows.find((r) => r.tool_slug === 'claude-code');
    const codex = rows.find((r) => r.tool_slug === 'codex');
    assert.equal(claude.day, dayKey(now - 60 * MIN));
    assert.equal(claude.sessions, 2);
    assert.equal(claude.turns, 3);        // m1 deduped, m2, m3
    assert.equal(claude.projects, 2);     // proj-a + proj-b dirs
    // blocks: [120..118]≈2min, [80]≈1min, [60..59]≈1min -> 4 (tolerate rounding)
    assert.ok(claude.active_minutes >= 3 && claude.active_minutes <= 6, `minutes=${claude.active_minutes}`);
    assert.equal(codex.sessions, 1);
    assert.equal(codex.turns, 2);         // two turn_context lines
    assert.equal(codex.projects, 1);      // cwd from session_meta

    // incremental: appending one more assistant message bumps turns without double-counting old lines
    appendFileSync(join(pB, 'sess-2.jsonl'), claudeLine(T(5), 'assistant', 'sess-2', 'm4'));
    const rows2 = await readActivity({ claudeDir, claudeEnterpriseDir: join(root, 'nope-ent'), codexDir, antigravityDir: join(root, 'nope-agy'), statePath, now });
    const claude2 = rows2.find((r) => r.tool_slug === 'claude-code');
    assert.equal(claude2.turns, 4);
    assert.equal(claude2.sessions, 2);

    // a third run with nothing new emits the same aggregates (idempotent)
    const rows3 = await readActivity({ claudeDir, claudeEnterpriseDir: join(root, 'nope-ent'), codexDir, antigravityDir: join(root, 'nope-agy'), statePath, now });
    assert.deepEqual(rows3.find((r) => r.tool_slug === 'claude-code'), claude2);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('readActivity: disabled or missing dirs -> clean empty', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tt-activity-'));
  try {
    const statePath = join(root, 'state.json');
    assert.deepEqual(await readActivity({ claudeDir: join(root, 'nope'), claudeEnterpriseDir: join(root, 'nope-ent'), codexDir: join(root, 'nope2'), antigravityDir: join(root, 'nope-agy'), statePath }), []);
    assert.deepEqual(await readActivity({ statePath, config: { enabled: false } }), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
