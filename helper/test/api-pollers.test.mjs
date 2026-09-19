import test from "node:test";
import assert from "node:assert/strict";
import { heygenRemainingCredits } from "../src/readers/api-pollers.mjs";

test("heygenRemainingCredits: subscription credits use the documented remaining fields", () => {
  assert.equal(heygenRemainingCredits({
    data: {
      billing_type: "subscription",
      subscription: {
        credits: {
          premium_credits: { remaining: 72 },
          add_on_credits: { remaining: 8 },
        },
      },
    },
  }), 80);
});

test("heygenRemainingCredits: API wallet balance is accepted", () => {
  assert.equal(heygenRemainingCredits({
    data: {
      billing_type: "wallet",
      wallet: { currency: "usd", remaining_balance: 42.5 },
    },
  }), 42.5);
});

test("heygenRemainingCredits: legacy numeric premium credits still parse", () => {
  assert.equal(heygenRemainingCredits({
    data: {
      subscription: {
        credits: { premium_credits: 19 },
      },
    },
  }), 19);
});

// The reason HeyGen is not polled. This is the VERBATIM shape GET /v3/users/me
// returned for Sean's live account on 2026-08-11 — a wallet-billing account
// with an empty pay-as-you-go balance and NO `subscription` key. The tests
// above use HeyGen's documented shapes; this one uses the observed one.
//
// The parser is correct: 0 really is the wallet balance. The bug was feeding
// that number to the credits dial as 'measured' while the actual subscription
// pool held 1,719 (600 monthly + 1,119 grandfathered rollover), which v3 does
// not report at all. If this test ever starts failing because v3 grew a
// subscription field, that is the signal the poller can be reconnected.
test("heygenRemainingCredits: live v3 wallet-only payload yields 0 — why the poller is disabled", () => {
  assert.equal(heygenRemainingCredits({
    data: {
      billing_type: "wallet",
      wallet: { auto_reload: { enabled: false }, currency: "usd", remaining_balance: 0 },
    },
  }), 0);
});

test("a rejected key says so in the log, names the provider, and never prints the key", async () => {
  const { readApiPollers } = await import("../src/readers/api-pollers.mjs");
  const lines = [];
  const rows = await readApiPollers({
    config: { apiKeys: { deepseek: "sk-secret-value" } },
    log: (l) => lines.push(l),
    fetch: async () => ({ ok: false, status: 401 }),
  });
  assert.deepEqual(rows, []);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /api\.deepseek\.com: HTTP 401/);
  assert.ok(!lines.join(" ").includes("sk-secret-value"));
});

test("no apiKeys means no calls at all", async () => {
  const { readApiPollers } = await import("../src/readers/api-pollers.mjs");
  let called = 0;
  const rows = await readApiPollers({ config: {}, fetch: async () => { called++; return { ok: false, status: 500 }; } });
  assert.deepEqual(rows, []);
  assert.equal(called, 0);
});
