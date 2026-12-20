// "Find my tools": what is on this machine, per catalog preset, and whether
// it is on the board yet. Tokenburn local helper, zero npm dependencies.
//
// It looks at three things and reads the contents of none of them:
//   * command-line tools: claude, codex and agy, resolved by the readers' own
//     functions (config binPath, then TOKENTOOL_*_BIN, then the usual install
//     places, then PATH), plus cursor, gh, grok, devin, gemini, wrangler and
//     supabase, which no reader uses yet
//   * login folders in the home directory (~/.claude, a second Claude login,
//     ~/.codex, ~/.gemini/antigravity-cli, ~/.grok): present or not
//   * API keys saved in local-config.json: whether an entry the pollers know
//     is filled in. Its name only.
//
// Output (stable; the dashboard's Settings card is built on it):
//
//   {
//     generatedAt: ISO time,
//     boardKnown:  true | false   false when there was no store to ask
//     found: [{
//       slug,       catalog preset slug
//       name,       the catalog's name for it
//       evidence: [{ kind: 'cli' | 'config_dir' | 'api_key' | 'extension', label }],
//       feed:       'automatic'  a reader exists and what it reads is here
//                   'needs_key'  a reader exists and wants an API key in the config
//                   'page'       the browser extension or Capture this page
//                   'manual'     typed in
//       onBoard:    true | false | null   null when boardKnown is false
//       note:       one plain sentence
//     }],
//     notOnBoard: [slug, ...] | null      null when boardKnown is false
//   }
//
// `found` is in a fixed preset order. Evidence is ordered cli, config_dir,
// api_key. The 'extension' kind is part of the shape but nothing here produces
// it: the helper cannot see a browser.
//
// What never appears, in any field: an absolute path, a folder or user name,
// an email, a key or anything derived from one (value, length, prefix). Labels
// and notes are fixed strings chosen from the tables below; nothing read from
// the machine or the config is ever copied into the output.
import { existsSync, accessSync, statSync, constants } from 'node:fs';
import { homedir } from 'node:os';
import { join, delimiter } from 'node:path';
import { resolveClaudeBin } from './readers/claude-sdk.mjs';
import { resolveCodexBin } from './readers/codex-app-server.mjs';
import { resolveAntigravityBin } from './readers/antigravity.mjs';
import { API_KEY_TOOLS } from './readers/api-pollers.mjs';

// Preset order of the output, and the name used when there is no catalog to
// read one from (the store is not running).
const PRESETS = [
  ['claude-code', 'Claude Code'],
  ['claude-enterprise', 'Claude Enterprise'],
  ['chatgpt', 'ChatGPT'],
  ['antigravity', 'Antigravity'],
  ['cursor', 'Cursor'],
  ['github-copilot', 'GitHub Copilot'],
  ['grok', 'Grok / xAI API'],
  ['windsurf', 'Windsurf'],
  ['gemini-app', 'Gemini'],
  ['deepseek', 'DeepSeek API'],
  ['runway', 'Runway'],
  ['mistral', 'Mistral'],
  ['kling-fal', 'Kling (via fal.ai)'],
  ['cloudflare', 'Cloudflare'],
  ['supabase-platform', 'Supabase'],
];

// Command-line tools no reader uses: command -> the preset it belongs to.
const NO_READER_CLIS = [
  ['cursor', 'cursor'],
  ['gh', 'github-copilot'],
  ['grok', 'grok'],
  ['devin', 'windsurf'],
  ['gemini', 'gemini-app'],
  ['wrangler', 'cloudflare'],
  ['supabase', 'supabase-platform'],
];

// Where a command-line tool usually lands. A background job gets a bare PATH
// (no Homebrew, no ~/.local/bin), which is why the readers check these too.
const usualBinDirs = (home) => [join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];

const KEY_SLUGS = new Set(Object.values(API_KEY_TOOLS));

