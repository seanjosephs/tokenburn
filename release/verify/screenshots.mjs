// The four README screenshots, from the demo stack, at 1440 wide and 2x.
//
//   node release/verify/screenshots.mjs [OUT_DIR]     (default docs/images)
//
// A fresh store in a temporary folder, db/examples/demo-stack.sql applied, the
// dashboard opened in Chromium with every request off loopback refused, the
// setup card hidden (it prints this checkout's path). Writes dashboard-ultra,
// dashboard-claude-focus, dashboard-chatgpt-focus and settings-renewal. The
// demo's dates are relative to today, so the numbers shift a little by day.
// The menu-bar popover and the macOS notification are taken on a Mac.
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = process.argv[2] || join(REPO, 'docs', 'images');
const dir = mkdtempSync(join(tmpdir(), 'tb-shots-'));
const port = 6700 + Math.floor(Math.random() * 100);
const env = { ...process.env, TOKENBURN_DATA_DIR: dir, TOKENBURN_SUPPORT_DIR: dir, TOKENBURN_PORT: String(port) };
execFileSync(process.execPath, [join(REPO, 'local/src/run-sql.mjs'), join(REPO, 'db/examples/demo-stack.sql')], { env, encoding: 'utf8' });
const srv = spawn(process.execPath, [join(REPO, 'local/src/server.mjs')], { env, stdio: 'ignore' });
const url = `http://127.0.0.1:${port}`;
for (let i = 0; i < 400; i++) { try { if ((await fetch(url + '/healthz')).ok) break; } catch {} await new Promise(r => setTimeout(r, 250)); }
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 650 }, deviceScaleFactor: 2 });
const errors = []; const hosts = new Set();
await ctx.route('**/*', (r) => { const h = new URL(r.request().url()).hostname; return h === '127.0.0.1' ? r.continue() : (hosts.add('BLOCKED ' + h), r.abort()); });
const page = await ctx.newPage();
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('request', r => hosts.add(new URL(r.url()).host));
await page.goto(`${url}/#/ultra`);
await page.waitForSelector('main.ultra-dashboard');
await page.waitForLoadState('networkidle');
await page.evaluate(() => document.fonts?.ready);
const hideGuide = async () => { const h = page.locator('.setup-guide-dismiss'); if (await h.count()) { await h.first().click(); await page.waitForTimeout(300); } };
await hideGuide();
await page.waitForTimeout(1200);
await page.screenshot({ path: join(OUT, 'dashboard-ultra.png') });
const gauges = await page.$$eval('[data-ultra-gauge]', gs => gs.map(g => g.getAttribute('data-ultra-gauge')));

for (const [tool, file] of [['Claude Code', 'dashboard-claude-focus.png'], ['ChatGPT', 'dashboard-chatgpt-focus.png']]) {
  await page.goto(`${url}/#/ultra`); await page.reload(); await page.waitForSelector('[data-ultra-gauge]'); await page.waitForTimeout(800); await hideGuide();
  await page.locator(`[data-ultra-gauge="${tool}"] [data-ultra-status]`).first().click({ force: true });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(OUT, file) });
}
await page.goto(`${url}/#/settings`); await page.reload(); await page.waitForLoadState('networkidle'); await page.waitForTimeout(1200);
await hideGuide();
await page.getByRole('button', { name: /^edit$/i }).first().click();
await page.waitForTimeout(1500);
await page.screenshot({ path: join(OUT, 'settings-renewal.png'), clip: { x: 0, y: 0, width: 1440, height: 510 } });
const pathShown = await page.evaluate(() => document.body.innerText.includes('/home/') || document.body.innerText.includes('/Users/'));
if (pathShown) { console.error('a path of this machine is on the page; not keeping these'); process.exitCode = 1; }
console.log('console errors:', errors.length, ' hosts asked:', [...hosts].join(', '));
if (errors.length || [...hosts].some((h) => h.startsWith('BLOCKED'))) process.exitCode = 1;
await browser.close(); srv.kill('SIGKILL'); rmSync(dir, { recursive: true, force: true });
