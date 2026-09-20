-- =============================================================================
-- token tool — seed: the SHARED preset catalog only (from mid-2026 readability
-- research). Idempotent: safe to run any number of times.
--
-- No personal data lives here. A genericized sample stack (run as YOUR user)
-- lives in supabase/examples/demo-stack.sql; your real stack belongs in a
-- gitignored supabase/seed.personal.sql if you want one for rebuilds.
-- =============================================================================

-- --- tool_catalog -----------------------------------------------------------
insert into tool_catalog (slug, provider, name, description, default_method, default_feasibility, docs_url) values
  ('claude-code',   'Anthropic', 'Claude Code',      'Claude Max 5h + weekly pool; true remaining from claude.ai message_limit SSE event (local JSONL fallback)', 'browser_extension', 'easy', 'https://platform.claude.com/docs/en/api/rate-limits'),
  ('chatgpt',       'OpenAI',    'ChatGPT',           'Web app; rolling message window',                       'browser_extension', 'scrape', null),
  ('google-flow',   'Google',    'Google Flow',       'Veo/Imagen credits; monthly, scrape-only counter',      'browser_extension', 'scrape', 'https://one.google.com/ai/activity?utm_source=flow&utm_medium=web&utm_campaign=flow_ai_credits_page&dm=1&g1_landing_page=0'),
  ('gemini-app',    'Google',    'Gemini',            'Compute-based 5h/weekly usage',                         'browser_extension', 'scrape', null),
  ('github-copilot','GitHub',    'GitHub Copilot',    'Monthly AI credits; readable if self-pay',              'api_endpoint',      'easy',   'https://docs.github.com/rest/billing'),
  ('cursor',        'Anysphere', 'Cursor',            'Monthly credit pool; local token + unofficial endpoint','api_endpoint',      'medium', null),
  ('heygen',        'HeyGen',    'HeyGen',            'One running credit balance; scrape-only (no usable API)', 'browser_extension', 'scrape', 'https://docs.heygen.com'),
  ('runway',        'Runway',    'Runway',            'Dev credit wallet via API',                             'api_endpoint',      'easy',   'https://docs.dev.runwayml.com'),
  ('kling-fal',     'fal.ai',    'Kling (via fal.ai)','USD wallet powering Kling calls',                       'api_endpoint',      'easy',   'https://fal.ai/docs'),
  ('agent-opus',    'Opus',      'Agent Opus',        'One running credit balance ("Recurring credits"); scrape-only', 'browser_extension', 'scrape', 'https://opus.pro/agent'),
  ('deepseek',      'DeepSeek',  'DeepSeek API',      'Prepaid balance endpoint',                              'api_endpoint',      'easy',   'https://api-docs.deepseek.com'),
  ('grok',          'xAI',       'Grok / xAI API',    'Prepaid balance via management API',                    'api_endpoint',      'easy',   'https://docs.x.ai'),
  ('perplexity-api','Perplexity','Perplexity API',    'Rate-limit headers; balance is dashboard-only',         'api_header',        'medium', 'https://docs.perplexity.ai'),
  ('mistral',       'Mistral',   'Mistral',           'Monthly usage via admin endpoint',                      'api_endpoint',      'medium', 'https://docs.mistral.ai')
on conflict (slug) do nothing;

