// Reading -> readings-row mapping + change detection.
// Browser-side port of helper/src/rows.mjs — keep the two in sync by hand
// (both are tiny on purpose). Pure, zero deps, no chrome.* — node --test safe.

const METRICS = ['used_amount', 'remaining_amount', 'used_percent'];
const COLUMNS = [...METRICS, 'resets_at', 'via', 'confidence', 'measured_at', 'raw'];

// Build an insert row for the readings table; null when the reading carries
// no metric at all (would violate readings_has_some_value).
export function buildRow(reading, bucketId) {
  const row = { bucket_id: bucketId };
  for (const f of COLUMNS) {
    if (reading[f] !== undefined && reading[f] !== null) row[f] = reading[f];
  }
  return METRICS.some((f) => f in row) ? row : null;
}

// "slug::label" — the bucketMap addressing key.
export function readingKey(reading) {
  return `${reading.tool}::${reading.bucketLabel}`;
}

// Duplicate = same observable state (metrics + resets_at); measured_at/via ignored.
export function sameReading(a, b) {
  return METRICS.every((f) => (a?.[f] ?? null) === (b?.[f] ?? null))
    && (a?.resets_at ?? null) === (b?.resets_at ?? null);
}

// Skip unchanged readings, but heartbeat: force one through when the last
// write is older than ~half the staleness horizon (views flag is_stale at
// 3x cadence = 900s for the 300s default). Identical measured_at does NOT
// suppress the heartbeat — a re-delivery of the same observation is the
// "checked, still current" signal that keeps a dial un-stale while the user
// sits on an unchanged page (staleness = nobody checked, not nothing changed;
// mirrors helper/src/rows.mjs after the pipeline-staleness fix).
export function shouldWrite(row, last, { nowMs = Date.now(), heartbeatMs = 450_000 } = {}) {
  if (!last || !sameReading(row, last)) return true;
  return nowMs - (last.writtenAt ?? 0) >= heartbeatMs;
}
