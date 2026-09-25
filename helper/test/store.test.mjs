import { test } from 'node:test';
import assert from 'node:assert/strict';

test('uniformRows pads mixed-key rows to the union with nulls (PGRST102 guard)', async () => {
  const { uniformRows } = await import('../src/store.mjs');
  const rows = uniformRows([
    { bucket_id: 'a', used_percent: 42, via: 'local_file', confidence: 'measured', measured_at: 't1' },
    { bucket_id: 'b', used_percent: 27, via: 'local_file', confidence: 'reconstructed', measured_at: 't2', resets_at: 'r', raw: { x: 1 } },
  ]);
  const keys = rows.map((r) => Object.keys(r).sort().join(','));
  assert.equal(keys[0], keys[1]);
  assert.equal(rows[0].raw, null);
  assert.equal(rows[0].resets_at, null);
  assert.deepEqual(rows[1].raw, { x: 1 });
  assert.equal(rows[1].used_percent, 27);
});

// ---- the helper talks to this machine, and only this machine --------------

test('a config naming a remote host is refused, not quietly used', async () => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join, dirname, resolve } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  // Relative to THIS file, not the cwd: this suite runs both from the repo root
  // and from helper/ via `npm test`, and a cwd-relative path only works in one.
  const HELPER = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const dir = mkdtempSync(join(tmpdir(), 'tb-helper-'));
  writeFileSync(join(dir, 'local-config.json'), JSON.stringify({ url: 'https://example.supabase.co' }));
  let err = '';
  try {
    execFileSync(process.execPath, [join(HELPER, 'src', 'index.mjs'), '--once'], {
      env: { ...process.env, TOKENBURN_HELPER_CONFIG: join(dir, 'local-config.json'), TOKENBURN_HELPER_STATE: dir },
      encoding: 'utf8', stdio: 'pipe', timeout: 30000,
    });
  } catch (e) { err = String(e.stderr || e.stdout || e.message); }
  assert.match(err, /must be on this machine/,
    'a remote url must stop the helper, not send this machine\'s readings somewhere else');
});
