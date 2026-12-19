import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { heygenRemainingCredits, readApiPollers } from "../src/readers/api-pollers.mjs";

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

test("perplexity key never triggers a paid chat/completions call", async () => {
  const { readApiPollers } = await import("../src/readers/api-pollers.mjs");
  let called = 0;
  const rows = await readApiPollers({
    config: { apiKeys: { perplexity: "pplx-test" } },
    fetch: async () => { called++; return { ok: true, headers: new Headers() }; },
  });
  assert.deepEqual(rows, []);
  assert.equal(called, 0);
});

test("github copilot PAT polls billing usage read-only", async () => {
  const { readApiPollers } = await import("../src/readers/api-pollers.mjs");
  let seenUrl = null;
  const rows = await readApiPollers({
    config: { apiKeys: { github: { user: "octocat", token: "ghp_test" } } },
    fetch: async (url) => {
      seenUrl = url;
      return { ok: true, json: async () => ({ total_cost: 4.25 }) };
    },
  });
  assert.equal(seenUrl, "https://api.github.com/users/octocat/settings/billing/ai_credit/usage");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].tool, "github-copilot");
  assert.equal(rows[0].used_amount, 4.25);
});

// ---------------------------------------------------------------------------
// Payload shapes for the six key-based pollers.
//
// Every fixture below is either "doc-derived, not live-verified" or "shape
// taken from the reader's own expectations, no first-party documentation
// found". None of them was captured from a real account. Values are fictional.
//
// How the documentation was read, 2026-12-18: the providers' documentation
// hosts were not reachable from the machine that wrote these tests, so each
// page was read through a web search restricted to the provider's own domain,
// which reports what the page says but is not the page. Runway is the
// exception: its shape comes from the response types in Runway's own published
// SDK, which are generated from its OpenAPI specification. A fixture is
// therefore a statement of what the documentation says, to be replaced by a
// captured payload the first time someone polls a real account.
//
// DeepSeek   fixtures/poller-deepseek.sample.json
//   doc-derived, not live-verified.
//   https://api-docs.deepseek.com/api/get-user-balance (fetched 2026-12-18)
//   GET /user/balance returns is_available (boolean) and balance_infos, an
//   array of { currency: "CNY" | "USD", total_balance, granted_balance,
//   topped_up_balance }, the three balances being STRINGS such as "110.00".
//
// Runway     fixtures/poller-runway.sample.json
//   doc-derived, not live-verified.
//   https://docs.dev.runwayml.com/api (fetched 2026-12-18), and the
//   OrganizationRetrieveResponse type in @runwayml/sdk 4.32.0 from npm (read
//   2026-12-18). GET /v1/organization on https://api.dev.runwayml.com returns
//   creditBalance (number of credits), tier and usage. The reader used to call
//   api.runwayml.com and read `credits`, a field that response does not have.
//
// fal.ai     fixtures/poller-fal.sample.json
//   doc-derived, not live-verified.
//   https://fal.ai/docs/platform-apis/v1/account/billing (fetched 2026-12-18)
//   GET /v1/account/billing?expand=credits returns username and, only when
//   expand names it, credits: { current_balance (number), currency }. The
//   reader used to read a top-level `balance`, which the page does not show.
//
// Mistral    fixtures/poller-mistral.sample.json
//   shape taken from the reader's own expectations, no first-party
//   documentation found for the field it reads.
//   https://docs.mistral.ai/admin/admin-api/usage-metrics (fetched 2026-12-18)
//   does document GET /v1/admin/usage, but in prose: consumption broken down
//   by category (chat, completion, ocr, audio and others), a period
//   (start_date, end_date) and a currency, sent with an x-api-key header. It
//   names no total_cost, and the reader sends Authorization: Bearer. The field
//   level schema could not be read, so nothing is invented here: see the todo.
//
// Grok / xAI fixtures/poller-grok.sample.json
//   shape taken from the reader's own expectations, no first-party
//   documentation found for api.x.ai/v1/billing/prepaid/balance.
//            fixtures/poller-grok-management.sample.json
//   doc-derived, not live-verified, and partial (only the fields the page was
//   reported to show).
//   https://docs.x.ai/developers/rest-api-reference/management/billing
//   (fetched 2026-12-18). The documented endpoint is a different one:
//   GET https://management-api.x.ai/v1/billing/teams/{team_id}/prepaid/balance
//   with a management key, returning changes[] and total: { val }, val being a
//   STRING of USD cents whose sign the page does not explain. See the todo.
//
// Cursor     fixtures/poller-cursor.sample.json
//   shape taken from the reader's own expectations, no first-party
//   documentation found. api2.cursor.sh/auth/usage is unofficial. Third-party
//   write-ups describe a different body ("gpt-4": { numRequests,
//   maxRequestUsage }, startOfMonth) with no monthly_usage in it. See the todo.
// ---------------------------------------------------------------------------

