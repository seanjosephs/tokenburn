# Capture paths

Where each number on the dashboard comes from, for every tool in the catalog.

Tokenburn has 28 presets. Each preset has zero or more pools, and a pool is one number: a percent of a window used, a credit balance, a dollar balance, or minutes left. This page says, pool by pool, what reads it, from where, how often, what it needs from you, and where it shows on Ultra.

The same facts live as data in `release/verify/capture-matrix.mjs`. Two checks hold that file to the code:

```
node --test local/test/capture-paths.test.mjs
node release/verify/capture-e2e.mjs
```

The first proves every row against the real catalog, the real readers and the real placement code. The second starts a scratch store, runs the real helper against stand-in command-line tools, runs the extension's parsers, opens the dashboard in a browser and checks what is drawn. Neither touches a real account. If this page and those checks disagree, the checks are right and this page is out of date.

## The three ways a number arrives

**The helper.** A small program on your machine (`helper/src/index.mjs`). It asks command-line tools you already use for your plan's usage, and it asks a few provider APIs with a key you give it. Scheduled with `helper/schedule/install.sh`, it runs every 5 minutes. A helper pool reads stale after 15 minutes without a reading.

**The Chrome extension.** It reads a number off a usage page when you open that page while signed in. For Gemini and Google Flow it also opens the page itself once an hour, in a tab that closes after 20 seconds. For any other site, **Capture this page** in the extension popup reads the open tab on demand and sends candidate numbers to `Settings → Edit → Also reported`, where clicking **Track** binds one directly to a bucket by id with no code change. An extension pool reads stale after 3 hours without a reading.

**You.** A pool nothing can read is typed in Settings: open the tool, then Credits. A typed number does not go stale.

To see what the helper would write without writing anything:

```
cd helper && node src/index.mjs --dry-run
```

It prints one line per reading, such as `claude-code · weekly cap: 29% @ 2026-12-18T22:40:11.000Z (api_endpoint)`. A tool that is missing from the output was not read, and the log usually says why.

## Where a number shows on Ultra

- **Dial.** A ring on the tool's dial on the stage. A pool draws a ring when it is a window with a clock and a percent. A tool needs a plan (a price above zero, or a plan name other than "free") and must be active to get a dial.
- **Chip.** A small balance at the top right of the tool's dial.
- **Badge.** The reset count under the logo in the middle of the dial. It shows only while the count is above zero.
- **Rail.** A number in the column on the right.
- **Not shown.** Kept in Settings, on no Ultra surface.

One tool has one surface. Once a tool has a dial, its other pools show as a chip or a badge or not at all; they do not also sit on the rail.

The automatic layout holds six dials: Claude Code, ChatGPT and Gemini first, then the rest in alphabetical order. A seventh tool that could draw a dial goes to the rail with all its numbers. Edit layout lets you choose which tools take the stage, and then every one you place there is drawn.

## Summary

| Tool | Slug | Pools | Fed by | Shows as |
| --- | --- | --- | --- | --- |
| Agent Opus | `agent-opus` | recurring credits | extension | rail |
| Antigravity | `antigravity` | Gemini · 5-hour, Gemini · weekly, Partner models | helper | dial, three rings |
| ChatGPT | `chatgpt` | weekly cap, codex credits, reset credits | helper | dial, chip, badge |
| | | usage credits | typed | not shown |
| Claude Code | `claude-code` | 5-hour window, weekly cap, weekly cap · Fable, extra allowance | helper | dial with three rings, chip |
| | | reset credits | typed | badge |
| Claude Enterprise | `claude-enterprise` | 5-hour window, weekly cap, weekly cap · Fable, extra allowance | helper | dial with three rings, chip |
| | | reset credits | typed | badge |
| Cloudflare | `cloudflare` | none | nothing | nothing |
| Cursor | `cursor` | monthly credits | helper, with a key | rail |
| DeepSeek API | `deepseek` | prepaid balance | helper, with a key | rail |
| Descript | `descript` | media minutes | typed | rail, then a dial once its size is typed |
| | | AI credits, top-up AI credits, top-up media minutes | typed | rail, then not shown once the dial exists |
| ElevenLabs | `elevenlabs` | monthly credits, top-up credits | typed | rail |
| Gemini | `gemini-app` | 5-hour window, weekly cap | extension | dial, two rings |
| GitHub Copilot | `github-copilot` | monthly credits | helper, with a token | rail |
| Google Flow | `google-flow` | monthly credits | extension | chip on Antigravity's dial, or rail |
| Grok / xAI API | `grok` | prepaid balance | helper, with a key | rail |
| HeyGen | `heygen` | credits | extension | rail |
| Kling (via fal.ai) | `kling-fal` | fal.ai balance | helper, with a key | rail |
| Luma Dream Machine | `luma` | monthly credits, top-up credits | typed | rail |
| Midjourney | `midjourney` | fast minutes | typed | rail, then a dial once its size is typed |
| Mistral | `mistral` | monthly usage | helper, with a key | rail |
| OpusClip | `opusclip` | monthly minutes | typed | rail, then a dial once its size is typed |
| Perplexity API | `perplexity-api` | API balance | typed | rail |
| Recraft | `recraft` | daily credits, monthly credits, top-up credits | typed | rail |
| Replit | `replit` | monthly credits | typed | rail |
| Runway | `runway` | API wallet | helper, with a key | rail |
| Suno | `suno` | daily credits, monthly credits, top-up credits | typed | rail |
| Supabase | `supabase-platform` | monthly compute credit | typed | rail |
| v0 | `vercel-v0` | included monthly credits, purchased credits | typed | rail |
| Windsurf | `windsurf` | usage allowance | typed | dial, one ring |

