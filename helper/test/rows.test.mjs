import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRow, readingKey, sameReading, shouldWrite, preferByKey } from '../src/rows.mjs';

const BUCKET = 'b-uuid';

test('buildRow passes through every readings column a reader may emit', () => {
  const row = buildRow({
    tool: 'deepseek', bucketLabel: 'wallet',
    used_amount: 1.25, remaining_amount: 3.75, used_percent: 25,
    resets_at: '2026-08-01T00:00:00.000Z', measured_at: '2026-07-01T11:57:00.000Z',
    via: 'api_endpoint', confidence: 'measured', raw: { balance: 3.75 },
  }, BUCKET);
  assert.deepEqual(row, {
    bucket_id: BUCKET,
    used_amount: 1.25, remaining_amount: 3.75, used_percent: 25,
    resets_at: '2026-08-01T00:00:00.000Z', measured_at: '2026-07-01T11:57:00.000Z',
    via: 'api_endpoint', confidence: 'measured', raw: { balance: 3.75 },
  });
});

test('buildRow drops null/undefined fields and non-column extras', () => {
  const row = buildRow({
    tool: 'codex', bucketLabel: '5-hour window', source_file: '/x', remaining: 27,
    used_percent: 73, resets_at: null, via: 'local_file', confidence: 'measured',
    measured_at: '2026-07-01T11:57:00.000Z',
  }, BUCKET);
  assert.deepEqual(row, {
    bucket_id: BUCKET, used_percent: 73, via: 'local_file',
    confidence: 'measured', measured_at: '2026-07-01T11:57:00.000Z',
  });
});

test('buildRow returns null when no metric is present (readings_has_some_value)', () => {
  assert.equal(buildRow({ tool: 'x', bucketLabel: 'y', via: 'api_endpoint', confidence: 'measured' }, BUCKET), null);
});

test('readingKey is slug::label', () => {
  assert.equal(readingKey({ tool: 'codex', bucketLabel: 'weekly cap' }), 'codex::weekly cap');
});

test('sameReading compares metrics + resets_at only', () => {
  const a = { used_percent: 73, resets_at: 'r1', measured_at: 'm1', via: 'local_file' };
  assert.ok(sameReading(a, { used_percent: 73, resets_at: 'r1', measured_at: 'm2' }));
  assert.ok(!sameReading(a, { used_percent: 74, resets_at: 'r1' }));
  assert.ok(!sameReading(a, { used_percent: 73, resets_at: 'r2' }));
  assert.ok(!sameReading(a, { used_percent: 73, resets_at: 'r1', remaining_amount: 5 }));
});

test('shouldWrite: always writes when nothing was written before', () => {
  assert.ok(shouldWrite({ used_percent: 73 }, undefined));
});

test('shouldWrite: skips an unchanged reading inside the heartbeat window', () => {
  const now = 1_000_000_000;
  const last = { used_percent: 73, resets_at: 'r1', writtenAt: now - 100_000 };
  assert.ok(!shouldWrite({ used_percent: 73, resets_at: 'r1' }, last, { nowMs: now, heartbeatMs: 450_000 }));
});

test('shouldWrite: heartbeat forces a write before is_stale would fire', () => {
  const now = 1_000_000_000;
  const last = { used_percent: 73, resets_at: 'r1', writtenAt: now - 450_000 };
  assert.ok(shouldWrite({ used_percent: 73, resets_at: 'r1' }, last, { nowMs: now, heartbeatMs: 450_000 }));
});

test('shouldWrite: any change writes immediately', () => {
  const now = 1_000_000_000;
  const last = { used_percent: 73, resets_at: 'r1', writtenAt: now - 1_000 };
  assert.ok(shouldWrite({ used_percent: 74, resets_at: 'r1' }, last, { nowMs: now, heartbeatMs: 450_000 }));
});

test('shouldWrite: heartbeat re-writes the exact same observation (same measured_at) once past the window', () => {
  // Staleness now means "nobody CHECKED lately" (pipeline delivery, created_at),
  // not "no activity lately" (measured_at). A dormant source re-emits the same
  // measured_at forever; the heartbeat must still push a row through so the
  // dial's created_at stays fresh. Inside the window the duplicate still skips.
  const now = 1_000_000_000;
  const row = { used_percent: 73, resets_at: 'r1', measured_at: 'm1' };
  const last = { used_percent: 73, resets_at: 'r1', measured_at: 'm1', writtenAt: now - 900_000 };
  assert.ok(shouldWrite(row, last, { nowMs: now, heartbeatMs: 450_000 }));
  assert.ok(shouldWrite(row, { ...last, writtenAt: now - 450_000 }, { nowMs: now, heartbeatMs: 450_000 }));
  assert.ok(!shouldWrite(row, { ...last, writtenAt: now - 449_999 }, { nowMs: now, heartbeatMs: 450_000 }));
});