const fixture = (name) => JSON.parse(readFileSync(
  new URL(`./fixtures/poller-${name}.sample.json`, import.meta.url), "utf8"));
const ok = (body) => ({ ok: true, status: 200, json: async () => body });

// One poll with a single key set and a canned response for it.
async function pollWith(keyName, respond) {
  const secret = `secret-${keyName}-value`;
  const lines = [];
  const calls = [];
  const rows = await readApiPollers({
    config: { apiKeys: { [keyName]: secret } },
    log: (l) => lines.push(l),
    fetch: async (url, init) => { calls.push({ url, init }); return respond(); },
  });
  return { rows, lines, calls, secret };
}

const POLLERS = [
  {
    key: "deepseek", fixture: "deepseek",
    url: "https://api.deepseek.com/user/balance", auth: "Bearer ",
    tool: "deepseek", bucketLabel: "prepaid balance",
    amountField: "remaining_amount", amount: 12.34, reads: "total_balance",
    zero: (f) => ({ is_available: false, balance_infos: [{ ...f.balance_infos[0], total_balance: "0.00", granted_balance: "0.00", topped_up_balance: "0.00" }] }),
    unreadable: (f) => [
      { is_available: true, balance_infos: [{ currency: "USD", balance: "12.34" }] },
      { is_available: true },
      { balance_infos: [] },
      { is_available: true, balance_infos: [{ currency: "USD", total_balance: null }] },
      { is_available: true, balance_infos: [{ currency: "USD", total_balance: "" }] },
    ],
  },
  {
    key: "runway", fixture: "runway",
    url: "https://api.dev.runwayml.com/v1/organization", auth: "Bearer ",
    tool: "runway", bucketLabel: "API wallet",
    amountField: "remaining_amount", amount: 4321, reads: "creditBalance",
    zero: (f) => ({ ...f, creditBalance: 0 }),
    unreadable: (f) => [
      { credits: 4321, tier: f.tier, usage: f.usage },
      { ...f, creditBalance: null },
    ],
  },
  {
    key: "kling", fixture: "fal",
    url: "https://api.fal.ai/v1/account/billing?expand=credits", auth: "Key ",
    tool: "kling-fal", bucketLabel: "fal.ai balance",
    amountField: "remaining_amount", amount: 24.5, reads: "current_balance",
    zero: (f) => ({ ...f, credits: { ...f.credits, current_balance: 0 } }),
    unreadable: (f) => [
      { username: f.username, balance: 24.5 },
      { username: f.username },
      { username: f.username, credits: { currency: "USD" } },
      { username: f.username, credits: { current_balance: null, currency: "USD" } },
    ],
  },
  {
    key: "mistral", fixture: "mistral",
    url: "https://api.mistral.ai/v1/admin/usage", auth: "Bearer ",
    tool: "mistral", bucketLabel: "monthly usage",
    amountField: "used_amount", amount: 7.5, reads: "total_cost",
    zero: () => ({ total_cost: 0 }),
    unreadable: () => [{ totalCost: 7.5 }, { total_cost: null }, {}],
  },
  {
    key: "grok", fixture: "grok",
    url: "https://api.x.ai/v1/billing/prepaid/balance", auth: "Bearer ",
    tool: "grok", bucketLabel: "prepaid balance",
    amountField: "remaining_amount", amount: 17.25, reads: "balance",
    zero: () => ({ balance: 0 }),
    unreadable: () => [{ prepaid_balance: 17.25 }, { balance: null }, fixture("grok-management")],
  },
  {
    key: "cursor", fixture: "cursor",
    url: "https://api2.cursor.sh/auth/usage", auth: "Bearer ",
    tool: "cursor", bucketLabel: "monthly credits",
    amountField: "used_amount", amount: 6.4, reads: "monthly_usage",
    zero: () => ({ monthly_usage: 0 }),
    unreadable: () => [{ monthlyUsage: 6.4 }, { monthly_usage: null }, {}],
  },
];

