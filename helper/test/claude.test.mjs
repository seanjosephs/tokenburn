import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, copyFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  readClaudeReadings, computeReadings, weightedTokens, parseUsageLine,
  currentBlock, nextWeeklyReset, utilizationPercent, floorToHour, CALIBRATION,
} from '../src/readers/claude.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const USAGE_FIXTURE = join(here, 'fixtures', 'claude-usage.sample.jsonl');
const MALFORMED_FIXTURE = join(here, 'fixtures', 'claude-malformed.sample.jsonl');

// Deterministic clock: reader takes an injectable `now`.
const NOW = Date.parse('2026-07-01T12:00:00Z');
const H = 3_600_000;
const ANCHOR = Date.parse('2026-07-03T08:00:00Z'); // CALIBRATION.weeklyResetAnchor

function tmpSetup(prefix = 'tt-claude-') {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const projects = join(root, 'projects', '-Users-x-proj');
  mkdirSync(projects, { recursive: true });
  return { projectsDir: join(root, 'projects'), sessionDir: projects, statePath: join(root, 'state.json') };
}

function usageLine({ ts, id, req, inp = 0, out = 0, cc = 0, cr = 0 }) {
  return JSON.stringify({
    type: 'assistant',
    timestamp: ts,
    requestId: req,
    message: { id, model: 'claude-test', usage: {
      input_tokens: inp, output_tokens: out,
      cache_creation_input_tokens: cc, cache_read_input_tokens: cr,
    } },
  });
}

// ------------------------------------------------------------- pure math ---

test('weightedTokens applies the price-ratio weights', () => {
  const u = { input_tokens: 100, output_tokens: 1000, cache_creation_input_tokens: 800, cache_read_input_tokens: 10000 };
  assert.equal(weightedTokens(u), 100 + 5000 + 1000 + 1000);
  assert.equal(weightedTokens({ input_tokens: 7 }, { input: 2, output: 1, cacheCreation: 1, cacheRead: 1 }), 14);
});

test('window boundary: an event exactly 5h old is excluded from the 5h sum', () => {
  // now 12:30; boundary event 07:30 (its block 07:00-12:00 has lapsed);
  // recent event 12:10 starts the active block 12:00-17:00.
  const now = Date.parse('2026-07-01T12:30:00Z');
  const events = [[now - 5 * H, 1000], [now - 20 * 60_000, 2000]];
  const rows = computeReadings(events, { nowMs: now, capacity5h: 10_000, capacity7d: 10_000 });
  const five = rows.find((r) => r.bucketLabel === '5-hour window');
  const week = rows.find((r) => r.bucketLabel === 'weekly cap');
  assert.equal(five.used_percent, 20);              // 2000/10000, NOT 3000/10000
  assert.equal(five.raw.weighted_tokens, 2000);
  assert.equal(five.resets_at, '2026-07-01T17:00:00.000Z');
  assert.equal(week.used_percent, 30);              // both events are in the week
});

test('calibration math: used_percent = round(weighted/capacity*100), clamped 0..100', () => {
  assert.equal(utilizationPercent(500, 1000), 50);
  assert.equal(utilizationPercent(946, 1000), 95);  // rounds
  assert.equal(utilizationPercent(5_000_000, 1000), 100); // clamps
  assert.equal(utilizationPercent(0, 1000), 0);
  assert.equal(utilizationPercent(10, 0), null);    // bad capacity -> no claim
  const rows = computeReadings([[NOW - H, 999_999_999]], { nowMs: NOW, capacity5h: 1000, capacity7d: 1000 });
  for (const r of rows) assert.equal(r.used_percent, 100);
});

test('no events / no recent activity -> no rows (not zero rows)', () => {
  assert.deepEqual(computeReadings([], { nowMs: NOW }), []);
  assert.deepEqual(computeReadings([[NOW - 8 * 24 * H, 5000]], { nowMs: NOW }), []);
});

test('lapsed 5h block is skipped but the weekly row survives', () => {
  const rows = computeReadings([[NOW - 6 * H, 1000]], { nowMs: NOW, capacity5h: 1000, capacity7d: 1000 });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].bucketLabel, 'weekly cap');
  assert.equal(rows[0].resets_at, new Date(ANCHOR).toISOString());
});

test('5h resets_at uses ccusage block semantics (floor first activity to the hour, +5h)', () => {
  const t0 = Date.parse('2026-07-01T09:30:00Z');
  const rows = computeReadings([[t0, 100], [NOW - H, 100]], { nowMs: NOW, capacity5h: 1000, capacity7d: 1000 });
  const five = rows.find((r) => r.bucketLabel === '5-hour window');
  assert.equal(five.resets_at, '2026-07-01T14:00:00.000Z'); // floor(09:30)=09:00 +5h
  assert.equal(floorToHour(t0), Date.parse('2026-07-01T09:00:00Z'));
  // activity after a block ends anchors a NEW block
  const b = currentBlock([[NOW - 20 * H, 1], [NOW - H, 1]], NOW);
  assert.equal(b.start, floorToHour(NOW - H));
});

