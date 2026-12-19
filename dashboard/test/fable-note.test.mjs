// TT-099: a window only the claude command-line tool can read (Claude's Fable
// weekly cap, via 'api_endpoint'), silent for over an hour, says so instead of
// "no current window". On 2026-10-01 the tool was signed out and Fable read
// nothing for two days with no word anywhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cliUnfedNote } from "../src/derive.js";

// Local wall-clock instants: the note prints a calendar day in the reader's own
// zone, and a fixed UTC string lands on Oct 2 at UTC+14.
const NOW = new Date(2026, 9, 3, 15, 0, 0).getTime();
const fable = (over) => ({ label: "weekly cap · Fable", via: "api_endpoint", reset_at: null, used_percent: null,
  measured_at: new Date(2026, 9, 1, 10, 31, 59).toISOString(), ...over });

test("a CLI-fed window silent for over an hour names the tool and the fix", () => {
  const n = cliUnfedNote(fable(), NOW);
  assert.equal(n.short, "not read since Oct 1");
  assert.match(n.long, /^Fable is read only through the claude command-line tool, which has not answered since Oct 1\./);
  assert.match(n.long, /claude auth login/);
});

test("a current, a recently read, or a differently fed window gets no note", () => {
  assert.equal(cliUnfedNote(fable({ reset_at: "2026-10-09T08:00:00Z", used_percent: "3.000" }), NOW), null);
  assert.equal(cliUnfedNote(fable({ measured_at: new Date(NOW - 30 * 60 * 1000).toISOString() }), NOW), null);
  // the 5-hour and weekly windows fall back to the local-file estimate
  assert.equal(cliUnfedNote(fable({ label: "weekly cap", via: "local_file" }), NOW), null);
  assert.equal(cliUnfedNote(fable({ via: "browser_extension" }), NOW), null);
  assert.equal(cliUnfedNote(fable({ measured_at: null }), NOW), null);
  assert.equal(cliUnfedNote(null, NOW), null);
});

test("Ultra's window bar shows it in place of 'no current window', with the fix under the bar", () => {
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  assert.match(app, /const unfed = cliUnfedNote\(bucket, \+now\);/);
  assert.match(app, /: unfed \? unfed\.short\s*: !bucket\.reset_at \? "no current window"/);
  assert.match(app, /<div class="ultra-availability-note">\$\{unfed\.long\}<\/div>/);
});