-- --- catalog_bucket_templates ----------------------------------------------
-- default_low_balance_threshold: USD prepaid wallets default to a $5 warning
-- floor; credit wallets vary too much per plan to default (null).
insert into catalog_bucket_templates (catalog_id, label, kind, reset_kind, intent, feed_style, unit, default_allotment, default_low_balance_threshold, reset_interval, method, feasibility, source_locator, notes)
-- Claude Code: 5h + weekly rolling windows (reconstructed from local JSONL)
select id, '5-hour window', 'renewing_allotment'::bucket_kind, 'rolling'::reset_kind, 'maximize'::bucket_intent, 'snapshot'::feed_style, 'percent'::usage_unit, null::numeric, null::numeric, interval '5 hours', 'browser_extension'::ingest_method, 'easy'::feasibility, 'claude.ai completion stream: message_limit.windows.5h (utilization + resets_at)', 'confirmed 2026-07-01; CLI alt = anthropic-ratelimit-unified-5h-* headers; local JSONL fallback' from tool_catalog where slug='claude-code'
union all select id, 'weekly cap', 'renewing_allotment', 'rolling', 'maximize', 'snapshot', 'percent', null, null, interval '7 days', 'browser_extension', 'easy', 'claude.ai completion stream: message_limit.windows.7d (utilization + resets_at)', 'confirmed 2026-07-01' from tool_catalog where slug='claude-code'
union all select id, 'weekly cap · Fable', 'renewing_allotment', 'rolling', 'maximize', 'snapshot', 'percent', null, null, interval '7 days', 'browser_extension', 'easy', 'claude.ai usage panel (DOM text, Fable card)', 'Fable model weekly cap, distinct from the all-models weekly pool; confirmed 2026-07-05 (migration 14, TT-023)' from tool_catalog where slug='claude-code'
-- Codex limits (now mapped to ChatGPT): 5h + weekly, live used_percent + resets_at on disk (the star)
union all select id, 'weekly cap', 'renewing_allotment', 'rolling', 'maximize', 'snapshot', 'percent', 100, null, interval '7 days', 'local_file', 'easy', '~/.codex/sessions/**/rollout-*.jsonl', 'rate_limits.secondary' from tool_catalog where slug='chatgpt'
-- ChatGPT: rolling 3h message window (scrape/extension)
-- ChatGPT: usd overflow wallet, manual-fed (no chatgpt.com scrape) — migration 50, TT-078
union all select id, 'usage credits', 'prepaid_balance', 'none', 'conserve', 'snapshot', 'usd', null, null, null, 'manual', 'manual', 'Settings > Edit > Credits (no chatgpt.com scrape exists)', 'Overflow wallet: pay-as-you-go money drawn only once a plan cap is hit, never expiring. The balance you type is the reading; top-ups via Add Credits. Renders nowhere; its spend enters True Cost.' from tool_catalog where slug='chatgpt'
-- Google Flow: monthly credits, snapshot-fed from the remaining-credits counter the extension scrapes
union all select id, 'monthly credits', 'renewing_allotment', 'fixed', 'maximize', 'snapshot', 'credits', 1000, null, interval '1 mon', 'browser_extension', 'scrape', 'flow page remaining-credits counter (DOM text)', 'counter is ground truth (extension snapshot); click-events via transactions remain a possible supplement' from tool_catalog where slug='google-flow'
-- Gemini app: 5h compute window
union all select id, '5-hour window', 'renewing_allotment', 'rolling', 'maximize', 'snapshot', 'percent', null, null, interval '5 hours', 'browser_extension', 'scrape', 'gemini.google.com/usage (Settings > Usage Limits; also desktop app); DOM read/OCR', null from tool_catalog where slug='gemini-app'
union all select id, 'weekly cap', 'renewing_allotment', 'rolling', 'maximize', 'snapshot', 'percent', null, null, interval '7 days', 'browser_extension', 'scrape', 'gemini.google.com/usage (Settings > Usage Limits; also desktop app); DOM read/OCR', null from tool_catalog where slug='gemini-app'
-- GitHub Copilot: monthly AI credits (self-pay)
union all select id, 'monthly credits', 'renewing_allotment', 'fixed', 'maximize', 'snapshot', 'usd', 10, null, interval '1 mon', 'api_endpoint', 'easy', '/users/{u}/settings/billing/ai_credit/usage', 'PAT Plan:Read; only if self-pay' from tool_catalog where slug='github-copilot'
-- Cursor: monthly pool
union all select id, 'monthly credits', 'renewing_allotment', 'fixed', 'maximize', 'snapshot', 'usd', 20, null, interval '1 mon', 'api_endpoint', 'medium', 'api2.cursor.sh/auth/usage', 'unofficial; also state.vscdb token' from tool_catalog where slug='cursor'
-- HeyGen: ONE running credit balance (migration 45). HeyGen shows a monthly grant
-- and a rollover pool as a breakdown, but its headline — and the only figure the
-- content script can read — is the combined remaining total, so one bucket holds it.
union all select id, 'credits', 'prepaid_balance', 'none', 'conserve', 'snapshot', 'credits', null, null, null, 'browser_extension', 'scrape', 'app.heygen.com credits panel (DOM text: "N remaining" = monthly + rollover combined)', 'no usable API: /v3/users/me reports only the pay-as-you-go wallet (0 for subscribers) and /v2/user/remaining_quota is Legacy with a 2026-10-31 sunset' from tool_catalog where slug='heygen'
-- Runway: prepaid dev wallet
union all select id, 'API wallet', 'prepaid_balance', 'none', 'conserve', 'snapshot', 'credits', null, null, null, 'api_endpoint', 'easy', 'GET /v1/organization', 'dev wallet != consumer Pro pool' from tool_catalog where slug='runway'
-- Kling via fal.ai: USD wallet
union all select id, 'fal.ai balance', 'prepaid_balance', 'none', 'conserve', 'snapshot', 'usd', null, 5, null, 'api_endpoint', 'easy', 'GET /v1/account/billing?expand=credits', 'admin key' from tool_catalog where slug='kling-fal'
-- Agent Opus: one running balance, the figure Opus labels "Recurring credits"
union all select id, 'recurring credits', 'prepaid_balance', 'none', 'conserve', 'snapshot', 'credits', null, null, null, 'browser_extension', 'scrape', 'clip.opus.pro dashboard (DOM text: "Recurring credits N")', 'One running balance; the grant and renewal date depend on the plan, set them in Settings' from tool_catalog where slug='agent-opus'
-- DeepSeek: prepaid
union all select id, 'prepaid balance', 'prepaid_balance', 'none', 'conserve', 'snapshot', 'usd', null, 5, null, 'api_endpoint', 'easy', 'GET /user/balance', null from tool_catalog where slug='deepseek'
-- Grok/xAI: prepaid
union all select id, 'prepaid balance', 'prepaid_balance', 'none', 'conserve', 'snapshot', 'usd', null, 5, null, 'api_endpoint', 'easy', 'GET /v1/billing/.../prepaid/balance', 'management key' from tool_catalog where slug='grok'
-- Perplexity API: prepaid
union all select id, 'API balance', 'prepaid_balance', 'none', 'conserve', 'snapshot', 'usd', null, 5, null, 'api_header', 'medium', 'X-RateLimit-Remaining / console', 'balance is dashboard-only' from tool_catalog where slug='perplexity-api'
-- Mistral: monthly usage
union all select id, 'monthly usage', 'renewing_allotment', 'fixed', 'conserve', 'snapshot', 'usd', null, null, interval '1 mon', 'api_endpoint', 'medium', '/admin/usage', 'admin key' from tool_catalog where slug='mistral'
on conflict (catalog_id, label) do nothing;

-- TT-056 (migration 47): mark the templates whose pools can be topped up with
-- money. Fresh-store companion to migration 47 section 3 — migrations apply
-- before seed, so the migration's UPDATE hits empty tables and the flag would be
-- lost without this. Existing stores skip seed (sentinel) and are covered there.
update catalog_bucket_templates t set purchasable = true
  from tool_catalog c
 where t.catalog_id = c.id
   and ((c.slug = 'chatgpt' and t.label = 'usage credits')   -- migration 50
        or c.slug = 'heygen' or c.slug = 'agent-opus');

-- TT-090 (migration 57): Claude Code's templates are declared browser_extension
-- but the helper feeds them every five minutes, so they state their own cadence.
-- Fresh-store companion to migration 57, for the same reason as the one above.
-- Guarded on the column: a test that seeds a store stopped at an older migration
-- has no cadence_seconds yet, and the seed must still apply there.
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_name = 'catalog_bucket_templates' and column_name = 'cadence_seconds') then
    update catalog_bucket_templates t set cadence_seconds = 300
      from tool_catalog c
     where t.catalog_id = c.id and c.slug = 'claude-code';
  end if;
end $$;