test('weekly resets_at is the next occurrence of the anchor', () => {
  assert.equal(nextWeeklyReset(ANCHOR, NOW), ANCHOR); // anchor still ahead
  const later = Date.parse('2026-07-04T12:00:00Z');
  assert.equal(nextWeeklyReset(ANCHOR, later), Date.parse('2026-07-10T08:00:00Z'));
  assert.equal(nextWeeklyReset(ANCHOR, ANCHOR), ANCHOR + 7 * 24 * H); // strictly future
});

test('measured_at is the newest event timestamp used, never now()', () => {
  const tNew = NOW - 17 * 60_000;
  const rows = computeReadings([[NOW - 2 * H, 10], [tNew, 10]], { nowMs: NOW, capacity5h: 1000, capacity7d: 1000 });
  for (const r of rows) {
    assert.equal(r.measured_at, new Date(tNew).toISOString());
    assert.equal(r.tool, 'claude-code');
    assert.equal(r.via, 'local_file');
    assert.equal(r.confidence, 'reconstructed');
  }
});

test('parseUsageLine rejects non-assistant / malformed / no-timestamp lines', () => {
  assert.equal(parseUsageLine('garbage'), null);
  assert.equal(parseUsageLine('{"type":"user","message":{"usage":{}}}'), null);
  assert.equal(parseUsageLine(usageLine({ ts: 'nope', id: 'm', req: 'r', out: 1 })), null);
  const ok = parseUsageLine(usageLine({ ts: '2026-07-01T11:00:00.000Z', id: 'm1', req: 'r1', out: 5 }));
  assert.equal(ok.key, 'm1:r1');
  assert.equal(ok.tsMs, Date.parse('2026-07-01T11:00:00Z'));
});

// ------------------------------------------------------------ end-to-end ---

test('fixture: reconstructs both windows, deduping repeated message id + requestId', async () => {
  const { projectsDir, sessionDir, statePath } = tmpSetup();
  copyFileSync(USAGE_FIXTURE, join(sessionDir, 'aaaa-session.jsonl'));
  // weighted: msg_a 100+5*1000=5100 (its duplicate line deduped), msg_b 800*1.25+10000*0.1=2000
  const rows = await readClaudeReadings({
    projectsDir, statePath, now: NOW,
    config: { capacity5h: 71_000, capacity7d: 142_000 },
  });
  assert.equal(rows.length, 2);
  const five = rows.find((r) => r.bucketLabel === '5-hour window');
  const week = rows.find((r) => r.bucketLabel === 'weekly cap');
  assert.equal(five.raw.weighted_tokens, 7100);
  assert.equal(five.used_percent, 10);
  assert.equal(week.used_percent, 5);
  assert.equal(five.resets_at, '2026-07-01T15:00:00.000Z'); // floor(10:15)=10:00 +5h
  assert.equal(week.resets_at, '2026-07-03T08:00:00.000Z');
  assert.equal(five.measured_at, '2026-07-01T11:30:00.000Z');
  const st = JSON.parse(readFileSync(statePath, 'utf8'));
  assert.equal(st.claude.events.length, 2);
});

test('malformed lines are skipped; the one valid line still counts', async () => {
  const { projectsDir, sessionDir, statePath } = tmpSetup();
  copyFileSync(MALFORMED_FIXTURE, join(sessionDir, 'bbbb-session.jsonl'));
  const rows = await readClaudeReadings({
    projectsDir, statePath, now: NOW, config: { capacity5h: 2200, capacity7d: 2200 },
  });
  const five = rows.find((r) => r.bucketLabel === '5-hour window');
  assert.equal(five.raw.weighted_tokens, 200 + 5 * 400); // only msg_synth_ok
  assert.equal(five.used_percent, 100);
});

test('tail cursor: second run reads only appended lines; unchanged run reads nothing', async () => {
  const { projectsDir, sessionDir, statePath } = tmpSetup();
  const file = join(sessionDir, 'cccc-session.jsonl');
  writeFileSync(file, [
    usageLine({ ts: '2026-07-01T10:00:00.000Z', id: 'm1', req: 'r1', out: 100 }),
    usageLine({ ts: '2026-07-01T10:05:00.000Z', id: 'm2', req: 'r2', out: 100 }),
  ].join('\n') + '\n');
  const cfg = { capacity5h: 2000, capacity7d: 2000 };

  await readClaudeReadings({ projectsDir, statePath, now: NOW, config: cfg });
  let st = JSON.parse(readFileSync(statePath, 'utf8'));
  const offset1 = st.claude.files[file].offset;
  assert.equal(st.claude.events.length, 2);
  assert.equal(offset1, readFileSync(file).length); // cursor at EOF

  // append: a duplicate of m2 (must dedup across the run boundary) + one new event
  appendFileSync(file, [
    usageLine({ ts: '2026-07-01T10:05:05.000Z', id: 'm2', req: 'r2', out: 100 }),
    usageLine({ ts: '2026-07-01T11:00:00.000Z', id: 'm3', req: 'r3', out: 100 }),
  ].join('\n') + '\n');
  const rows2 = await readClaudeReadings({ projectsDir, statePath, now: NOW, config: cfg });
  st = JSON.parse(readFileSync(statePath, 'utf8'));
  assert.equal(st.claude.events.length, 3); // m1, m2, m3 — appended dup did not double-count
  assert.ok(st.claude.files[file].offset > offset1);
  const five2 = rows2.find((r) => r.bucketLabel === '5-hour window');
  assert.equal(five2.raw.weighted_tokens, 1500);
  assert.equal(five2.measured_at, '2026-07-01T11:00:00.000Z');

  // third run, nothing appended: state is stable
  const rows3 = await readClaudeReadings({ projectsDir, statePath, now: NOW, config: cfg });
  const st3 = JSON.parse(readFileSync(statePath, 'utf8'));
  assert.deepEqual(st3.claude, st.claude);
  assert.deepEqual(rows3, rows2);
});

