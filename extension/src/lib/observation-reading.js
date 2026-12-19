// A tracked observation -> the readings row it is written as.
//
// Browser-side port of readingFromObservation in helper/src/observe.mjs. The
// extension folder is copied out on install and cannot import from helper/, so
// the function lives twice; extension/test/observation-reading.test.mjs runs
// both on the same inputs and fails if they ever answer differently.
//
// Pure, zero deps, no chrome.*: node --test safe.

/**
 * @param {{path:string, kind:string, value:object}} obs  as read from the page this time
 * @param {string} bucketId  the bucket it is bound to
 * @param {object} opts
 * @param {string} opts.measuredAt  ISO stamp for this read
 * @param {string} [opts.source]    the observation's source name ('page: <host>')
 * @returns {object|null} null when what the page showed this time cannot be
 *   written: a ceiling is not a reading, and a number can be absent.
 */
export function readingFromObservation(obs, bucketId, { measuredAt, source = '' } = {}) {
  if (!obs || !bucketId) return null;
  const v = obs.value || {};
  const page = String(source).startsWith('page:');
  const row = {
    bucket_id: bucketId,
    measured_at: measuredAt,
    via: page ? 'browser_extension' : 'api_endpoint',
    confidence: page ? 'scraped' : 'measured',
    raw: { observed: obs.path },
  };
  if (obs.kind === 'window') {
    if (typeof v.percent !== 'number') return null;
    row.used_percent = v.percent;
    row.resets_at = v.resets_at ?? null;
    return orderRow(row);
  }
  if (obs.kind === 'balance' || obs.kind === 'count') {
    if (typeof v.amount !== 'number' || v.role === 'limit') return null;
    if (v.role === 'used') row.used_amount = v.amount;
    else row.remaining_amount = v.amount;
    return row;
  }
  return null;
}

// Key order only, so a row reads the way the readings table is laid out.
function orderRow({ bucket_id, used_percent, resets_at, measured_at, via, confidence, raw }) {
  return { bucket_id, used_percent, resets_at, measured_at, via, confidence, raw };
}
