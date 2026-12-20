// apiKeys entry -> the catalog slug its reply belongs to, the name the reply
// is recorded under, and the field the poller already writes as a reading.
// observe.mjs lists everything else the reply carries.
const OBSERVED = {
  deepseek: { tool: "deepseek", mapped: ["balance_infos[0].total_balance"] },
  runway: { tool: "runway", mapped: ["creditBalance"] },
  mistral: { tool: "mistral", mapped: ["total_cost"] },
  grok: { tool: "grok", mapped: ["balance"] },
  kling: { tool: "kling-fal", mapped: ["credits.current_balance"] },
  cursor: { tool: "cursor", mapped: ["monthly_usage"] },
  github: { tool: "github-copilot", mapped: ["total_cost", "used_amount", "netAmount", "usageItems"] },
};

// apiKeys entry name -> the catalog slug it feeds. discover.mjs reads this, so
// "which key feeds which tool" is stated once.
export const API_KEY_TOOLS = Object.fromEntries(Object.entries(OBSERVED).map(([key, o]) => [key, o.tool]));

export async function readApiPollers({ config, log = () => {}, fetch: doFetch = globalThis.fetch, observe = null }) {
  const rows = [];
  if (!config || !config.apiKeys) return rows;
  // A rejected key used to produce nothing at all: no row, no line in the log.
  // Every poller below goes through this, so a failure names the provider, the
  // status and which entry of apiKeys to look at (the host does not always say:
  // the kling key goes to fal.ai). The key itself is never logged. It returns
  // the parsed body, or null once it has said why there is none, and that
  // includes a body that is not JSON, which used to vanish without a line.
  const get = async (keyName, url, headers) => {
    const host = new URL(url).hostname;
    try {
      const res = await doFetch(url, { headers });
      if (!res.ok) {
        log(`api ${host}: HTTP ${res.status}, so no reading. Check apiKeys.${keyName} in local-config.json.`);
        return null;
      }
      const data = await res.json();
      if (data && typeof data === "object") {
        const o = OBSERVED[keyName];
        if (observe && o) observe({ tool: o.tool, source: host, payload: data, mapped: o.mapped });
        return data;
      }
      log(`api ${host}: the response was not a JSON object, so no reading.`);
    } catch (e) {
      log(`api ${host}: ${e.message}, so no reading.`);
    }
    return null;
  };
  // A response that arrived but does not carry the number is not a balance of
  // zero. These pollers used to write `field || 0` as a measured reading, so a
  // renamed field showed a confident empty dial. Now it writes nothing and says
  // which field was missing and what came instead (names only, never values).
  const unreadable = (url, field, data) => {
    const got = Object.keys(data).join(", ") || "nothing";
    log(`api ${new URL(url).hostname}: the response has no numeric ${field} (it has: ${got}), so no reading.`);
  };
  const keys = config.apiKeys;
  const now = new Date().toISOString();
  // `raw` beside a reading holds the endpoint and the reply's top-level key
  // names, never the reply: a reply can name the account (fal sends a username,
  // GitHub the login). What else the reply carries goes through observe.mjs,
  // which drops identifiers.

  // 1. DeepSeek
  if (keys.deepseek) {
    const url = "https://api.deepseek.com/user/balance";
    const data = await get("deepseek", url, { "Authorization": `Bearer ${keys.deepseek}`, "Accept": "application/json" });
    if (data) {
      // total_balance is documented as a string ("110.00"). is_available only
      // says whether that is enough to make a call, so it does not decide the
      // number: it used to turn any balance into 0 when false or absent.
      const infos = Array.isArray(data.balance_infos) ? data.balance_infos : [];
      const info = infos.find((b) => !b?.currency || String(b.currency).toUpperCase() === "USD");
      if (infos.length > 0 && !info) {
        log(`api api.deepseek.com: balance is in ${infos[0].currency}, not USD, so no reading.`);
      } else {
        const remaining = numberOrNull(info?.total_balance);
        if (remaining == null) unreadable(url, "balance_infos[0].total_balance", data);
        else rows.push({
          tool: "deepseek",
          bucketLabel: "prepaid balance",
          remaining_amount: remaining,
          measured_at: now,
          via: "api_endpoint",
          confidence: "measured",
          raw: { endpoint: "/user/balance", keys: Object.keys(data) }
        });
      }
    }
  }

  // 2. HeyGen — DELIBERATELY NOT POLLED (owner's call, 2026-08-11).
  //
  // This polled GET /v3/users/me and fed `heygenRemainingCredits` into the
  // 'monthly credits' bucket as confidence 'measured'. Tested live against
  // Sean's account, that is WRONG in a way that is worse than having no feed:
  //
  //   v3/users/me returns only { wallet: { currency: 'usd',
  //   remaining_balance: 0 } } and no `subscription` key at all. That wallet is
  //   the pay-as-you-go API balance — $0, never topped up. His 1,719
  //   SUBSCRIPTION credits (600 monthly + 1,119 grandfathered rollover) are a
  //   different pool entirely and v3 does not expose them.
  //
  // So the poller wrote a confident measured ZERO over a real balance. A dial
  // reading empty when it is three-quarters full is not a degraded signal, it
  // is a false one, and this project would rather show nothing than lie.
  //
  // The correct number does exist, on GET /v2/user/remaining_quota as
  // details.plan_credit (1719, exact match to the UI). It is not used because
  // HeyGen's own response declares that endpoint Legacy with sunset
  // 2026-10-31, and their stated migration target is the v3 endpoint that
  // does not carry the field. Wiring an 11-week feed was offered and declined:
  // HeyGen stays MANUAL until an endpoint exists that reports plan credits.
  //
  // `heygenRemainingCredits` is kept (and still tested) for the day one does.
  // Re-enabling this block against v3 without re-checking the payload shape
  // would reintroduce the zero.

  // 3. Runway
  if (keys.runway) {
    // The developer API lives on api.dev.runwayml.com (the default base URL of
    // Runway's own SDK) and reports the wallet as creditBalance. This used to
    // call api.runwayml.com and read `credits`, which that response never has.
    const url = "https://api.dev.runwayml.com/v1/organization";
    const data = await get("runway", url, { "Authorization": `Bearer ${keys.runway}`, "Accept": "application/json", "X-Runway-Version": "2024-11-06" });
    if (data) {
      const credits = numberOrNull(data.creditBalance);
      if (credits == null) unreadable(url, "creditBalance", data);
      else rows.push({
        tool: "runway",
        bucketLabel: "API wallet",
        remaining_amount: credits,
        measured_at: now,
        via: "api_endpoint",
        confidence: "measured",
        raw: { endpoint: "/v1/organization", keys: Object.keys(data) }
      });
    }
  }

  // 4. Mistral
  if (keys.mistral) {
    const url = "https://api.mistral.ai/v1/admin/usage";
    const data = await get("mistral", url, { "Authorization": `Bearer ${keys.mistral}`, "Accept": "application/json" });
    if (data) {
      const cost = numberOrNull(data.total_cost);
      if (cost == null) unreadable(url, "total_cost", data);
      else rows.push({
        tool: "mistral",
        bucketLabel: "monthly usage",
        used_amount: cost,
        measured_at: now,
        via: "api_endpoint",
        confidence: "measured",
        raw: { endpoint: "/v1/admin/usage", keys: Object.keys(data) }
      });
    }
  }
  
  // 5. Grok (xAI)
  if (keys.grok) {
    const url = "https://api.x.ai/v1/billing/prepaid/balance";
    const data = await get("grok", url, { "Authorization": `Bearer ${keys.grok}`, "Accept": "application/json" });
    if (data) {
      const bal = numberOrNull(data.balance);
      if (bal == null) unreadable(url, "balance", data);
      else rows.push({
        tool: "grok",
        bucketLabel: "prepaid balance",
        remaining_amount: bal,
        measured_at: now,
        via: "api_endpoint",
        confidence: "measured",
        raw: { endpoint: "/v1/billing/prepaid/balance", keys: Object.keys(data) }
      });
    }
  }
  
  // 6. Kling / fal.ai
  if (keys.kling) {
    const url = "https://api.fal.ai/v1/account/billing?expand=credits";
    const data = await get("kling", url, { "Authorization": `Key ${keys.kling}`, "Accept": "application/json" });
    if (data) {
      // fal documents the balance as credits.current_balance, present only
      // because the request asks for expand=credits. This used to read a
      // top-level `balance`, which the documented response does not have.
      const bal = numberOrNull(data.credits?.current_balance);
      if (bal == null) unreadable(url, "credits.current_balance", data);
      else rows.push({
        tool: "kling-fal",
        bucketLabel: "fal.ai balance",
        remaining_amount: bal,
        measured_at: now,
        via: "api_endpoint",
        confidence: "measured",
        raw: { endpoint: "/v1/account/billing", keys: Object.keys(data) }
      });
    }
  }
  
  // 7. Cursor
  if (keys.cursor) {
    const url = "https://api2.cursor.sh/auth/usage";
    const data = await get("cursor", url, { "Authorization": `Bearer ${keys.cursor}`, "Accept": "application/json" });
    if (data) {
      const uses = numberOrNull(data.monthly_usage);
      if (uses == null) unreadable(url, "monthly_usage", data);
      else rows.push({
        tool: "cursor",
        bucketLabel: "monthly credits",
        used_amount: uses,
        measured_at: now,
        via: "api_endpoint",
        confidence: "measured",
        raw: { endpoint: "/auth/usage", keys: Object.keys(data) }
      });
    }
  }
  
  // 8. GitHub Copilot (self-pay PAT with Plan:Read). Configured as
  //    apiKeys.github = { user: "<login>", token: "github_pat_..." }.
  if (keys.github && keys.github.user && keys.github.token) {
    const u = encodeURIComponent(String(keys.github.user).trim());
    const url = `https://api.github.com/users/${u}/settings/billing/ai_credit/usage`;
    const data = await get("github", url, {
      "Authorization": `Bearer ${keys.github.token}`,
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    });
    if (data) {
      // GitHub documents { timePeriod, user, usageItems[] }: one item per model,
      // each with grossAmount (dollars of AI credits consumed, before the plan's
      // included allowance is taken off) and netAmount (what is billed on top).
      // The pool is the included allowance, so what counts against it is the
      // gross figure. An empty list is a month with no usage: a real zero.
      // The older top-level totals are still read if a reply carries one.
      const items = Array.isArray(data.usageItems) ? data.usageItems : null;
      const gross = items ? items.map((i) => numberOrNull(i?.grossAmount)) : [];
      const used = items && gross.every((n) => n != null)
        ? Math.round(gross.reduce((a, b) => a + b, 0) * 10000) / 10000
        : numberOrNull(data.total_cost ?? data.used_amount ?? data.netAmount);
      if (used == null) unreadable(url, items ? "usageItems[].grossAmount" : "usageItems[], total_cost, used_amount or netAmount", data);
      else rows.push({
        tool: "github-copilot",
        bucketLabel: "monthly credits",
        used_amount: used,
        measured_at: now,
        via: "api_endpoint",
        confidence: "measured",
        // Not the whole reply: it names the account.
        raw: { endpoint: "/settings/billing/ai_credit/usage", timePeriod: data.timePeriod ?? null, items: items ? items.length : null },
      });
    }
  }

  // Perplexity API — DELIBERATELY NOT POLLED.
  // The old block sent a paid POST /chat/completions against a retired model
  // just to read x-ratelimit-remaining-requests, spending real usage in
  // violation of Tokenburn's read-only contract. Perplexity stays manual until
  // a read-only balance endpoint exists.

  return rows;
}

// A number, or a string that is one ("110.00"), and nothing else. Number()
// alone turns null, "" and false into 0, which is how a field a provider left
// empty would become a measured reading of zero.
function numberOrNull(value) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function heygenRemainingCredits(payload) {
  const data = payload?.data ?? {};
  const walletBalance = numberOrNull(data.wallet?.remaining_balance);
  if (walletBalance != null) return walletBalance;

  const premium = numberOrNull(data.subscription?.credits?.premium_credits?.remaining);
  const addOn = numberOrNull(data.subscription?.credits?.add_on_credits?.remaining);
  if (premium != null || addOn != null) return (premium ?? 0) + (addOn ?? 0);

  const legacyPremium = numberOrNull(data.subscription?.credits?.premium_credits);
  return legacyPremium;
}
