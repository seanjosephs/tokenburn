// app.js is an ES module the browser loads directly. `node --check` on a .js
// path parses it as CommonJS and misses template-literal faults inside htm
// markup (TT-087 shipped a dangling `:null}` that way); checking a .mjs copy
// parses it the way the browser does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";

for (const file of ["dashboard/src/app.js", "dashboard/src/compact.js", "dashboard/src/strip.js", "dashboard/src/derive.js", "dashboard/src/subs.js", "dashboard/src/catalog.js"]) {
  test(`${file} parses as an ES module`, () => {
    const dir = mkdtempSync(join(tmpdir(), "tokenburn-parse-"));
    try {
      const copy = join(dir, "check.mjs");
      copyFileSync(resolve(file), copy);
      assert.doesNotThrow(() => execFileSync(process.execPath, ["--check", copy], { stdio: "pipe" }));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}