const NOTES = {
  automatic: 'The helper reads this on its own.',
  automaticKey: 'The helper reads this on its own with the saved API key.',
  noReader: 'No automatic reader for this yet; Capture this page or type it in.',
  noReaderKey: 'Filled once an API key is saved in the helper config. Until then, Capture this page or type it in.',
  needsClaude: 'This login is read through the claude command-line tool, which was not found on this machine.',
  needsAgy: 'This is read through the agy command-line tool, which was not found on this machine.',
  turnedOff: 'This reader is turned off in the helper config.',
};

const isBareName = (bin) => !/[\\/]/.test(bin);

// A filled-in entry, by the pollers' own test: a non-blank string, or for
// github both a user and a token.
function keySaved(name, value) {
  if (name === 'github') {
    return !!(value && typeof value === 'object' && String(value.user ?? '').trim() && String(value.token ?? '').trim());
  }
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * Pure: every side effect is an argument.
 * @param {object} o
 * @param {object} o.env           environment variables (TOKENTOOL_*_BIN)
 * @param {string} o.home          the home directory
 * @param {(path: string) => boolean} o.exists
 * @param {(command: string) => string|null} o.which   PATH lookup
 * @param {object} o.config        the helper's loaded config
 * @param {Array<string|{slug: string, name?: string}>|null} o.catalogSlugs
 *   the catalog's presets; null when there is no store, and then every preset
 *   this file knows is reported
 * @param {Iterable<string>|null} o.boardSlugs  slugs already tracked; null when unknown
 * @param {number} [o.now]
 */
export function discover({ env = {}, home, exists, which, config = {}, catalogSlugs = null, boardSlugs = null, now = Date.now() }) {
  const cfg = config || {};
  const machine = { env, exists, home };
  // What the reader would run: a path it would use as is, or a bare name it
  // would leave to PATH.
  const installed = (bin) => (isBareName(bin) ? !!which(bin) : !!exists(bin));
  const anywhere = (cmd) => !!which(cmd) || usualBinDirs(home).some((d) => exists(join(d, cmd)));

  const evidence = new Map();
  const add = (slug, kind, label) => {
    if (!evidence.has(slug)) evidence.set(slug, []);
    evidence.get(slug).push({ kind, label });
  };

  // --- command-line tools ---------------------------------------------------
  const claude = installed(resolveClaudeBin(cfg.claudeSdk || {}, machine));
  // The second login is read with claudeSdk and claudeEnterprise merged, as
  // index.mjs does, so a binPath on either applies.
  const claudeForSecondLogin = installed(resolveClaudeBin({ ...cfg.claudeSdk, ...cfg.claudeEnterprise }, machine));
  const codex = installed(resolveCodexBin(cfg.codexAppServer || {}, machine));
  const agy = installed(resolveAntigravityBin(cfg.antigravity || {}, machine));
  if (claude) add('claude-code', 'cli', 'claude command-line tool');
  if (codex) add('chatgpt', 'cli', 'codex command-line tool');
  if (agy) add('antigravity', 'cli', 'agy command-line tool');
  for (const [cmd, slug] of NO_READER_CLIS) {
    if (anywhere(cmd)) add(slug, 'cli', `${cmd} command-line tool`);
  }

  // --- login folders ----------------------------------------------------------
  const secondLoginDir = cfg.claudeEnterprise?.configDir || join(home, '.claude-enterprise');
  const claudeDir = !!exists(join(home, '.claude'));
  const codexDir = !!exists(join(home, '.codex'));
  if (claudeDir) add('claude-code', 'config_dir', 'Claude login folder');
  if (exists(secondLoginDir)) add('claude-enterprise', 'config_dir', 'second Claude login folder');
  if (codexDir) add('chatgpt', 'config_dir', 'Codex login folder');
  if (exists(join(home, '.gemini', 'antigravity-cli'))) add('antigravity', 'config_dir', 'Antigravity login folder');
  if (exists(join(home, '.grok'))) add('grok', 'config_dir', 'Grok login folder');

  // --- saved API keys ---------------------------------------------------------
  // Walks the pollers' own list, never the config's keys, so an entry name the
  // pollers do not know is not repeated.
  const keys = cfg.apiKeys && typeof cfg.apiKeys === 'object' ? cfg.apiKeys : {};
  const keyed = new Set();
  for (const [keyName, slug] of Object.entries(API_KEY_TOOLS)) {
    if (!keySaved(keyName, keys[keyName])) continue;
    keyed.add(slug);
    add(slug, 'api_key', `${keyName} API key saved`);
  }

  // --- how each preset is fed ---------------------------------------------------
  const feedOf = (slug) => {
    if (slug === 'claude-code' || slug === 'chatgpt') return ['automatic', NOTES.automatic];
    if (slug === 'claude-enterprise') {
      if (cfg.claudeEnterprise?.enabled === false) return ['manual', NOTES.turnedOff];
      return claudeForSecondLogin ? ['automatic', NOTES.automatic] : ['manual', NOTES.needsClaude];
    }
    if (slug === 'antigravity') {
      if (cfg.antigravity?.enabled === false) return ['manual', NOTES.turnedOff];
      return agy ? ['automatic', NOTES.automatic] : ['manual', NOTES.needsAgy];
    }
    if (keyed.has(slug)) return ['automatic', NOTES.automaticKey];
    if (KEY_SLUGS.has(slug)) return ['needs_key', NOTES.noReaderKey];
    return ['page', NOTES.noReader];
  };

  const catalog = catalogSlugs == null ? null : new Map(
    [...catalogSlugs].map((c) => (typeof c === 'string' ? [c, null] : [c.slug, c.name ?? null])));
  const board = boardSlugs == null ? null : new Set(boardSlugs);

  const found = [];
  for (const [slug, builtInName] of PRESETS) {
    if (!evidence.has(slug)) continue;
    if (catalog && !catalog.has(slug)) continue;
    const [feed, note] = feedOf(slug);
    found.push({
      slug,
      name: catalog?.get(slug) || builtInName,
      evidence: evidence.get(slug),
      feed,
      onBoard: board ? board.has(slug) : null,
      note,
    });
  }
  return {
    generatedAt: new Date(now).toISOString(),
    boardKnown: !!board,
    found,
    notOnBoard: board ? found.filter((f) => !f.onBoard).map((f) => f.slug) : null,
  };
}

const FEED_TEXT = {
  automatic: 'filled on its own',
  needs_key: 'filled once an API key is saved',
  page: 'filled from its page',
  manual: 'typed in',
};

// The listing `--discover` prints without --json.
export function formatDiscovery(result) {
  const lines = [];
  if (!result.found.length) lines.push('Found nothing on this machine that the catalog has a preset for.');
  else lines.push('Found on this machine:');
  for (const f of result.found) {
    const board = f.onBoard == null ? '' : f.onBoard ? ', on the board' : ', not on the board yet';
    lines.push(`  ${f.name} (${f.slug})${board}, ${FEED_TEXT[f.feed] || f.feed}`);
    for (const e of f.evidence) lines.push(`      ${e.label}`);
    lines.push(`      ${f.note}`);
  }
  if (!result.boardKnown) {
    lines.push('The store is not running, so whether each of these is on the board is not known.');
  }
  return lines.join('\n');
}

const executableFile = (p) => {
  try { accessSync(p, constants.X_OK); return statSync(p).isFile(); } catch { return false; }
};

// A PATH lookup with no shell and no child process: the first PATH directory
// holding an executable file of that name, or null.
export function whichOnPath(cmd, { env = process.env, isExecutable = executableFile } = {}) {
  if (!cmd || !isBareName(cmd)) return null;
  for (const dir of String(env.PATH || '').split(delimiter)) {
    if (!dir) continue;
    const p = join(dir, cmd);
    if (isExecutable(p)) return p;
  }
  return null;
}

// discover() against the machine this process is running on.
export function discoverThisMachine({ config = {}, catalogSlugs = null, boardSlugs = null, env = process.env } = {}) {
  return discover({
    env,
    home: homedir(),
    exists: existsSync,
    which: (cmd) => whichOnPath(cmd, { env }),
    config,
    catalogSlugs,
    boardSlugs,
  });
}