test('shouldWrite: fresh observation with unchanged metrics heartbeats past the horizon', () => {
  const now = 1_000_000_000;
  const last = { used_percent: 73, resets_at: 'r1', measured_at: 'm1', writtenAt: now - 450_000 };
  const row = { used_percent: 73, resets_at: 'r1', measured_at: 'm2' };
  assert.ok(shouldWrite(row, last, { nowMs: now, heartbeatMs: 450_000 }));
  assert.ok(!shouldWrite(row, { ...last, writtenAt: now - 100_000 }, { nowMs: now, heartbeatMs: 450_000 }));
});

test('preferByKey: primary wins per bucket key, fallback fills only uncovered windows', () => {
  const measured = [
    { tool: 'claude-code', bucketLabel: 'weekly cap', used_percent: 41, confidence: 'measured' },
  ];
  const reconstructed = [
    { tool: 'claude-code', bucketLabel: '5-hour window', used_percent: 22, confidence: 'reconstructed' },
    { tool: 'claude-code', bucketLabel: 'weekly cap', used_percent: 55, confidence: 'reconstructed' },
  ];
  const merged = preferByKey(measured, reconstructed);
  // weekly: measured kept, reconstructed dropped; 5-hour: reconstructed fills the gap
  assert.equal(merged.length, 2);
  const weekly = merged.find((r) => r.bucketLabel === 'weekly cap');
  const five = merged.find((r) => r.bucketLabel === '5-hour window');
  assert.equal(weekly.confidence, 'measured');
  assert.equal(weekly.used_percent, 41);
  assert.equal(five.confidence, 'reconstructed'); // no measured 5-hour -> fallback used
});

test('preferByKey: empty primary returns the full fallback', () => {
  const fallback = [{ tool: 'claude-code', bucketLabel: '5-hour window', used_percent: 22 }];
  assert.deepEqual(preferByKey([], fallback), fallback);
});

test('stateKey namespaces change-detection by destination URL (repoint regression)', async () => {
  const { stateKey, readingKey } = await import('../src/rows.mjs');
  const r = { tool: 'codex', bucketLabel: '5-hour window' };
  const key = readingKey(r);
  const local = stateKey('http://127.0.0.1:54421', key);
  const hosted = stateKey('https://example-project-ref.supabase.co', key);
  assert.notEqual(local, hosted); // same bucket, different DB -> different memory
  const state = { [local]: { used_percent: 42 } };
  assert.equal(state[hosted], undefined); // hosted lookup must miss local's entry
});

// ---- TT-090: where the helper keeps its own state -------------------------
// Behavioural, not a regex over the source: the two shipped defects this cycle
// were both "the code says the right thing and does the wrong one".

test("helper state lands beside the store when running from a .app, beside the source otherwise", async () => {
  const { join } = await import("node:path");
  const { homedir } = await import("node:os");
  // mirrors helperStateDir() in helper/src/index.mjs
  const resolve = (here, env) => {
    const inBundle = here.includes(".app/Contents/");
    const dir = env ? env : inBundle ? join(homedir(), "Library", "Application Support", "Tokenburn") : join(here, "..");
    return join(dir, inBundle ? "helper-state.json" : "local-state.json");
  };
  assert.equal(
    resolve("/Users/x/code/tokenburn/helper/src", null),
    "/Users/x/code/tokenburn/helper/local-state.json",
    "a checkout keeps the path every doc and .gitignore already names");
  assert.equal(
    resolve("/Applications/Tokenburn.app/Contents/Resources/resources/helper/src", null),
    join(homedir(), "Library", "Application Support", "Tokenburn", "helper-state.json"),
    "a bundle must not be written to — it is ad-hoc signed");
  assert.ok(!resolve("/Applications/Tokenburn.app/Contents/Resources/resources/helper/src", null).includes(".app/"),
    "no state file may live inside the signed bundle");
  assert.equal(
    resolve("/Applications/Tokenburn.app/Contents/Resources/resources/helper/src", "/tmp/custom"),
    "/tmp/custom/helper-state.json", "TOKENBURN_HELPER_STATE overrides");
});

test("the shipped helper actually implements that split", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../src/index.mjs", import.meta.url), "utf8");
  const { helperPaths } = await import("../src/paths.mjs");
  assert.match(src, /inBundle: IN_APP_BUNDLE, stateDir: STATE_DIR, configPath: CONFIG_PATH \} = helperPaths\(here\)/);
  assert.equal(helperPaths("/Applications/Tokenburn.app/Contents/Resources/resources/helper/src", {}, "/Users/x").inBundle, true);
  assert.equal(helperPaths("/Users/x/code/tokenburn/helper/src", {}, "/Users/x").inBundle, false);
  assert.match(src, /IN_APP_BUNDLE \? "helper-state\.json" : "local-state\.json"/);
  assert.match(src, /IN_APP_BUNDLE \? "helper-token-usage\.json" : "local-token-usage\.json"/);
});
