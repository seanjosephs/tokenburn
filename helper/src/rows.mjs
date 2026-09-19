// Reading -> readings-row mapping + change detection. Pure, zero deps.
// A reader may emit any of the metric columns; this replaces the old
// hardcoded used_percent row builder so API-key pollers can report
// remaining_amount / used_amount without touching the pipeline.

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

// Merge two reader outputs preferring `primary` per bucket key: keep every
// primary row, and add a fallback row only for a key primary didn't cover.
// Used to let the measured Claude statusLine reader outrank the reconstructed
// JSONL reader per-window — the reconstruction only fills a window the
// statusLine hasn't refreshed (e.g. a lapsed 5-hour block while idle).
export function preferByKey(primary, fallback) {
  const covered = new Set(primary.map(readingKey));
  return [...primary, ...fallback.filter((r) => !covered.has(readingKey(r)))];
}

// Change-detection state key, namespaced by destination URL: repointing the
// helper at a different Supabase must never inherit another DB's
// "unchanged" memory (a fresh DB would silently receive nothing).
export function stateKey(url, key) {
  return `${url}|${key}`;
}

// Duplicate = same observable state (metrics + resets_at); measured_at/via ignored.
export function sameReading(a, b) {
  return METRICS.every((f) => (a?.[f] ?? null) === (b?.[f] ?? null))
    && (a?.resets_at ?? null) === (b?.resets_at ?? null);
}

// Skip unchanged readings, but heartbeat: force one through when the last
// WRITTEN row is older than ~half the staleness horizon (views flag is_stale
// at 3x cadence = 900s for the 300s default). Wall-clock time since the last
// write is the ONLY trigger — measured_at sameness is deliberately ignored.
// Since migration 11, is_stale keys on the latest row's created_at (when the
// pipeline last DELIVERED), so a duplicate row carrying the same old
// measured_at is real information: "checked again, still current". A dormant
// source (identical measured_at forever) must keep heartbeating or its dial
// goes falsely stale.
export function shouldWrite(row, last, { nowMs = Date.now(), heartbeatMs = 450_000 } = {}) {
  if (!last || !sameReading(row, last)) return true;
  return nowMs - (last.writtenAt ?? 0) >= heartbeatMs;
}
