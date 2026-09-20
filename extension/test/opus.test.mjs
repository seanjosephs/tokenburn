import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOpusCredits, OPUS_TOOL, OPUS_BUCKET_LABEL } from '../src/lib/opus.js';

test('reads the figure Opus labels "Recurring credits" into the pool of the same name', () => {
  const [row] = parseOpusCredits('Plan\nMax\nRecurring credits\n1,530\nUpgrade', { capturedAt: 0 });
  assert.equal(row.tool, OPUS_TOOL);
  assert.equal(row.bucketLabel, 'recurring credits');
  assert.equal(OPUS_BUCKET_LABEL, 'recurring credits');
  assert.equal(row.remaining_amount, 1530);
  assert.equal(row.confidence, 'scraped');
});

test('no credits figure on the page means no reading, not a zero', () => {
  assert.deepEqual(parseOpusCredits('Welcome back'), []);
  assert.deepEqual(parseOpusCredits(''), []);
});
