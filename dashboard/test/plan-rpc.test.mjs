import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const migration = resolve("supabase/migrations/20260701000034_update_subscription_plan.sql");
const triggerFix = resolve("supabase/migrations/20260701000035_subscription_period_trigger_path.sql");
const attachMigration = resolve("supabase/migrations/20260701000036_attach_subscription_to_tools.sql");

test("plan update RPC is owner-scoped and updates subscription plus linked tool plan", () => {
  const sql = readFileSync(migration, "utf8");
  assert.match(sql, /create or replace function public\.update_subscription_plan/i);
  assert.match(sql, /s\.user_id\s*=\s*auth\.uid\(\)/i);
  assert.match(sql, /update public\.subscriptions/i);
  assert.match(sql, /update public\.tools/i);
  assert.match(sql, /subscription_tools/i);
  assert.match(sql, /edit_intent/i);
  assert.match(sql, /grant execute on function public\.update_subscription_plan/i);
});

test("period trigger resolves its tables under the hardened RPC search path", () => {
  const sql = readFileSync(triggerFix, "utf8");
  assert.match(sql, /alter function public\.tokenburn_subscription_period_sync\(\)/i);
  assert.match(sql, /set search_path\s*=\s*public/i);
});

test("attach_subscription_to_tools RPC is owner-scoped, array-shaped, never calls instantiate_tool", () => {
  const sql = readFileSync(attachMigration, "utf8");
  assert.match(sql, /create or replace function public\.attach_subscription_to_tools/i);
  assert.match(sql, /p_tool_ids\s+uuid\[\]/i);
  assert.match(sql, /t\.user_id\s*=\s*auth\.uid\(\)/i);
  assert.match(sql, /insert into public\.subscriptions/i);
  assert.match(sql, /insert into public\.subscription_tools/i);
  assert.match(sql, /update public\.tools/i);
  // The doc comment discusses instantiate_tool by name (why this function
  // exists as its companion) — what must never happen is the function body
  // actually CALLING it (select/perform instantiate_tool(...)).
  assert.doesNotMatch(sql, /\b(select|perform)\s+(public\.)?instantiate_tool\s*\(/i);
  // Same story for "security definer": the doc comment explicitly says this
  // function does NOT use it, matching onboard_subscription/update_subscription_plan
  // — check the actual function declaration clause, not the prose explaining
  // its absence.
  const declStart = sql.indexOf("language plpgsql");
  const declClause = sql.slice(declStart, sql.indexOf("as $$", declStart));
  assert.doesNotMatch(declClause, /security definer/i);
  assert.match(sql, /grant execute on function public\.attach_subscription_to_tools/i);
});

// Migration 52 (TT-084): restate the plan after a downgrade or upgrade.
const restateMigration = resolve("supabase/migrations/20260701000052_restate_plan.sql");

test("migration 52 retires the 8-arg update_subscription_plan and adds p_effective_on", () => {
  const sql = readFileSync(restateMigration, "utf8");
  // PostgREST cannot pick between two overloads that both accept the 8-arg
  // call, so the old signature has to go, exactly as migration 34 declared it.
  assert.match(sql, /drop function if exists public\.update_subscription_plan\(uuid, text, text, date, billing_cadence, numeric, date, edit_intent\);/);
  assert.match(sql, /create or replace function public\.update_subscription_plan\(/);
  assert.match(sql, /p_effective_on date default null/);
  assert.match(sql, /edit_effective_on = p_effective_on/);
  assert.match(sql, /grant execute on function public\.update_subscription_plan\(uuid, text, text, date, billing_cadence, numeric, date, edit_intent, date\) to authenticated/);
});

test("migration 52 defines restate_subscription_plan and settle_pending_plan_changes, ledger only", () => {
  const sql = readFileSync(restateMigration, "utf8");
  assert.match(sql, /create or replace function public\.restate_subscription_plan\(/);
  assert.match(sql, /create or replace function public\.settle_pending_plan_changes\(\)/);
  assert.match(sql, /grant execute on function public\.restate_subscription_plan/);
  assert.match(sql, /grant execute on function public\.settle_pending_plan_changes/);
  // The body of restate_subscription_plan writes Tokenburn's ledger only: no
  // http, no net. call, nothing that could reach a provider.
  const start = sql.indexOf("create or replace function public.restate_subscription_plan(");
  const bodyStart = sql.indexOf("as $$", start);
  const bodyEnd = sql.indexOf("$$;", bodyStart);
  const body = sql.slice(bodyStart, bodyEnd);
  assert.ok(body.length > 0);
  assert.doesNotMatch(body, /\bhttp\b/i);
  assert.doesNotMatch(body, /\bnet\s*\.\s*\w+\s*\(/i);
  assert.match(body, /update public\.renewal_reviews/);
  assert.match(body, /set restated_at = now\(\)/);
});

test("migration 52 settles schedules after the anchor roll and exposes restated_at in renewal_queue", () => {
  const sql = readFileSync(restateMigration, "utf8");
  const gen = sql.indexOf("create or replace function generate_renewal_reviews()");
  assert.ok(gen > -1);
  const roll = sql.indexOf("perform roll_due_billing_anchors();", gen);
  const settle = sql.indexOf("perform settle_pending_plan_changes();", gen);
  assert.ok(roll > gen && settle > roll, "anchor roll first, then the settle");
  assert.match(sql, /drop view if exists renewal_queue;/);
  assert.match(sql, /create view renewal_queue with \(security_invoker = true\)/);
  assert.match(sql, /r\.notified_at,\s*(--[^\n]*\n\s*)*r\.restated_at\s*\nfrom renewal_reviews r/);
  assert.match(sql, /grant select on renewal_queue to authenticated/);
});

test("migration 52 redefines the period delete guard to allow the reactivation gap", () => {
  const sql = readFileSync(restateMigration, "utf8");
  assert.match(sql, /create or replace function tokenburn_keep_last_period\(\)/);
  assert.match(sql, /n\.reason <> 'reactivation'/);
  assert.match(sql, /refusing to delete the last period of subscription/);
  assert.match(sql, /refusing to delete this period of subscription % - it would leave a gap/);
  assert.doesNotMatch(sql, /create trigger subscription_periods_keep_last/, "the migration 39 binding is untouched");
});
