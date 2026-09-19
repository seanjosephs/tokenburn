// Google Flow credits parser — driven by the synthetic HTML fixture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseFlowCredits } from '../src/lib/flow.js';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'fixtures', 'flow-credits.sample.html'), 'utf8');
const CAPTURED = Date.UTC(2026, 6, 2, 12, 0, 0); // 2026-07-02

test('fixture -> Google Flow credits (825), NOT the AI-credits decoy (0)', () => {
  const rows = parseFlowCredits(html, { capturedAt: CAPTURED });
  assert.equal(rows.length, 1);
  const [r] = rows;
  assert.equal(r.tool, 'google-flow');
  assert.equal(r.bucketLabel, 'monthly credits');
  assert.equal(r.remaining_amount, 825); // the Flow counter, never the AI-credits 0
  assert.equal(r.resets_at, '2026-07-21T12:00:00.000Z'); // "Refreshes on Jul 21"
  assert.equal(r.measured_at, new Date(CAPTURED).toISOString());
  assert.equal(r.via, 'browser_extension');
  assert.equal(r.confidence, 'scraped');
});

test('newline-separated innerText form (label / number on separate lines)', () => {
  const text = 'Google Flow credits\n825\nRefreshes on Jul 21\nAI credits\n0\nUsed when you’re out of Google Flow credits';
  const [r] = parseFlowCredits(text, { capturedAt: CAPTURED });
  assert.equal(r.remaining_amount, 825);
  assert.equal(r.resets_at, '2026-07-21T12:00:00.000Z');
});

test('comma thousands parse ("Google Flow credits 1,000")', () => {
  const [r] = parseFlowCredits('Google Flow credits 1,000 Refreshes on Aug 1', { capturedAt: CAPTURED });
  assert.equal(r.remaining_amount, 1000);
  assert.equal(r.resets_at, '2026-08-01T12:00:00.000Z');
});

test('refresh date already passed this year -> rolls to next year', () => {
  const [r] = parseFlowCredits('Google Flow credits 500 Refreshes on Jan 5', { capturedAt: CAPTURED });
  assert.equal(r.remaining_amount, 500);
  assert.equal(r.resets_at, '2027-01-05T12:00:00.000Z');
});

test('no resets label -> row without resets_at (server monthly anchor takes over)', () => {
  const [r] = parseFlowCredits('Google Flow credits 610', { capturedAt: CAPTURED });
  assert.equal(r.remaining_amount, 610);
  assert.equal(r.resets_at, undefined);
});

test('decoys and non-counter text -> no rows', () => {
  // The exact junk the v1 scraper captured (a dialog description) must yield nothing,
  // not a bogus 0.
  assert.deepEqual(
    parseFlowCredits('This Dialog will show you your current subscription status, credit count, Policy, Terms a Sign out button, and other helpful information.'),
    [],
  );
  assert.deepEqual(parseFlowCredits('AI credits 0 Used when you’re out of Google Flow credits'), []);
  assert.deepEqual(parseFlowCredits('Google Flow credits are included as part of your Google AI plan.'), []);
  assert.deepEqual(parseFlowCredits('Your projects — 12 projects'), []);
  assert.deepEqual(parseFlowCredits(''), []);
  assert.deepEqual(parseFlowCredits(null), []);
});