test('first sighting of a large file reads only a capped tail (never the whole file)', async () => {
  const { projectsDir, sessionDir, statePath } = tmpSetup();
  const file = join(sessionDir, 'dddd-session.jsonl');
  const old = usageLine({ ts: '2026-07-01T09:00:00.000Z', id: 'm-old', req: 'r-old', out: 100 });
  const pad = JSON.stringify({ type: 'summary', summary: 'x'.repeat(512) });
  const recent = usageLine({ ts: '2026-07-01T11:00:00.000Z', id: 'm-new', req: 'r-new', out: 100 });
  writeFileSync(file, [old, pad, pad, pad, recent].join('\n') + '\n');
  const rows = await readClaudeReadings({
    projectsDir, statePath, now: NOW,
    config: { capacity5h: 1000, capacity7d: 1000, firstReadTailBytes: 1024 }, // < file size
  });
  const five = rows.find((r) => r.bucketLabel === '5-hour window');
  assert.equal(five.raw.weighted_tokens, 500); // only the in-tail event; m-old was beyond the cap
  const st = JSON.parse(readFileSync(statePath, 'utf8'));
  assert.equal(st.claude.files[file].offset, readFileSync(file).length);
});

test('events older than 7d are pruned from state; stale-only history emits no rows', async () => {
  const { projectsDir, sessionDir, statePath } = tmpSetup();
  writeFileSync(join(sessionDir, 'eeee-session.jsonl'),
    usageLine({ ts: '2026-06-20T10:00:00.000Z', id: 'm-stale', req: 'r', out: 100 }) + '\n');
  const rows = await readClaudeReadings({ projectsDir, statePath, now: NOW, config: {} });
  assert.deepEqual(rows, []);
  const st = JSON.parse(readFileSync(statePath, 'utf8'));
  assert.equal(st.claude.events.length, 0);
});

test('clean skip: missing projects dir or enabled=false -> []', async () => {
  assert.deepEqual(await readClaudeReadings({ projectsDir: '/nonexistent/tt-claude', now: NOW }), []);
  const { projectsDir, sessionDir, statePath } = tmpSetup();
  copyFileSync(USAGE_FIXTURE, join(sessionDir, 'ffff-session.jsonl'));
  assert.deepEqual(
    await readClaudeReadings({ projectsDir, statePath, now: NOW, config: { enabled: false } }), []);
});

test('reader preserves unrelated state sections (lastWritten survives)', async () => {
  const { projectsDir, sessionDir, statePath } = tmpSetup();
  writeFileSync(statePath, JSON.stringify({ lastWritten: { 'codex::weekly cap': { used_percent: 62 } } }));
  copyFileSync(USAGE_FIXTURE, join(sessionDir, 'gggg-session.jsonl'));
  await readClaudeReadings({ projectsDir, statePath, now: NOW, config: {} });
  const st = JSON.parse(readFileSync(statePath, 'utf8'));
  assert.equal(st.lastWritten['codex::weekly cap'].used_percent, 62);
  assert.ok(st.claude.events.length > 0);
});

// Smoke test against the real machine, when present (non-fatal, read-only state).
test('smoke: reads real ~/.claude/projects if available', async (t) => {
  const real = join(homedir(), '.claude', 'projects');
  if (!existsSync(real)) return t.skip('no local ~/.claude/projects');
  const statePath = join(mkdtempSync(join(tmpdir(), 'tt-claude-smoke-')), 'state.json');
  const rows = await readClaudeReadings({ projectsDir: real, statePath });
  for (const r of rows) {
    assert.ok(r.used_percent >= 0 && r.used_percent <= 100);
    assert.ok(['5-hour window', 'weekly cap'].includes(r.bucketLabel));
    assert.equal(r.confidence, 'reconstructed');
    assert.ok(Date.parse(r.measured_at) <= Date.now());
    assert.ok(Date.parse(r.resets_at) > Date.now()); // lapsed windows never emitted
  }
});
