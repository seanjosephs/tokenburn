// format.js — popup/options display helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fmtReading, fmtBalance, timeAgo, resetsIn } from '../src/lib/format.js';

test('fmtReading shows what is LEFT, not what is used', () => {
  assert.equal(fmtReading({ used_percent: 6 }), '94% left');
  assert.equal(fmtReading({ used_percent: 16 }), '84% left');
  assert.equal(fmtReading({ used_percent: 0 }), '100% left');
  assert.equal(fmtReading({ used_percent: 100 }), '0% left');
  assert.equal(fmtReading({ remaining_amount: 850 }), '850 left');
  assert.equal(fmtReading({ used_amount: 1240 }), '1240 used');
  assert.equal(fmtReading({}), '—');
  assert.equal(fmtReading(null), '—');
});

test('fmtBalance drops trailing SQL decimals and formats commas/USD', () => {
  assert.equal(fmtBalance('4106.0000', 'credits'), '4,106 credits');
  assert.equal(fmtBalance(25050, 'credits'), '25,050 credits');
  assert.equal(fmtBalance('88.87', 'usd'), '$88.87');
  assert.equal(fmtBalance('12.00', 'usd'), '$12');
  assert.equal(fmtBalance(null, 'credits'), '—');
});

test('timeAgo buckets', () => {
  const now = 10_000_000_000;
  assert.equal(timeAgo(now - 10_000, now), 'just now');
  assert.equal(timeAgo(now - 2 * 60_000, now), '2m ago');
  assert.equal(timeAgo(now - 3 * 3_600_000, now), '3h ago');
  assert.equal(timeAgo(now - 5 * 86_400_000, now), '5d ago');
  assert.equal(timeAgo(null, now), 'never');
});

test('resetsIn: future counts down, past/absent -> null', () => {
  const now = Date.UTC(2026, 6, 2, 12, 0, 0);
  assert.equal(resetsIn(new Date(now + 14 * 60_000).toISOString(), now), 'resets in 14m');
  assert.equal(resetsIn(new Date(now + (2 * 60 + 14) * 60_000).toISOString(), now), 'resets in 2h 14m');
  assert.equal(resetsIn(new Date(now - 60_000).toISOString(), now), null);
  assert.equal(resetsIn(null, now), null);
});