for (const p of POLLERS) {
  const other = p.amountField === "remaining_amount" ? "used_amount" : "remaining_amount";

  test(`${p.key}: the sample payload becomes one measured ${p.amountField} reading`, async () => {
    const body = fixture(p.fixture);
    const { rows, lines, calls, secret } = await pollWith(p.key, () => ok(body));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, p.url);
    assert.equal(calls[0].init.headers.Authorization, p.auth + secret);
    assert.equal(rows.length, 1);
    const [row] = rows;
    assert.equal(row.tool, p.tool);
    assert.equal(row.bucketLabel, p.bucketLabel);
    assert.equal(row[p.amountField], p.amount);
    assert.ok(!(other in row), `it must not also carry ${other}`);
    assert.equal(row.confidence, "measured");
    assert.equal(row.via, "api_endpoint");
    assert.ok(!Number.isNaN(Date.parse(row.measured_at)), "measured_at is a timestamp");
    // The reply itself is not stored: it can name the account. Its key names are.
    assert.equal(row.raw.data, undefined);
    assert.deepEqual(row.raw.keys, Object.keys(body));
    assert.deepEqual(lines, [], "a good reading logs nothing");
  });

  test(`${p.key}: a zero balance is a real reading of 0`, async () => {
    const { rows, lines } = await pollWith(p.key, () => ok(p.zero(fixture(p.fixture))));
    assert.equal(rows.length, 1);
    assert.strictEqual(rows[0][p.amountField], 0);
    assert.equal(rows[0].confidence, "measured");
    assert.deepEqual(lines, []);
  });

  test(`${p.key}: a missing or renamed ${p.reads} writes no reading and says why`, async () => {
    for (const body of p.unreadable(fixture(p.fixture))) {
      const shape = JSON.stringify(body);
      const { rows, lines, secret } = await pollWith(p.key, () => ok(body));
      assert.deepEqual(rows, [], `no fabricated reading for ${shape}`);
      assert.equal(lines.length, 1, `one line of explanation for ${shape}`);
      assert.ok(lines[0].includes(new URL(p.url).hostname), "it names the provider");
      assert.ok(lines[0].includes(p.reads), "it names the field it could not read");
      assert.match(lines[0], /no reading/);
      assert.ok(!lines[0].includes(secret), "it never prints the key");
    }
  });

  test(`${p.key}: an HTTP 401 names apiKeys.${p.key} without printing the key`, async () => {
    const { rows, lines, secret } = await pollWith(p.key, () => ({ ok: false, status: 401 }));
    assert.deepEqual(rows, []);
    assert.equal(lines.length, 1);
    assert.ok(lines[0].includes(new URL(p.url).hostname), "it names the provider");
    assert.match(lines[0], /HTTP 401/);
    assert.ok(lines[0].includes(`apiKeys.${p.key}`), "it names the key to check");
    assert.ok(!lines.join(" ").includes(secret), "it never prints the key");
  });
}

test("runway: the request pins the documented API version", async () => {
  const { calls } = await pollWith("runway", () => ok(fixture("runway")));
  assert.equal(calls[0].init.headers["X-Runway-Version"], "2024-11-06");
});

// is_available says whether the balance is enough to make calls. It is not the
// balance, so it must not be able to turn a real number into a zero.
test("deepseek: is_available false still reports the balance the payload carries", async () => {
  const body = fixture("deepseek");
  body.is_available = false;
  body.balance_infos[0].total_balance = "0.42";
  const { rows } = await pollWith("deepseek", () => ok(body));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].remaining_amount, 0.42);
});

test("a body that is not JSON writes no reading and says why", async () => {
  const { rows, lines, secret } = await pollWith("deepseek", () => ({
    ok: true, status: 200, json: async () => { throw new SyntaxError("Unexpected token '<'"); },
  }));
  assert.deepEqual(rows, []);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /api\.deepseek\.com/);
  assert.match(lines[0], /no reading/);
  assert.ok(!lines[0].includes(secret));
});

test("a provider that cannot be reached writes no reading and says why", async () => {
  const { rows, lines, secret } = await pollWith("runway", () => { throw new Error("getaddrinfo ENOTFOUND"); });
  assert.deepEqual(rows, []);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /api\.dev\.runwayml\.com: getaddrinfo ENOTFOUND, so no reading/);
  assert.ok(!lines[0].includes(secret));
});

test("github copilot: a null total is not a reading of zero", async () => {
  const lines = [];
  const rows = await readApiPollers({
    config: { apiKeys: { github: { user: "octocat", token: "ghp_test" } } },
    log: (l) => lines.push(l),
    fetch: async () => ok({ total_cost: null }),
  });
  assert.deepEqual(rows, []);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /api\.github\.com/);
  assert.ok(!lines[0].includes("ghp_test"));
});

