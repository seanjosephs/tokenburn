import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeTokenUsageRows } from "../src/token-usage.mjs";

test("normalizeTokenUsageRows: accepts daily totals and snapshot rows", () => {
  const rows = normalizeTokenUsageRows({
    rows: [
      { tool_slug: "codex", day: "2026-07-07", total_tokens: 59_100_000, source: "manual_codex_hover" },
      {
        tool_slug: "claude-code",
        day: "2026-07-07",
        granularity: "overview",
        model: "all",
        input_tokens: 21_469_700,
        output_tokens: 73_059_900,
        source: "manual_claude_screenshot",
      },
    ],
  });
  assert.deepEqual(rows[0], {
    tool_slug: "codex",
    day: "2026-07-07",
    granularity: "day",
    model: "all",
    input_tokens: 0,
    output_tokens: 0,
    total_tokens: 59_100_000,
    source: "manual_codex_hover",
    notes: null,
    metadata: {},
  });
  assert.equal(rows[1].total_tokens, 94_529_600);
});

test("normalizeTokenUsageRows: rejects invalid rows", () => {
  assert.throws(() => normalizeTokenUsageRows({ rows: [{ tool_slug: "", day: "2026-07-07" }] }), /missing tool_slug/);
  assert.throws(() => normalizeTokenUsageRows({ rows: [{ tool_slug: "codex", day: "07-07-2026" }] }), /YYYY-MM-DD/);
  assert.throws(() => normalizeTokenUsageRows({ rows: [{ tool_slug: "codex", day: "2026-07-07", granularity: "hour" }] }), /invalid granularity/);
});
