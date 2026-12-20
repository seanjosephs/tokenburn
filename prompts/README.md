# prompts/ : build your own connector with a coding agent

Tokenburn ships a mechanism, not every integration: strangers build their own
connectors. These files are copy-paste prompts that point any coding agent
(Claude Code, Codex, Cursor, …) at the spec in
[docs/CONNECTOR-CONTRACT.md](../docs/CONNECTOR-CONTRACT.md) and at the
reference implementation (`helper/src/readers/codex.mjs`), so the agent wires
up a new tool correctly on the first pass.

Before writing a connector, check whether **Capture this page + Track** in the
Chrome extension already reads your tool's usage page with zero code. When you
want a dedicated reader, these files are copy-paste prompts that point any
coding agent at [docs/CONNECTOR-CONTRACT.md](../docs/CONNECTOR-CONTRACT.md) and
the reference implementations (`helper/src/readers/codex.mjs` and
`helper/src/readers/api-pollers.mjs`).

| File | Use it when |
|---|---|
| [new-connector.md](new-connector.md) | The master prompt for any new tool. Start here. |
| [new-api-poller.md](new-api-poller.md) | Add-on when the quota is a JSON endpoint behind a local API key (DeepSeek, Runway, GitHub Copilot style). |
| [new-local-file-reader.md](new-local-file-reader.md) | Add-on when the tool writes its own state to disk (Codex style). |
| [capture-a-fixture.md](capture-a-fixture.md) | Step 1 of any of the above: snapshot one real vendor payload, redacted, for the test. |

**How to use:** open the repo in your agent, fill the `<<…>>` blanks in
`new-connector.md`, paste it (plus the matching variant add-on), and let the
agent work. Everything runs against **your own** store on this Mac; nothing is
sent to the Tokenburn author, and there is no account or key involved.

**Review what the agent built.** It ran with your database credentials. The
"Definition of done" checklist at the end of new-connector.md is also your
review checklist: diff touches only `helper/src/readers/`, the one-line
`readers[]` registration, and `helper/test/`; sources are read-only; the only
table written is `readings`; no new dependencies; no secrets in any file.