test("github copilot: an HTTP 401 names apiKeys.github without printing the token", async () => {
  const lines = [];
  const rows = await readApiPollers({
    config: { apiKeys: { github: { user: "octocat", token: "ghp_test" } } },
    log: (l) => lines.push(l),
    fetch: async () => ({ ok: false, status: 401 }),
  });
  assert.deepEqual(rows, []);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /api\.github\.com: HTTP 401/);
  assert.ok(lines[0].includes("apiKeys.github"));
  assert.ok(!lines[0].includes("ghp_test"));
});

// --- known gaps, written down rather than guessed at ------------------------

test("deepseek: a CNY balance is not written to the dollar bucket as dollars", {
  todo: "The documentation's own example is a CNY account (total_balance \"110.00\"). "
    + "The bucket is declared in usd and the reader takes balance_infos[0] whatever its currency, "
    + "so a CNY account reads about seven times too full. Skip, convert or relabel is the owner's call.",
}, async () => {
  const body = { is_available: true, balance_infos: [{ currency: "CNY", total_balance: "110.00", granted_balance: "10.00", topped_up_balance: "100.00" }] };
  const { rows } = await pollWith("deepseek", () => ok(body));
  assert.ok(!rows.some((r) => r.remaining_amount === 110), "110 yuan must not be stored as 110 dollars");
});

test("grok: the balance is read from the documented Management API", {
  todo: "xAI documents GET management-api.x.ai/v1/billing/teams/{team_id}/prepaid/balance with a management key, "
    + "returning total.val as a string of USD cents. The reader calls an undocumented path on api.x.ai and reads `balance`. "
    + "Moving it needs a team id and a management key in local-config.json and a confirmed sign for total.val.",
}, async () => {
  const { rows, calls } = await pollWith("grok", () => ok(fixture("grok-management")));
  assert.equal(new URL(calls[0].url).hostname, "management-api.x.ai");
  assert.equal(rows.length, 1);
});

test("mistral: the request is the documented Admin API call", {
  todo: "Mistral documents GET /v1/admin/usage with an x-api-key header and a per-category breakdown plus start_date, end_date and currency. "
    + "The reader sends Authorization: Bearer and reads total_cost, which the documentation does not name. "
    + "Needs the response schema from the API reference, or one real payload, before the reader changes.",
}, async () => {
  const { calls, secret } = await pollWith("mistral", () => ok(fixture("mistral")));
  assert.equal(calls[0].init.headers["x-api-key"], secret);
});

test("cursor: the payload shape is pinned by a real capture", {
  todo: "api2.cursor.sh/auth/usage is unofficial and undocumented. Third-party write-ups show "
    + "{ \"gpt-4\": { numRequests, maxRequestUsage }, startOfMonth }, with no monthly_usage, so the reader may never produce a reading. "
    + "Needs one real payload.",
});

// GitHub documents this reply as { timePeriod, user, usageItems[] } (REST API
// description, version 2022-11-28). The reader looked for a top-level total
// that reply never has, so a correct key produced no reading at all. The
// fixture is built from that published shape; it has not been run against a
// live account.
test("github copilot: usage is the sum of usageItems[].grossAmount, in dollars", async () => {
  const { readApiPollers } = await import("../src/readers/api-pollers.mjs");
  const { readFileSync } = await import("node:fs");
  const body = JSON.parse(readFileSync(new URL("./fixtures/poller-github-copilot.sample.json", import.meta.url), "utf8"));
  const rows = await readApiPollers({
    config: { apiKeys: { github: { user: "octocat", token: "ghp_test" } } },
    fetch: async () => ({ ok: true, json: async () => body }),
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].tool, "github-copilot");
  assert.equal(rows[0].bucketLabel, "monthly credits");
  // 3.10 + 1.15 of the included allowance used; nothing billed on top.
  assert.equal(rows[0].used_amount, 4.25);
  // The login is not stored with the reading.
  assert.ok(!JSON.stringify(rows[0]).includes("octocat"));
});

test("github copilot: a month with no usage items is a real zero; items with no amounts are not", async () => {
  const { readApiPollers } = await import("../src/readers/api-pollers.mjs");
  const run = async (body) => {
    const lines = [];
    const rows = await readApiPollers({
      config: { apiKeys: { github: { user: "octocat", token: "ghp_test" } } },
      fetch: async () => ({ ok: true, json: async () => body }), log: (l) => lines.push(l),
    });
    return { rows, lines };
  };
  const empty = await run({ timePeriod: { year: 2026, month: 12 }, user: "octocat", usageItems: [] });
  assert.equal(empty.rows.length, 1);
  assert.equal(empty.rows[0].used_amount, 0);
  const odd = await run({ usageItems: [{ model: "x" }] });
  assert.equal(odd.rows.length, 0);
  assert.match(odd.lines[0], /no numeric usageItems\[\]\.grossAmount/);
});
