# FAQ

## What is this for?

You pay for AI subscriptions that come with pools of capacity — 5-hour windows,
weekly caps, monthly credits, prepaid balances. Most of them expire. Tokenburn
puts a dial on each one so you can see how much is left and how long until it
resets, and so you reach for the best model you can afford before the clock
runs out instead of after.

The state it exists to show you is the awkward one: **plenty left, almost no
time to spend it.** That is the orange ring with the flame.

## Do I need an account?

No. There is no sign-up, no server, no project to provision, no API key, and no
password. `node local/src/server.mjs` is the whole backend.

## Where does my data go?

A Postgres database in your own home directory, reachable only on loopback, and
from a browser only by its own dashboard and the Tokenburn extension: a request
from any other page is refused.
Nothing is sent anywhere. See [PROVENANCE.md](PROVENANCE.md) for what is and
is not a source.

## Is it really Postgres?

Yes — PGlite, which is PostgreSQL compiled to WebAssembly running against a
directory on disk. The schema is not a port: the same migrations apply
unmodified, views and PL/pgSQL functions included. A differential test against
real Postgres 17.6 compared 14 relations column by column and found no semantic
divergence — every column that varied across engines varied exactly as much
across two runs of the *same* engine.

## Which parts do I actually need?

Only the store. The desktop app, the Chrome extension and the scheduled helper
are three independent optional pieces. See [INSTALL.md](INSTALL.md).

## Does it cost anything to run?

No. The Claude reader in particular asks the CLI's own usage endpoint with no
user message, so it reports `total_cost_usd: 0` and leaves no session behind.

## Will it cancel my subscriptions for me?

No, and it never will. It raises a review before a renewal, names the price,
shows you what the tool actually cost and how much you used, and records what
you decided. Acting on it is yours. Where the charge runs through the App Store
it points you at iOS Settings, because that is the only place the cancellation
exists.

## My tool isn't in the list.

Add it. **Settings → Add anything**, seven questions: what it is, who bills
you, how much of what, the date it refills (blank if it never does), whether
unspent balance carries over, what you pay, and how often. Everything
underneath is derived and shown back to you before anything is written.

The catch is stated up front: a tool with no catalog entry **cannot ever be fed
automatically** — see the next question.

## Why can't my custom tool update itself?

Because of how a reading finds its dial. Both the helper and the extension
address a dial by `<catalog slug>::<bucket label>`, built from a view that inner
joins the catalog. A tool you invented has no catalog row, so it produces no
rows in that view — its dials are *unaddressable*, not merely unfed. Nothing is
dropped silently, because nothing is ever attempted.

Two ways out, both real: add your tool to the catalog first (then it has a slug
and the helper can route to it), or write a connector that resolves the dial's
id directly and posts to `readings`. Both are in
[CONNECTOR-CONTRACT.md](CONNECTOR-CONTRACT.md).

## A dial says "stale · never".

Nothing has fed it yet. Tokenburn will not invent a starting number — a made-up
"0% used" against a window that is already half gone would badge the dial
at-risk the second it existed. Type a reading in Settings, or wire its feed.

## A dial says "stale" but I just used that tool.

Stale is about the *pipeline*, not your activity: it means nobody has checked
lately. If it is a Gemini or Flow dial, visit its usage page (or let the
extension's hourly wake do it). If it is ChatGPT or Claude Code, run the
helper. A dial you feed by hand never goes stale at all.

## Why does one number read as a ring and another as plain text?

A ring is a fraction of a window. A balance that carries forward is not a
fraction of anything, so drawing it as one produces fractions over 1 — 1,579
credits against a 1,500 ceiling clamps to "0% used" and then earns a pace
verdict scored against that clamped zero. Balances print the number they
actually have. Rings are for percent, minutes, messages and requests.

## Can I run it against a hosted Supabase?

Yes, and a configured backend still wins over the local default — but it is a
legacy path, not the supported one. Use your own fresh project, apply the
migrations to it, create a user under Authentication (no client has a sign-up
flow), and put the password in your Keychain rather than a config file. The
README's "Legacy: a hosted Supabase instead" has the steps, including the one
about verifying the migration runner actually finished.

## How do I back it up?

```bash
node local/src/backup.mjs dump ~/tokenburn-backup.tar.gz
```

With the installed app and no clone, run it from inside the app instead: `cd /Applications/Tokenburn.app/Contents/Resources/resources` first. The same goes for `restore`.

Stop the store first. Restore with `restore`. Do **not** put the live data
directory in Dropbox, iCloud or Drive — sync engines copy files mid-write and
the copy will fail exactly when you need it. A dump is one file, written once
and closed, and is safe anywhere.

## How do I get rid of it?

[UNINSTALL.md](UNINSTALL.md). Short, and there is nothing left afterward.

## Is my Supabase password safe?

On the default local path the question does not arise — there is no login. On
the hosted path, the helper reads it from the macOS Keychain first, falling back
to an environment variable or a plain-text config file. Prefer the Keychain.
The dashboard and the extension never store a password at all: only the session.
`service_role` is never used anywhere in this project.

## What does "Bible #42" mean in a code comment?

The author's own decision log, kept outside this repo. `Bible #N` and `TT-NNN`
markers in comments are provenance — they say a line exists because of a
specific ruling, so nobody silently reverses it. You do not need either document
to read, build, run or change anything here.

## Can I add a reader for a tool you don't support?

Yes, and that is the intended path rather than a courtesy.
[CONNECTOR-CONTRACT.md](CONNECTOR-CONTRACT.md) is the full spec: the row
contract, dial addressing and its failure modes, the confidence ladder,
staleness rules, every registration path, and a definition-of-done checklist.
[prompts/](../prompts/README.md) has copy-paste prompts for a coding agent if
you would rather not read it. Every dial is just rows in *your* table, so
anything that can measure a quota can feed one.

## The app opened and says it cannot start.

It needs Node 22.5 or newer and did not find one, or found one and the database
still did not come up. The screen says which, and what it looked for. The whole
list of what Tokenburn needs is in [REQUIREMENTS.md](REQUIREMENTS.md). When Node
is present and it still fails, the reason is in
`~/Library/Logs/Tokenburn-store.log`.

## Will this work on Windows or Linux?

The store, the dashboard and the helper are plain Node and a browser, so nothing
in them is Mac-specific — but the app is a `.app`, the scheduler is a
LaunchAgent, and nothing else is tested. See [KNOWN-LIMITS.md](KNOWN-LIMITS.md).

## Can my team use it?

No. It is a single-user instrument for one person's own accounts on one machine.
No multi-user mode, no sharing, no sync between your own machines.

## Is it maintained? Will you take a pull request?

It is one person's tool, published because it might be useful, under MIT. Treat
it as working software with no support promise attached. If you change
something, the test suites are the contract, and `local/test/` is the only one that
applies the real schema.
