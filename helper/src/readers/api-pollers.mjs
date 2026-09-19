export async function readApiPollers({ config, log = () => {}, fetch: doFetch = globalThis.fetch }) {
  const rows = [];
  if (!config || !config.apiKeys) return rows;
  // A rejected key used to produce nothing at all: no row, no line in the log.
  // Every poller below goes through this, so a failure names the provider and
  // the status. The key itself is never logged.
  const fetch = async (url, init) => {
    const host = new URL(url).hostname;
    try {
      const res = await doFetch(url, init);
      if (!res.ok) log(`api ${host}: HTTP ${res.status}, so no reading. Check that key in local-config.json.`);
      return res;
    } catch (e) {
      log(`api ${host}: ${e.message}, so no reading.`);
      throw e;
    }
  };
  const keys = config.apiKeys;
  const now = new Date().toISOString();

  // 1. DeepSeek
  if (keys.deepseek) {
    try {
      const res = await fetch("https://api.deepseek.com/user/balance", {
        headers: { "Authorization": `Bearer ${keys.deepseek}`, "Accept": "application/json" }
      });
      if (res.ok) {
        const data = await res.json();
        const remaining = data.is_available && data.balance_infos && data.balance_infos.length > 0 
          ? parseFloat(data.balance_infos[0].total_balance) : 0;
        rows.push({
          tool: "deepseek",
          bucketLabel: "prepaid balance",
          remaining_amount: remaining,
          measured_at: now,
          via: "api_endpoint",
          confidence: "measured",
          raw: { endpoint: "/user/balance", data }
        });
      }
    } catch (e) {}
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
    try {
      const res = await fetch("https://api.runwayml.com/v1/organization", {
        headers: { "Authorization": `Bearer ${keys.runway}`, "Accept": "application/json", "X-Runway-Version": "2024-11-06" }
      });
      if (res.ok) {
        const data = await res.json();
        const credits = data.credits || 0; 
        rows.push({
          tool: "runway",
          bucketLabel: "API wallet",
          remaining_amount: credits,
          measured_at: now,
          via: "api_endpoint",
          confidence: "measured",
          raw: { endpoint: "/v1/organization", data }
        });
      }
    } catch (e) {}
  }

  // 4. Mistral
  if (keys.mistral) {
    try {
      const res = await fetch("https://api.mistral.ai/v1/admin/usage", {
        headers: { "Authorization": `Bearer ${keys.mistral}`, "Accept": "application/json" }
      });
      if (res.ok) {
        const data = await res.json();
        const cost = data.total_cost || 0;
        rows.push({
          tool: "mistral",
          bucketLabel: "monthly usage",
          used_amount: cost,
          measured_at: now,
          via: "api_endpoint",
          confidence: "measured",
          raw: { endpoint: "/v1/admin/usage", data }
        });
      }
    } catch (e) {}
  }
  
  // 5. Grok (xAI)
  if (keys.grok) {
    try {
      const res = await fetch("https://api.x.ai/v1/billing/prepaid/balance", {
        headers: { "Authorization": `Bearer ${keys.grok}`, "Accept": "application/json" }
      });
      if (res.ok) {
        const data = await res.json();
        const bal = data.balance || 0;
        rows.push({
          tool: "grok",
          bucketLabel: "prepaid balance",
          remaining_amount: bal,
          measured_at: now,
          via: "api_endpoint",
          confidence: "measured",
          raw: { endpoint: "/v1/billing/prepaid/balance", data }
        });
      }
    } catch (e) {}
  }
  
  // 6. Kling / fal.ai
  if (keys.kling) {
    try {
      const res = await fetch("https://api.fal.ai/v1/account/billing?expand=credits", {
        headers: { "Authorization": `Key ${keys.kling}`, "Accept": "application/json" }
      });
      if (res.ok) {
        const data = await res.json();
        const bal = data.balance || 0;
        rows.push({
          tool: "kling-fal",
          bucketLabel: "fal.ai balance",
          remaining_amount: bal,
          measured_at: now,
          via: "api_endpoint",
          confidence: "measured",
          raw: { endpoint: "/v1/account/billing", data }
        });
      }
    } catch (e) {}
  }
  
  // 7. Cursor
  if (keys.cursor) {
    try {
      const res = await fetch("https://api2.cursor.sh/auth/usage", {
        headers: { "Authorization": `Bearer ${keys.cursor}`, "Accept": "application/json" }
      });
      if (res.ok) {
        const data = await res.json();
        const uses = data.monthly_usage || 0;
        rows.push({
          tool: "cursor",
          bucketLabel: "monthly credits",
          used_amount: uses,
          measured_at: now,
          via: "api_endpoint",
          confidence: "measured",
          raw: { endpoint: "/auth/usage", data }
        });
      }
    } catch (e) {}
  }
  
  // 8. Perplexity
  if (keys.perplexity) {
    try {
      const res = await fetch("https://api.perplexity.ai/chat/completions", {
        method: "POST",
        headers: { "Authorization": `Bearer ${keys.perplexity}`, "Accept": "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ model: "llama-3.1-sonar-small-128k-online", messages: [{role:"user",content:"hi"}] })
      });
      const remaining = res.headers.get("x-ratelimit-remaining-requests");
      if (remaining != null) {
        rows.push({
          tool: "perplexity-api",
          bucketLabel: "API balance",
          remaining_amount: parseFloat(remaining),
          measured_at: now,
          via: "api_header",
          confidence: "measured"
        });
      }
    } catch (e) {}
  }

  return rows;
}

function numberOrNull(value) {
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
