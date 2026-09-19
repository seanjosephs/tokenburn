import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jwtExp } from '../src/supabase.mjs';

function fakeJwt(payload) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.sig`;
}

test('jwtExp decodes the exp claim', () => {
  assert.equal(jwtExp(fakeJwt({ sub: 'u', exp: 1782960070 })), 1782960070);
});

test('jwtExp returns null when exp is missing or the token is garbage', () => {
  assert.equal(jwtExp(fakeJwt({ sub: 'u' })), null);
  assert.equal(jwtExp('not-a-jwt'), null);
  assert.equal(jwtExp(''), null);
  assert.equal(jwtExp(null), null);
});

test('uniformRows pads mixed-key rows to the union with nulls (PGRST102 guard)', async () => {
  const { uniformRows } = await import('../src/supabase.mjs');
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