Eleven presets have at least one pool the helper reads, four have one the extension reads, and twelve are typed throughout. Cloudflare has no pool at all.

## Tool by tool

### Read by the helper from a command-line tool

#### Claude Code (`claude-code`)

- **Read:** percent used and reset time for the 5-hour window, the weekly cap and the Fable weekly cap. Dollars left in the extra allowance, when the account has one.
- **From:** the `claude` command-line tool. The helper starts it and sends one `get_usage` control request. No message is sent to a model and nothing is charged.
- **How often:** every 5 minutes.
- **Needs:** the `claude` tool, signed in to a Claude plan (`claude auth login`).
- **Fills:** three rings on the Claude Code dial, and the extra allowance chip.
- **If the tool cannot answer:** the 5-hour window and the weekly cap fall back to `~/.claude/rate_limits.json` (written by the status line script, if you set it up) and then to an estimate from the local session logs. The Fable cap has no fallback.
- **Typed:** reset credits. The `claude` CLI's `get_usage` reply has no reset-credit field (**live-verified** on macOS, 2026-12-19: 100 fields for `claude-code`, 104 for `claude-enterprise`). Typed in Settings under Credits if you track one; it shows as the badge.
- **Prove it:** `cd helper && node src/index.mjs --dry-run` prints `claude-code · 5-hour window`, `claude-code · weekly cap` and `claude-code · weekly cap · Fable`.

#### Claude Enterprise (`claude-enterprise`)

- **Read:** the same pools as Claude Code, for a second Claude account.
- **From:** the same `claude` tool, run with `CLAUDE_CONFIG_DIR` pointed at the second login.
- **How often:** every 5 minutes.
- **Needs:** a second login in `~/.claude-enterprise`. Create it with `CLAUDE_CONFIG_DIR=~/.claude-enterprise claude auth login`. If that folder does not exist, this reader does nothing.
- **Fills:** three rings on the Claude Enterprise dial, and the extra allowance chip.
- **Typed:** reset credits, as for Claude Code.
- **Prove it:** the dry run prints `claude-enterprise · weekly cap` and its siblings.

#### ChatGPT (`chatgpt`)

- **Read:** percent used and reset time for the weekly cap. The Codex credit balance, when the account has credits. The number of usage resets available, with each one's expiry.
- **From:** the `codex` command-line tool. The helper starts `codex app-server` and sends one `account/rateLimits/read` request. No model turn runs.
- **How often:** every 5 minutes.
- **Needs:** the `codex` tool, signed in (`codex login`).
- **Fills:** one ring on the ChatGPT dial, the credits chip, and the reset badge.
- **If the tool cannot answer:** the weekly cap falls back to the newest rate-limit snapshot in the session logs under `~/.codex/sessions`.
- **Typed:** usage credits, a dollar wallet. Nothing reads it, and because ChatGPT has a dial it is not shown on Ultra.
- **Prove it:** the dry run prints `codex · weekly cap`, `codex · codex credits` and `codex · reset credits`. The helper files readings under `codex`; the store maps that name to ChatGPT.

#### Antigravity (`antigravity`)

- **Read:** percent used and reset time for the Gemini 5-hour pool, the Gemini weekly pool and the partner models weekly pool.
- **From:** `agy usage --json`.
- **How often:** every 5 minutes.
- **Needs:** the `agy` tool, signed in.
- **Fills:** three rings on the Antigravity dial.
- **Prove it:** the dry run prints `antigravity · Gemini · 5-hour`, `antigravity · Gemini · weekly` and `antigravity · Partner models`.

### Read by the helper from a provider API

Each of these needs a key in `helper/local-config.json` under `apiKeys`. The helper sends one read-only request per run, every 5 minutes. A reply without the expected field writes nothing and logs which field was missing. Each fills one number on the rail. The proof is the same for all of them: with the key in place, the dry run prints a line for the tool.

| Tool | Slug | Key | Request | Field read | Written as |
| --- | --- | --- | --- | --- | --- |
| Cursor | `cursor` | `apiKeys.cursor` | `GET https://api2.cursor.sh/auth/usage` | `monthly_usage` | dollars used |
| DeepSeek API | `deepseek` | `apiKeys.deepseek` | `GET https://api.deepseek.com/user/balance` | `balance_infos[0].total_balance` | dollars left |
| GitHub Copilot | `github-copilot` | `apiKeys.github` (`user` and `token`) | `GET https://api.github.com/users/{login}/settings/billing/ai_credit/usage` | the sum of `usageItems[].grossAmount` | dollars used |
| Grok / xAI API | `grok` | `apiKeys.grok` | `GET https://api.x.ai/v1/billing/prepaid/balance` | `balance` | dollars left |
| Kling (via fal.ai) | `kling-fal` | `apiKeys.kling` | `GET https://api.fal.ai/v1/account/billing?expand=credits` | `credits.current_balance` | dollars left |
| Mistral | `mistral` | `apiKeys.mistral` | `GET https://api.mistral.ai/v1/admin/usage` | `total_cost` | dollars used |
| Runway | `runway` | `apiKeys.runway` | `GET https://api.dev.runwayml.com/v1/organization` | `creditBalance` | credits left |

The rail prints what is left. For a pool written as dollars used, what is left is the pool's size minus the amount used, so the pool needs a size. Cursor and GitHub Copilot come with one from the catalog. Mistral does not; see the last section.

These request shapes are checked against committed sample replies, not against the providers. Whether each provider still answers in that shape is recorded under "What each provider exposes".

### Read by the Chrome extension

Each needs the Tokenburn extension installed in Chrome and a visit to the page while signed in. The proof is the same for all four: open the page, then look at Ultra.

#### Gemini (`gemini-app`)

