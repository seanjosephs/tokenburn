// Tiny persistent helper state (last written reading per bucket) so
// single-shot LaunchAgent runs stay idempotent across processes.
// Lives next to local-config.json; gitignored, no secrets.

import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';

export function loadState(path) {
  if (!existsSync(path)) return { lastWritten: {} };
  try {
    const s = JSON.parse(readFileSync(path, 'utf8'));
    return { lastWritten: {}, ...s };
  } catch {
    return { lastWritten: {} }; // corrupt state = start over; worst case one duplicate write
  }
}

// Write-temp-then-rename: the LaunchAgent, the app's refresh kick, and a manual
// run can all be alive at once, and a plain writeFileSync truncate-then-write
// lets a concurrent reader see a HALF-WRITTEN file (parse fail -> state reset
// -> duplicate writes / lost heartbeat clocks). rename() is atomic on APFS.
export function saveState(path, state) {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 1) + '\n');
  renameSync(tmp, path);
}
