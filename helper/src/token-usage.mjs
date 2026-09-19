import { readFileSync } from "node:fs";

const VALID_GRANULARITY = new Set(["day", "overview", "model_snapshot"]);

function asTokenCount(value, field) {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || n < 0) throw new Error(`invalid ${field}: ${value}`);
  return Math.round(n);
}

export function normalizeTokenUsageRows(input) {
  const rows = Array.isArray(input) ? input : input?.rows;
  if (!Array.isArray(rows)) throw new Error("token usage file must be an array or { rows: [...] }");
  return rows.map((row, idx) => {
    if (!row || typeof row !== "object") throw new Error(`row ${idx + 1}: expected object`);
    const tool_slug = String(row.tool_slug || "").trim();
    const day = String(row.day || "").trim();
    const granularity = String(row.granularity || "day").trim();
    const source = String(row.source || "manual").trim();
    const model = String(row.model || "all").trim();
    if (!tool_slug) throw new Error(`row ${idx + 1}: missing tool_slug`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(`row ${idx + 1}: day must be YYYY-MM-DD`);
    if (!VALID_GRANULARITY.has(granularity)) throw new Error(`row ${idx + 1}: invalid granularity ${granularity}`);
    if (!source) throw new Error(`row ${idx + 1}: missing source`);
    const input_tokens = asTokenCount(row.input_tokens, `row ${idx + 1} input_tokens`);
    const output_tokens = asTokenCount(row.output_tokens, `row ${idx + 1} output_tokens`);
    const total_tokens = asTokenCount(row.total_tokens ?? input_tokens + output_tokens, `row ${idx + 1} total_tokens`);
    const metadata = row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
      ? row.metadata
      : {};
    return {
      tool_slug,
      day,
      granularity,
      model,
      input_tokens,
      output_tokens,
      total_tokens,
      source,
      notes: row.notes == null ? null : String(row.notes),
      metadata,
    };
  });
}

export function loadTokenUsageFile(path) {
  return normalizeTokenUsageRows(JSON.parse(readFileSync(path, "utf8")));
}