- **Read:** percent used and reset time for the 5-hour window (the "Current usage" card) and the weekly cap (the "Weekly limit" card).
- **From:** the text of `gemini.google.com/usage`.
- **How often:** on every visit, and once an hour when the extension opens the page itself.
- **Fills:** two rings on the Gemini dial.

#### Google Flow (`google-flow`)

- **Read:** Google Flow credits left, and the refresh date.
- **From:** the text of `one.google.com/ai/activity` (the "Google Flow credits" counter). The same counter on `labs.google` is read too.
- **How often:** on every visit, and once an hour when the extension opens the page itself.
- **Fills:** a "flow" chip on Antigravity's dial while Antigravity is on the stage. Otherwise a number on the rail.

#### HeyGen (`heygen`)

- **Read:** credits remaining.
- **From:** the text of `app.heygen.com` (the "N remaining" headline).
- **How often:** on a visit only. The hourly wake does not open this page, so the number reads stale 3 hours after your last visit.
- **Fills:** a number on the rail.

#### Agent Opus (`agent-opus`)

- **Read:** recurring credits.
- **From:** the text of the `clip.opus.pro` dashboard (the "Recurring credits" figure).
- **How often:** on a visit only, as for HeyGen.
- **Fills:** a number on the rail.

### Typed in Settings

Nothing reads these. Type the number under Settings, the tool, Credits. The proof is the click itself: save a number, and Ultra shows it within 5 seconds.

| Tool | Slug | Pools | Shows as |
| --- | --- | --- | --- |
| Descript | `descript` | media minutes, AI credits, top-up AI credits, top-up media minutes | four numbers on the rail |
| ElevenLabs | `elevenlabs` | monthly credits, top-up credits | two numbers on the rail |
| Luma Dream Machine | `luma` | monthly credits, top-up credits | two numbers on the rail |
| Midjourney | `midjourney` | fast minutes | a number on the rail |
| OpusClip | `opusclip` | monthly minutes | a number on the rail |
| Perplexity API | `perplexity-api` | API balance | a number on the rail |
| Recraft | `recraft` | daily credits, monthly credits, top-up credits | three numbers on the rail |
| Replit | `replit` | monthly credits | a number on the rail |
| Suno | `suno` | daily credits, monthly credits, top-up credits | three numbers on the rail |
| Supabase | `supabase-platform` | monthly compute credit | a number on the rail |
| v0 | `vercel-v0` | included monthly credits, purchased credits | two numbers on the rail |
| Windsurf | `windsurf` | usage allowance | one ring on the Windsurf dial |

**Minutes pools become a dial once they have a size.** Descript's media minutes, Midjourney's fast minutes and OpusClip's monthly minutes are monthly allowances measured in minutes. Until you type the pool's size (how many minutes the plan gives), there is no percent to draw and the number sits on the rail. Once the size is typed, the tool draws a dial with one ring. For Descript, the other three pools then leave Ultra, because a tool with a dial has no rail entry.

**Perplexity API** has no balance endpoint that can be read without spending usage, so it is typed.

### No pools

#### Cloudflare (`cloudflare`)

The preset records the subscription and its price. It has no pool, so there is nothing to read and nothing to draw on Ultra.

## What the checks found that does not work yet

These are in the product today. Each is a check in `release/verify/capture-e2e.mjs` marked KNOWN, and it turns into a plain pass when the product is fixed.

- **Windsurf's ring stays empty.** Settings saves the typed percent as an amount left, and the store only works out a percent from a percent reading or from a pool size. The dial is drawn, with nothing on it.
- **Mistral shows a dash.** The reader writes dollars used, the pool has no size, so there is no "left" to print. Typing a size for the pool in Settings gives the rail a number.
- **A minutes pool with no size is captioned "stale" straight after you type it.** This goes away when the size is typed.
- **A dollar amount with cents runs into its caption on the rail.** The number is wider than its column.
- **Ultra does not scroll.** On a window wider than 1200px, anything that does not fit in one window height is cut off. With many tools on the rail, the lower ones cannot be seen.

## What each provider exposes

What each provider says about its own usage, as of research done in December 2026: where you can see it (a usage page, a command-line tool, an API), and which of these it reports: reset credits (a redeemable reset of a usage window), a credit or money balance, the renewal date, the plan, and the price. Every claim carries one tag. **live-verified** means a Tokenburn reader or test read it from a real account, and the code records that check. **provider docs** means the provider's own documentation or official SDK says so, but Tokenburn has not confirmed it against a real account. **unknown** means no first-party source was found, or the only source is a third party. Where the evidence for a claim is mixed, it carries the weaker tag. Providers change these pages often, so treat anything tagged **provider docs** as true when written, not as tested.

#### Agent Opus (`agent-opus`)

- **Where:** the dashboard at https://clip.opus.pro/dashboard shows a "Recurring credits" figure (**live-verified**). The subscription page shows balance and usage history (**provider docs**, https://help.opus.pro/agent-opus/article/ao-faq-credits-faq). There is no credits API; the API overview points to the dashboard (**provider docs**, https://help.opus.pro/api-reference/overview). No CLI was found (**unknown**).
- **Reports:** a credit balance, on the page. Reset credits, renewal date, plan and price: **unknown**.

#### Antigravity (`antigravity`)

- **Where:** `agy usage --json` (version 1.5.22 and later) reads quota without starting a session, returning `command.data.groups[].buckets[]` with `id`, `name`, `remaining_fraction`, `reset_time` and `window`, and filling `Gemini · 5-hour`, `Gemini · weekly` and `Partner models` (7-day window) (**live-verified** on macOS, 2026-12-19; docs at https://antigravity.google/docs/cli/commands/usage). It is not available when signed in with a Gemini API key (**provider docs**). No web usage page and no API were found (**unknown**).
- **Reports:** window reset times (**provider docs**). A `useG1Credits` setting lets the CLI draw on AI credits once quota runs out (**provider docs**, https://antigravity.google/docs/cli/credits), but no read of that AI-credit balance was found (**unknown**). Reset credits, renewal date, plan and price: **unknown**. Some users report the numbers lag until the CLI restarts (**unknown**, third-party reports only).

#### ChatGPT (`chatgpt`)

- **Where:** `codex app-server`, method `account/rateLimits/read`, returns window percent and reset time without a model turn (**live-verified**). In the Codex terminal app, `/usage` and `/status`; in ChatGPT, Settings > Usage shows the remaining allowance and reset times (**provider docs**, https://help.openai.com/en/articles/20001625-understanding-chatgpt-and-codex-shared-usage-limits). The exact page URL was not confirmed (**unknown**). No public REST endpoint for the consumer plan was found (**unknown**).
- **Changed:** ChatGPT and Codex now share one allowance, measured in five-hour and weekly windows (**provider docs**, same link).
- **Reports:** reset credits: the same reply carries `rateLimitResetCredits.availableCount` and, per credit, its `status` and `expiresAt` (**live-verified** on macOS, 2026-12-19; schema at https://github.com/openai/codex/tree/main/codex-rs/app-server-protocol/schema/typescript/v2). Resets are one-time, kept on the account until used or expired, and redeemed in Usage settings or with `/usage` > Redeem reset; a separate paid instant reset exists for Plus and Pro (**provider docs**, https://help.openai.com/en/articles/20001498-how-resets-work-in-codex). Tokenburn never calls `account/rateLimitResetCredit/consume`, which spends one. Credit balance: `rateLimits.credits.balance` (**live-verified** on macOS, 2026-12-19). Plan: `rateLimits.planType` in the same reply (**live-verified** on macOS, 2026-12-19), and `account/read` also returns it (**provider docs**). Price and renewal date are not in the schema; monthly plans renew on the calendar date of first subscription (**provider docs**, https://help.openai.com/en/articles/8156167-invoice-dates-for-chatgpt-and-api-billing).

#### Claude Code (`claude-code`)

- **Where:** the `claude` CLI's `get_usage` control request returns percent used and reset time for the 5-hour, 7-day and per-model weekly windows, with no model turn (**live-verified**). Interactive `/usage` shows plan usage bars and a usage-credits row (**provider docs**, https://code.claude.com/docs/en/costs). The status line JSON carries `rate_limits.five_hour` and `rate_limits.seven_day` with `resets_at`, on Pro, Max and Ultra only and only after the session's first API response (**provider docs**, https://code.claude.com/docs/en/statusline). The page https://claude.ai/settings/usage shows current session usage, the next weekly reset, and a Usage credits section with balance, this month's spend and the monthly spend limit (**provider docs**, https://support.claude.com/en/articles/11647753-understanding-usage-and-length-limits). No public API for a consumer plan's usage was found (**unknown**).
- **Reports:** a usage-credit balance, on the page (**provider docs**). Plans named in the docs: Pro, Max and Ultra (**provider docs**, https://code.claude.com/docs/en/costs). Reset credits: no field in live `claude get_usage` (**live-verified** on macOS, 2026-12-19, 100 fields) and none found in the provider's docs (**unknown**). Renewal date and price: page only, no API or CLI field found (**unknown**).

#### Claude Enterprise (`claude-enterprise`)

- **Where:** member usage at https://claude.ai/settings/usage, admin usage at https://claude.ai/admin-settings/usage, adoption dashboard at https://claude.ai/analytics/claude-code (**provider docs**, https://code.claude.com/docs/en/costs). The `claude` CLI with a second config folder gives the same windows as Claude Code. On Team and Enterprise, `/usage` shows the member's own usage-credit spend against any limit set for them (**provider docs**, same link).
- **API:** the Enterprise Analytics API (Enterprise plans only) reports per-user token usage and activity: `GET /v1/organizations/analytics/user_usage_report` and `GET /v1/organizations/analytics/users`, with a key that has the `read:analytics` scope, created by a Primary Owner (**provider docs**, https://platform.claude.com/docs/en/api/beta/organization/analytics/usage/list_by_user). It is spend reporting, not a seat's rate-limit window, and lags about four hours. Team plans get a spend-report CSV export only (**provider docs**).
- **Reports:** reset credits: no field in live `claude get_usage` (**live-verified** on macOS, 2026-12-19, 104 fields) and none found in docs (**unknown**). Plan, price and renewal date: admin pages only (**unknown**).

#### Cloudflare (`cloudflare`)

- **Where:** dashboard, Manage Account > Billing > Billable Usage (**provider docs**, https://developers.cloudflare.com/workers-ai/platform/pricing/). API at `https://api.cloudflare.com/client/v4` with a Bearer API token (**provider docs**, https://github.com/cloudflare/api-schemas):
  - `GET /accounts/{account_id}/subscriptions`: plan name, price, currency, frequency, and `current_period_end`, when the next bill is due.
  - `GET /accounts/{account_id}/billable-usage` (alpha): usage and cost for the current billing period.
  - `GET /accounts/{account_id}/billing/credits`: credit balance, original amount, percent consumed, `valid_to` and days remaining.
  - `GET /accounts/{account_id}/ai-gateway/billing/credit-balance`: AI Gateway balance in US cents.
- **Reports:** plan, price, renewal date, credit balance and credit expiry, all by API (**provider docs**). Which token permission is needed: **unknown**. Reset credits: none found (**unknown**). Workers AI includes 10,000 neurons a day, reset at 00:00 UTC (**provider docs**). Tokenburn reads none of this today.

#### Cursor (`cursor`)

- **Where:** https://cursor.com/dashboard, Usage tab (used, left, reset); the reset date is on the Spending tab (**provider docs**, https://cursor.com/help/models-and-usage/usage-limits). The CLI `agent` (formerly `cursor-agent`) has no usage command that was found (**unknown**). The Admin API at `https://api.cursor.com` (`POST /teams/spend`, `POST /teams/filtered-usage-events`, Basic auth) is for team admins only (**provider docs**, https://cursor.com/docs/account/teams/admin-api). No endpoint for an individual plan is documented (**unknown**).
- **Reader:** the reader calls `GET https://api2.cursor.sh/auth/usage` with a Bearer key and reads `monthly_usage`; the provider documents no such endpoint, and no other source for it was found (**unknown**).
- **Changed:** legacy plans have two monthly pools that reset with the billing cycle, with no rollover. Newer plans have a weekly pool for first-party models plus prepaid credit that expires 365 days after purchase (**provider docs**, usage-limits link above). Cursor's help centre now carries X Subscription content, and its usage-limits page sends X Subscription users to https://grok.com/dashboard/usage (**provider docs**). How the Cursor and Grok plans relate is not confirmed (**unknown**).
- **Reports:** credits used and left, and the reset date, on the page (**provider docs**). Plan and price: **unknown**. Reset credits: for X Subscription plans see Grok; for legacy plans none found (**unknown**).

#### DeepSeek API (`deepseek`)

- **Where:** `GET https://api.deepseek.com/user/balance`, Bearer key, returns `balance_infos[]` with `currency` (CNY or USD), `total_balance`, `granted_balance` and `topped_up_balance` as strings (**provider docs**, https://api-docs.deepseek.com/api/get-user-balance). Usage and top-up page URLs: **unknown**. No CLI and no paid consumer subscription were found (**unknown**).
- **Reader:** the reader calls the documented endpoint, and reads only the first entry of `balance_infos[]`; the provider documents one entry per currency (**provider docs**).
- **Reports:** balance, split into granted and topped-up (**provider docs**). Expiry of the granted balance, reset credits, renewal date, plan and price: **unknown**.

#### Descript (`descript`)

- **Where:** App Settings, choose a Drive, then the Usage tab: media minutes and AI credits (**provider docs**, https://help.descript.com/billing-payments-plans/track-and-understand-your-media-minutes-and-ai-credits). The renewal day is in the Drive's invoice history (**provider docs**, same link). A Descript API and MCP exist and draw on the same allowance, but no balance endpoint was found (**unknown**). No CLI (**unknown**).
- **Reports:** minutes and credits, and renewal date, on the page (**provider docs**). The allowance resets at renewal with no rollover; top-ups (Creator and Business only) are shared across the Drive, used after the monthly allowance, and expire 12 months after purchase (**provider docs**, https://help.descript.com/billing-payments-plans/top-ups). Reset credits, plan and price: **unknown**.

#### ElevenLabs (`elevenlabs`)

- **Where:** profile icon > Subscription (**provider docs**, https://elevenlabs.io/docs/overview/administration/billing); the page URL is **unknown**. API: `GET https://api.elevenlabs.io/v1/user/subscription`, header `xi-api-key`, which describes the consumer subscription itself (**provider docs**, https://elevenlabs.io/docs/api-reference/user/subscription/get). Whether the key needs a specific permission: **unknown**. Tokenburn does not read it today.
- **Reports:** by API, `tier`, `character_count` and `character_limit`, `next_character_count_reset_unix`, `billing_period`, and `next_invoice` with amount due and next payment date (**provider docs**). So plan, credits used and limit, reset time, price of the next charge and renewal date are all there. Unused credits roll over, but the pricing page and the help centre describe the limit differently (up to two months, or up to twice the monthly quota) (**provider docs**, https://elevenlabs.io/docs/help-center/account/general/how-does-credit-rollover-work). Pay-as-you-go credits expire 12 months after purchase (**provider docs**, https://elevenlabs.io/docs/overview/administration/pay-as-you-go). Reset credits: none found (**unknown**).

#### Gemini (`gemini-app`)

- **Where:** https://gemini.google.com/usage shows percent used for "Current usage" and "Weekly limit", each with a reset time (**live-verified**). No CLI and no API for consumer usage were found (**unknown**).
- **Reports:** the limit resets every five hours until the weekly limit is reached, with larger limits on higher plans (**provider docs**, https://support.google.com/gemini/answer/16275805). Plan, price and renewal date: Google One only, URL not confirmed (**unknown**). Reset credits: none found (**unknown**).

#### GitHub Copilot (`github-copilot`)

- **Where:** https://github.com/settings/billing, then "AI usage": included credits used and additional usage (**provider docs**, https://docs.github.com/en/copilot/how-tos/manage-and-track-spending/monitor-ai-usage). The `copilot` CLI's `/usage` shows the current session only, not the account allowance (**provider docs**, https://docs.github.com/en/copilot/how-tos/use-copilot-agents/use-copilot-cli). API: `GET https://api.github.com/users/{username}/settings/billing/ai_credit/usage` with a fine-grained token that has the "Plan" read permission; it returns `usageItems[]`, one per model, with gross, discount and net quantities and amounts (**provider docs**, https://github.com/github/rest-api-description).
- **Reader:** the reader sums `usageItems[].grossAmount`, which matches the documented reply (**provider docs**). It has not been checked against a real account.
- **Reports:** usage only; the included allowance and a remaining figure are not returned (**provider docs**). The allowance is monthly AI credits (Pro 1,500, Pro+ 7,000, Max 20,000; one credit is $0.01), reset at 00:00 UTC on the first of each calendar month whatever the billing date, with no carry-over (**provider docs**, https://docs.github.com/en/copilot/concepts/billing/usage-based-billing-for-individuals). Plan, price and renewal date from any user-level endpoint: **unknown**. Reset credits: none found (**unknown**).

#### Google Flow (`google-flow`)

- **Where:** the AI credits activity page, https://one.google.com/ai/activity?utm_source=flow&utm_medium=web&utm_campaign=flow_ai_credits_page&dm=1&g1_landing_page=0, shows the balance and the next refresh date (**live-verified**). It also lists each charge, and the profile menu in Flow shows credits left (**provider docs**, https://support.google.com/flow/answer/16526234). No CLI or API was found (**unknown**).
- **Reports:** monthly credits refresh at the start of the billing cycle with no rollover; top-up credits are valid 12 months from the last purchase; free users get 50 daily credits (**provider docs**, same link and https://support.google.com/googleone/answer/16287445). Plan, price and billing page: Google One, URL not confirmed (**unknown**). Reset credits: none found (**unknown**).

#### Grok / xAI API (`grok`)

- **Resets:** Grok has resets, and they are shown on a page only, at https://grok.com/dashboard/usage and under Resets in Usage & billing. A "usage limit reset" brings weekly usage back to 0% at once; each reset you hold is listed with its expiry date, and you use it with "Use reset", then "Confirm" (**provider docs**, https://docs.grok.com/grok-bot/settings-and-notifications, https://docs.grok.com/grok-bot/mobile, https://grok.com/help/grok-bot/plans). This is documented for Grok Bot on The X Subscription weekly pool; whether legacy SuperGrok or X Premium+ plans get resets is **unknown**.
- **No API or non-interactive CLI read was found** (**unknown**). The Grok Build CLI (`grok`) has an interactive `/usage` (**provider docs**, https://docs.x.ai/build/modes-and-commands); whether `grok -p "/usage"` reads usage without spending any is **unknown**. To get the reset count and expiry dates into Tokenburn, open https://grok.com/dashboard/usage and use Capture this page in the extension popup.
- **Where else:** https://grok.com/dashboard/usage shows how much of the weekly pool is used, the next reset date and prepaid credit (**provider docs**, https://docs.grok.com/build/agents-window/help/models-and-usage/usage-limits). In the Grok apps, Settings > Usage shows the reset date and time, percent used, a per-product breakdown and any Extra Usage Credits balance (**provider docs**, https://docs.grok.com/grok/faq and https://grok.com/help/usage-and-limits/how-do-i-check-my-usage).
- **Changed:** paid plans are now The X Subscription tiers, with one weekly pool shared across Grok Build, Grok Bot and the Grok apps for first-party models. Prepaid credit expires 365 days after purchase and does not reset with the pool. Legacy plans reset monthly with the billing cycle (**provider docs**, usage-limits link above). Tier prices: **unknown** (third-party only). Renewal date: page only (**unknown**).
- **Reader:** for the developer account, the reader calls `GET https://api.x.ai/v1/billing/prepaid/balance` with the inference API key and reads `balance`; the provider documents the balance on the Management API at https://management-api.x.ai, per team (`/v1/billing/teams/{team_id}/prepaid/balance`), with a management key (**provider docs**, https://docs.x.ai/developers/rest-api-reference/management/billing). The documented reply's field names were not seen (**unknown**).

#### HeyGen (`heygen`)

- **Where:** Settings > Usage & History shows credits remaining and a "Resets on" date (**provider docs**, https://help.heygen.com/en/articles/15126059-how-to-use-credits-on-heygen). The page Tokenburn reads is https://app.heygen.com/home?from=settings_sidebar&nav=Usage%20%26%20History (**live-verified**).
- **API:** `GET https://api.heygen.com/v3/users/me`, header `x-api-key`. The docs now describe a `billing_type` switch (wallet, subscription or usage-based), `subscription.plan`, and `subscription.credits.premium_credits` with `remaining` and `resets_at` (**provider docs**, https://developers.heygen.com/docs/reference/get-current-user). A live test in August 2026 returned only the pay-as-you-go `wallet` and no `subscription` object, so Tokenburn does not poll it (**live-verified**). One re-test against the current docs is open. The legacy `GET /v2/user/remaining_quota` declares a sunset date of 2026-10-31 (**live-verified**).
- **Reports:** credit balance and reset date on the page (**provider docs**). Monthly subscribers keep unused credits one extra cycle; annual plans accumulate until renewal; the soonest-expiring credits are used first (**provider docs**, https://help.heygen.com/en/articles/15125761). Price, renewal date and reset credits: **unknown**.

#### Kling (via fal.ai) (`kling-fal`)

- **Where:** fal.ai: `GET https://api.fal.ai/v1/account/billing?expand=credits`, header `Authorization: Key <key>`; with `expand=credits` the reply adds `credits.current_balance` and `currency` (**provider docs**, https://fal.ai/docs/platform-apis/v1/account/billing). The reader calls this and reads `credits.current_balance`, which matches the docs. The fal.ai billing page URL is **unknown**.
- **Kling itself:** in the Kling app, click the remaining-credits number in the left sidebar (**provider docs**, https://kling.ai/docs/point-policy). Membership credits are valid one month from distribution; purchased and promotional credits are separate (**provider docs**, same link). The Kling Open Platform's `GET /account/costs` returns API resource packs with total and remaining quantity (**provider docs**, https://kling.ai/document-api/api/assets/account-usage). No endpoint for app membership credits was found (**unknown**).
- **Reports:** a balance by API (**provider docs**). Reset credits, renewal date, plan and price: **unknown**.

#### Luma Dream Machine (`luma`)

- **Where:** on the web, Account > Profile; on iOS, Account > Subscription shows remaining monthly and purchased credits and when they renew or expire (**provider docs**, https://lumalabs.ai/learning-hub/dream-machine-credit-system and https://lumalabs.ai/learning-hub/account-management). These guides are about two years old, and a newer Luma Agents app has its own usage guide (**provider docs**, https://docs.agents.lumalabs.ai/guides/usage/). Page URL: **unknown**. `GET https://api.lumalabs.ai/dream-machine/v1/credits` reports developer API credits only; subscriptions do not apply to the API (**provider docs**, https://docs.lumalabs.ai/reference/getcredits and https://lumalabs.ai/dream-machine/pricing).
- **Reports:** credit balance and renewal date on the page (**provider docs**). Monthly credits reset on the subscription day with no carry-over; top-up credits last 12 months and are used after monthly credits (**provider docs**, https://lumalabs.ai/learning-hub/payments-subscriptions). Reset credits, plan and price: **unknown**.

#### Midjourney (`midjourney`)

- **Where:** the Manage Subscription page, "Usage Details" (**provider docs**, https://docs.midjourney.com/hc/en-us/articles/28014179406861-Managing-Your-Subscription). In Discord, `/info` shows Fast time remaining, subscription type and renewal date (**provider docs**, https://docs.midjourney.com/docs/info). No API or CLI was found (**unknown**).
- **Reports:** Fast time left, plan and renewal date, on the page or in Discord (**provider docs**). Monthly Fast time does not roll over. Two Midjourney pages disagree on whether purchased hours expire (never, or after 60 days) (**provider docs**, https://docs.midjourney.com/docs/fast-relax). Price and reset credits: **unknown**.

#### Mistral (`mistral`)

- **Where:** usage at https://admin.mistral.ai/organization/usage and API limits at https://admin.mistral.ai/plateforme/limits (**provider docs**, https://docs.mistral.ai/admin/billing-usage/usage-limits); billing at https://admin.mistral.ai/organization/billing (**provider docs**, https://docs.mistral.ai/admin/billing-usage/billing). A Le Chat usage page: **unknown**. The Mistral Vibe CLI has no usage command; its interactive footer shows the share of the organisation's monthly Vibe Code usage (**provider docs**, https://docs.mistral.ai/vibe/code/cli/work-with-cli).
- **Reader:** the reader calls `GET https://api.mistral.ai/v1/admin/usage` with `Authorization: Bearer` and the ordinary API key, and reads `total_cost`; the provider documents an `x-api-key` header carrying an Admin API key, on Enterprise plans only (**provider docs**, https://docs.mistral.ai/admin/admin-api/usage-metrics). The reply's field names are not confirmed (**unknown**).
- **Beta billing endpoints** in Mistral's official SDK (`@mistralai/mistralai`): `GET /v1/billing/subscription` (plan name), `GET /v1/billing/budget` (Vibe and API budgets, each with month, week and 5-hour windows, percent used and reset time), and `GET /v1/billing/spending-limits/me` (**provider docs**). What credential they accept, and how a user gets one, is **unknown**.
- **Reports:** window percent, reset time and plan, if the beta endpoints are reachable (**provider docs**). Price, renewal date and reset credits: **unknown**.

#### OpusClip (`opusclip`)

- **Where:** the credits tab at the top right of https://clip.opus.pro/dashboard, with usage history under the profile menu (**provider docs**, https://help.opus.pro/docs/article/where-did-my-minutes-go). An OpusClip API exists (one credit is one minute of processing, 10-credit minimum per project), with no balance endpoint (**provider docs**, https://help.opus.pro/api-reference/overview). No CLI (**unknown**).
- **Reports:** credit balance on the page (**provider docs**). Monthly-plan credits last 60 days; yearly plans grant monthly and roll over two months; top-ups last 12 months; free credits reset monthly with no rollover (**provider docs**, https://help.opus.pro/docs/article/plans-and-credits). Renewal date, plan, price and reset credits: **unknown**.

#### Perplexity API (`perplexity-api`)

- **Where:** API console > Billing shows the credit balance and a usage chart, to admins only (**provider docs**, https://docs.perplexity.ai/docs/getting-started/api-groups). An older address, https://www.perplexity.ai/account/api/billing, may have moved (**unknown**). For consumer Pro, Settings > "Usage and credits" shows Computer usage as percent remaining with a reset date (**provider docs**, https://www.perplexity.ai/hub/blog/perplexity-pro-now-includes-weekly-computer-usage). No balance API was found (**unknown**), which is why this pool is typed. No CLI.
- **Reports:** API credit balance on the console page (**provider docs**). Purchased API credits do not expire, and keys are blocked at zero (**provider docs**, https://www.perplexity.ai/help-center/en/articles/10354847-api-payment-and-billing). Pro has a weekly Pro Search limit, weekly Computer usage, and a monthly Deep Research limit (**provider docs**). Reset credits, renewal date, plan and price: **unknown**.

#### Recraft (`recraft`)

- **Where:** profile menu > "Manage subscription"; the Teams admin page lists credits left per member (**provider docs**, https://www.recraft.ai/docs/support-and-faq/FAQ and https://www.recraft.ai/docs/teams/teams-workspace-admin). Where a personal balance is shown: **unknown**. API units are bought at https://www.recraft.ai/profile/api, and `GET https://external.api.recraft.ai/v1/users/me` returns them as `credits` (**provider docs**, https://github.com/recraft-ai/mcp-recraft-server). API units are prepaid and separate from Studio subscription credits (**provider docs**, https://www.recraft.ai/docs/api-reference/api-portal).
- **Reports:** an API-unit balance by API (**provider docs**). Subscription credits reset monthly (for Free, 50 every 24 hours) with no rollover; top-ups never expire and are used after monthly credits (**provider docs**, https://www.recraft.ai/docs/plans-and-billing/credits). Reset credits, renewal date, plan and price: **unknown**.

#### Replit (`replit`)

- **Where:** Settings > Usage shows the remaining allowance and when it refreshes (**provider docs**, https://replit.com/help/answers/why-did-i-reach-a-limit-when-does-it-reset and https://docs.replit.com/billing/managing-spend). Page URL: **unknown**. No CLI or API was found (**unknown**).
- **Changed:** Core has $20 of monthly credits that reset each billing cycle with no rollover; Pro keeps unused credits two months (**provider docs**, https://docs.replit.com/billing/ai-billing). The Free Mode allowance on Core and Pro resets every five hours and has a weekly limit (**provider docs**, https://docs.replit.com/help/pricing-and-plans and https://docs.replit.com/help/free-agent-mode). The preset's single monthly credits pool does not model these windows yet.
- **Reports:** allowance and refresh time on the page (**provider docs**). Reset credits, plan and price: **unknown**.

#### Runway (`runway`)

- **Where:** in the web app, profile icon > Plans and Billing shows plan credits and purchased credits separately, the next renewal date, and a 30-day usage table (**provider docs**, https://help.runwayml.com/hc/en-us/articles/50205612565779-Managing-your-subscription). Page URL: **unknown**. API, for the developer account only: `GET https://api.dev.runwayml.com/v1/organization` with header `X-Runway-Version: 2024-11-06` returns `creditBalance` (**provider docs**, npm `@runwayml/sdk`). The reader calls this host and reads `creditBalance`, which matches the SDK. Web-app credits and API credits are separate pools; `GET /v1/organization/webapp/usage` lists web-app spend per generation, not a balance, and needs a linked workspace and admin rights (**provider docs**, https://docs.dev.runwayml.com/usage/workspace-reporting/).
- **Reports:** API credit balance by API; web-app balance and renewal date on the page (**provider docs**). Standard and Pro credits reset on the billing day with no carry-over; Max and Team roll over up to one month; purchased credits never expire (**provider docs**, https://help.runwayml.com/hc/en-us/articles/23987639973267). Reset credits, plan and price by API: **unknown**.

#### Suno (`suno`)

- **Where:** credits left in the left toolbar, and subscription details at https://suno.com/account (**provider docs**, https://help.suno.com/en/articles/2525441). No API or CLI was found (**unknown**).
- **Reports:** credit balance and plan on the page (**provider docs**). Pro gives 2,500 and Premier 10,000 credits a month, refreshed on the subscription's day and time with no rollover, and 50 daily credits as a fallback once a paid plan runs out (**provider docs**, https://help.suno.com/en/articles/2418177). Whether top-ups expire: **unknown**. Reset credits and price: **unknown**.

#### Supabase (`supabase-platform`)

- **Where:** https://supabase.com/dashboard/org/_/usage (**provider docs**, https://supabase.com/docs/guides/platform/billing-faq). The organisation's billing settings show the current cycle and upcoming invoice (**provider docs**, https://supabase.com/docs/guides/platform/org-based-billing). Management API at `https://api.supabase.com` with a personal access token: `GET /v1/organizations/{slug}` returns the plan; the public spec has no usage, invoice, credit or renewal endpoint (**provider docs**, https://github.com/supabase/supabase). The `supabase` CLI has no usage command that was found (**unknown**).
- **Reports:** plan by API; usage, compute credit and billing cycle on the page (**provider docs**). Paid plans include $10 of compute credit a month (**provider docs**). Reset credits and price by API: **unknown**.

#### v0 (`vercel-v0`)

- **Where:** the billing settings page shows credit balances and expiry dates, and a "Usage & Activity" dashboard exists (**provider docs**, https://v0.app/docs/pricing and https://v0.app/docs/usage-dashboard). API at `https://api.v0.dev/v1`, Bearer key: `GET /user/billing`, `GET /user/plan` and `GET /rate-limits` (**provider docs**, npm `v0-sdk`). Which plans can create an API key: **unknown**. Tokenburn does not read it today.
- **Reports:** by API, plan name, billing cycle start and end (the renewal date), balance remaining and total, purchased-credit blocks with expiry, and the daily limit with its reset (**provider docs**). Monthly credits roll over one cycle and expire after 65 days; daily login credits ($2) expire at 00:00 UTC; purchased credits expire a year after purchase (**provider docs**, https://v0.app/docs/pricing). Price and reset credits: **unknown**.

#### Windsurf (`windsurf`)

- **Changed:** Windsurf's quota docs now point to Devin's plan page, and its usage is a quota that resets daily and weekly, which replaced credits in March 2026; Max has a weekly allowance only; Pro is $20 and Max $200; extra usage is billed at API list prices (**provider docs**, https://docs.windsurf.com/windsurf/accounts/quota and https://devin.ai/blog/windsurf-pricing-plans). The rename to Devin Desktop and the pricing-page redirect are reported by a third party (**unknown**). The preset's single "usage allowance" pool no longer matches the daily and weekly quotas.
- **Where:** https://app.devin.ai/settings/plans, also Settings > Usage & limits and the usage meter in the app (**provider docs**, quota link above). The Devin CLI (`devin`) `/usage` shows daily and weekly quota bars with reset times and an extra-usage balance (**provider docs**, https://docs.devin.ai/cli/changelog/stable); any non-interactive read is **unknown**. The Analytics API (`GET https://server.codeium.com/api/v2alpha/analytics/consumption`) is team-level, hourly, and documented as not meant for real-time monitoring (**provider docs**, https://docs.devin.ai/desktop/accounts/api-reference/get-consumption).
- **Reports:** quota percent and reset times, and an extra-usage balance, on the page or in the interactive CLI; plan and price on the pricing page (**provider docs**). Renewal date and reset credits: **unknown**.
