// The generic page reader: what "Capture this page" proposes from a page it
// has never seen. Fixtures are whole pages as the extension gets them: the
// visible text (or HTML, for the two written that way), a title and an address.
//
// Every expected time is built from local wall-clock parts, the way the page
// states it, so these pass in any time zone (run under TZ=Asia/Tokyo and
// TZ=America/Los_Angeles as well as the default).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readPage, looksSignedOut, MAX_PROPOSALS } from '../src/lib/generic.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
// Friday 18 December 2026, 10:30 in whatever zone the test runs in.
const NOW = new Date(2026, 11, 18, 10, 30, 0).getTime();
const local = (...parts) => new Date(...parts).toISOString();
const read = (text, extra = {}) => readPage({ text, title: '', url: 'https://example.com/usage', ...extra }, { now: NOW });
const one = (text, extra) => {
  const r = read(text, extra);
  assert.equal(r.proposals.length, 1, `one proposal from ${JSON.stringify(text)}, got ${JSON.stringify(r.proposals)}`);
  return r.proposals[0];
};
const KINDS = ['window', 'balance', 'count', 'reset_time', 'expiry', 'renewal', 'plan', 'price', 'flag', 'text', 'empty'];

// --- the five fixture pages ---

test('a credits page: balance, plan, price and renewal date', () => {
  const r = readPage({ text: fixture('page-credits.txt'), title: 'Billing · Lumen Studio', url: 'https://app.lumen.example/billing?tab=plan#top' }, { now: NOW });
  assert.equal(r.status, 'ok');
  assert.equal(r.host, 'app.lumen.example');
  assert.deepEqual(r.proposals, [
    { path: 'credits left', kind: 'balance', label: 'credits left', value: { amount: 310, role: 'remaining' } },
    { path: 'plan', kind: 'plan', label: 'plan', value: { text: 'Creator' } },
    { path: 'price per month', kind: 'price', label: 'price per month', value: { amount: 20, currency: 'USD' } },
    { path: 'renews', kind: 'renewal', label: 'renews', value: { at: local(2027, 0, 3, 12, 0) } },
  ]);
});

test('a windows page: percent used, percent left turned into used, relative and weekday resets, a used-of-limit pair', () => {
  const r = readPage({ text: fixture('page-windows.html'), title: 'Usage · Orbit', url: 'https://orbit.example/usage' }, { now: NOW });
  assert.equal(r.status, 'ok');
  const fiveHourReset = new Date(NOW + (3 * 60 + 12) * 60000).toISOString();
  const tuesday = local(2026, 11, 22, 9, 0);
  assert.deepEqual(r.proposals, [
    { path: '5 hour limit', kind: 'window', label: '5-hour limit', value: { percent: 42, resets_at: fiveHourReset } },
    { path: '5 hour limit resets', kind: 'reset_time', label: '5-hour limit resets', value: { at: fiveHourReset } },
    { path: 'weekly limit', kind: 'window', label: 'Weekly limit', value: { percent: 82, resets_at: tuesday } },
    { path: 'weekly limit resets', kind: 'reset_time', label: 'Weekly limit resets', value: { at: tuesday } },
    { path: 'image generations used', kind: 'count', label: 'Image generations used', value: { amount: 12, role: 'used' } },
    { path: 'image generations limit', kind: 'count', label: 'Image generations limit', value: { amount: 50, role: 'limit' } },
  ]);
});

test('a Grok-like page: weekly usage, resets available, and the day they expire', () => {
  const r = readPage({ text: fixture('page-grok-like.txt'), title: 'Usage - Grok', url: 'https://grok.com/dashboard/usage' }, { now: NOW });
  assert.equal(r.status, 'ok');
  assert.equal(r.host, 'grok.com');
  assert.deepEqual(r.proposals, [
    { path: 'weekly usage', kind: 'window', label: 'Weekly usage', value: { percent: 64 } },
    { path: 'resets available', kind: 'count', label: 'Resets available', value: { amount: 2, role: 'remaining' } },
    { path: 'expires', kind: 'expiry', label: 'expires', value: { at: local(2026, 11, 29, 12, 0) } },
  ]);
});

test('a signed-out page proposes nothing, whatever numbers sit on it', () => {
  const html = fixture('page-signed-out.html');
  assert.match(html, /500 credits left/, 'the wall does carry numbers');
  const r = readPage({ text: html, title: 'Sign in · Orbit', url: 'https://orbit.example/login?next=%2Fusage' }, { now: NOW });
  assert.equal(r.status, 'signed_out');
  assert.deepEqual(r.proposals, []);
});

test('a page with no numbers worth keeping proposes nothing', () => {
  const r = readPage({ text: fixture('page-nothing.txt'), title: 'Settings', url: 'https://orbit.example/settings' }, { now: NOW });
  assert.equal(r.status, 'nothing_found');
  assert.deepEqual(r.proposals, []);
});

// --- the shape every proposal has ---

test('every proposal is a row record_observations accepts', () => {
  for (const name of ['page-credits.txt', 'page-windows.html', 'page-grok-like.txt']) {
    for (const p of readPage({ text: fixture(name), title: '', url: 'https://example.com/' }, { now: NOW }).proposals) {
      assert.deepEqual(Object.keys(p), ['path', 'kind', 'label', 'value'], name);
      assert.ok(KINDS.includes(p.kind), `${name}: ${p.kind}`);
      assert.match(p.path, /^[a-z0-9]+( [a-z0-9]+)*$/, `${name}: path is lowercase words`);
      assert.ok(p.label.length > 0 && p.label.length <= 80);
      assert.equal(typeof p.value, 'object');
    }
  }
});

test('paths stay the same from one visit to the next', () => {
  const monday = fixture('page-grok-like.txt');
  const friday = monday.replace('64%', '91%').replace('2 available', '1 available').replace('Dec 29', 'Jan 5');
  const paths = (t) => read(t).proposals.map((p) => p.path);
  assert.deepEqual(paths(friday), paths(monday));
  assert.equal(read(friday).proposals[0].value.percent, 91);
});

// --- balances and counts ---

test('credits and balances, in the ways pages write them', () => {
  assert.deepEqual(one('Credits remaining: 1,250'),
    { path: 'credits remaining', kind: 'balance', label: 'Credits remaining', value: { amount: 1250, role: 'remaining' } });
  assert.deepEqual(one('You have 1.5k credits available'),
    { path: 'credits available', kind: 'balance', label: 'credits available', value: { amount: 1500, role: 'remaining' } });
  assert.deepEqual(one('Balance: $4.20'),
    { path: 'balance', kind: 'balance', label: 'Balance', value: { amount: 4.2, role: 'remaining', currency: 'USD' } });
  assert.deepEqual(one('2,400 tokens used'),
    { path: 'tokens used', kind: 'balance', label: 'tokens used', value: { amount: 2400, role: 'used' } });
  assert.deepEqual(one('Monthly limit: 5,000 credits'),
    { path: 'monthly limit credits', kind: 'balance', label: 'Monthly limit credits', value: { amount: 5000, role: 'limit' } });
});

test('a bare number takes its name from the heading above it', () => {
  assert.deepEqual(one('Fast requests\n312 left'),
    { path: 'fast requests left', kind: 'count', label: 'Fast requests left', value: { amount: 312, role: 'remaining' } });
});

test('used and limit written as a pair become two rows', () => {
  const r = read('1,200 / 5,000 credits used');
  assert.deepEqual(r.proposals, [
    { path: 'credits used', kind: 'balance', label: 'credits used', value: { amount: 1200, role: 'used' } },
    { path: 'credits limit', kind: 'balance', label: 'credits limit', value: { amount: 5000, role: 'limit' } },
  ]);
  const left = read('38 of 50 messages remaining');
  assert.deepEqual(left.proposals.map((p) => [p.path, p.value.amount, p.value.role]),
    [['messages remaining', 38, 'remaining'], ['messages limit', 50, 'limit']]);
});

test('two numbers beside the same label get a suffix', () => {
  const r = read('Personal\n310 credits left\nTeam\n90 credits left\nShared\n12 credits left');
  assert.deepEqual(r.proposals.map((p) => [p.path, p.label, p.value.amount]), [
    ['credits left', 'credits left', 310],
    ['credits left 2', 'credits left 2', 90],
    ['credits left 3', 'credits left 3', 12],
  ]);
});

test('numbers that are not usage are left alone', () => {
  for (const t of [
    'Battery 99%', 'Member since 2024', 'Version 3.14.2', '© 2026 Orbit Labs', 'Call 555 0100',
    'Updated 5 minutes ago', 'GPT-4o', 'Claude 3.5 Sonnet', '12 new notifications', 'Step 2 of 4',
    '1080p video export', 'Showing 1-20 of 312 results',
  ]) {
    assert.deepEqual(read(t).proposals, [], t);
  }
});

// --- percent windows ---

test('percent used, in the ways pages write it', () => {
  assert.deepEqual(one("You've used 35% of your weekly limit"),
    { path: 'weekly limit', kind: 'window', label: 'weekly limit', value: { percent: 35 } });
  assert.deepEqual(one('Current session\n7% used'),
    { path: 'current session', kind: 'window', label: 'Current session', value: { percent: 7 } });
  assert.deepEqual(one('Daily quota: 12.5 %'),
    { path: 'daily quota', kind: 'window', label: 'Daily quota', value: { percent: 12.5 } });
  assert.deepEqual(one('80% used'),
    { path: 'usage', kind: 'window', label: 'usage', value: { percent: 80 } });
});

test('percent left is turned into percent used', () => {
  assert.equal(one('Weekly limit\n65% remaining').value.percent, 35);
  assert.equal(one('Opus: 100% available').value.percent, 0);
  assert.equal(one('12.5% of your monthly credits left').value.percent, 87.5);
  assert.deepEqual(read('140% used').proposals, [], 'a percent over 100 is not a window');
});

test('a reset on the line under a window is the window\'s reset', () => {
  const r = read('Weekly limit\nResets Jul 5 at 6:12 AM\n5% used');
  const win = r.proposals.find((p) => p.kind === 'window');
  assert.equal(win.value.resets_at, local(2027, 6, 5, 6, 12));
  const two = read('Session\n10% used\nResets in 2 hr 15 min\nWeek\n20% used\nResets in 3 days');
  assert.deepEqual(two.proposals.filter((p) => p.kind === 'window').map((p) => [p.path, p.value.percent, p.value.resets_at]), [
    ['session', 10, new Date(NOW + 135 * 60000).toISOString()],
    ['week', 20, new Date(NOW + 3 * 86400000).toISOString()],
  ]);
});

// --- times ---

test('relative resets are resolved against the clock that is passed in', () => {
  const at = (t, now = NOW) => readPage({ text: t, title: '', url: 'https://example.com/' }, { now }).proposals.find((p) => p.kind === 'reset_time')?.value.at;
  assert.equal(at('Resets in 3h 12m'), new Date(NOW + 192 * 60000).toISOString());
  assert.equal(at('Resets in 45 minutes'), new Date(NOW + 45 * 60000).toISOString());
  assert.equal(at('Resets in 2 days'), new Date(NOW + 2 * 86400000).toISOString());
  assert.equal(at('Resets in 1 day 4 hours'), new Date(NOW + 28 * 3600000).toISOString());
  assert.equal(at('Refreshes in 1 week'), new Date(NOW + 7 * 86400000).toISOString());
  const later = NOW + 5 * 3600000;
  assert.equal(at('Resets in 3h 12m', later), new Date(later + 192 * 60000).toISOString());
});

test('a time of day is today when it is still ahead, tomorrow when it has passed', () => {
  const at = (t) => one(t).value.at;
  assert.equal(at('Resets at 11:12 AM'), local(2026, 11, 18, 11, 12));
  assert.equal(at('Resets at 9:00 AM'), local(2026, 11, 19, 9, 0));
  assert.equal(at('Resets at 9 PM'), local(2026, 11, 18, 21, 0));
  assert.equal(at('Resets at 14:30'), local(2026, 11, 18, 14, 30));
  assert.equal(at('Resets tomorrow at 9 AM'), local(2026, 11, 19, 9, 0));
  assert.equal(at('Resets today at 5pm'), local(2026, 11, 18, 17, 0));
  assert.equal(at('Resets at 12:05 AM'), local(2026, 11, 19, 0, 5));
  assert.equal(at('Resets at 12:30 PM'), local(2026, 11, 18, 12, 30));
});

test('a weekday is the next one, and today only while its time is still ahead', () => {
  const at = (t) => one(t).value.at;
  assert.equal(at('Resets Tuesday 9:00 AM'), local(2026, 11, 22, 9, 0));
  assert.equal(at('Resets Friday at 6 PM'), local(2026, 11, 18, 18, 0), 'later today');
  assert.equal(at('Resets Friday at 9 AM'), local(2026, 11, 25, 9, 0), 'already passed today');
  assert.equal(at('Resets on Mon'), local(2026, 11, 21, 12, 0), 'a day with no time is kept as noon');
});

test('a date with no year is the next time that date comes round', () => {
  const at = (t) => one(t).value.at;
  assert.equal(at('Renews on Jan 3'), local(2027, 0, 3, 12, 0));
  assert.equal(at('Expires Dec 29'), local(2026, 11, 29, 12, 0));
  assert.equal(at('Expires December 18'), local(2026, 11, 18, 12, 0), 'today is still this year');
  assert.equal(at('Resets Jul 5 at 6:12 AM'), local(2027, 6, 5, 6, 12));
  assert.equal(at('Expires 29 December'), local(2026, 11, 29, 12, 0));
});

test('dates that state their year are taken as written', () => {
  assert.deepEqual(one('Next billing date: January 3, 2027'),
    { path: 'renews', kind: 'renewal', label: 'renews', value: { at: local(2027, 0, 3, 12, 0) } });
  assert.equal(one('Expires on 2026-12-29').value.at, local(2026, 11, 29, 12, 0));
  assert.equal(one('Valid until Dec 29, 2026').kind, 'expiry');
  assert.equal(one('Your plan renews on 3 Jan 2027').value.at, local(2027, 0, 3, 12, 0));
  assert.equal(one('Resets at 9:00 AM UTC').value.at, new Date(Date.UTC(2026, 11, 18, 9, 0) > NOW ? Date.UTC(2026, 11, 18, 9, 0) : Date.UTC(2026, 11, 19, 9, 0)).toISOString());
});

test('the words say which kind of date it is', () => {
  const kind = (t) => one(t).kind;
  assert.equal(kind('Resets Dec 29'), 'reset_time');
  assert.equal(kind('Refills on Dec 29'), 'reset_time');
  assert.equal(kind('Renews Dec 29'), 'renewal');
  assert.equal(kind('Next payment on Dec 29'), 'renewal');
  assert.equal(kind('Expires Dec 29'), 'expiry');
  assert.equal(kind('Credits expire on Dec 29'), 'expiry');
  assert.deepEqual(read('Renews monthly').proposals, []);
  assert.deepEqual(read('Resets weekly').proposals, []);
  assert.deepEqual(read('Expired').proposals, []);
});

// --- plan and price ---

test('the plan name, in the ways pages write it', () => {
  const plan = (t) => read(t).proposals.find((p) => p.kind === 'plan')?.value.text;
  assert.equal(plan('Plan: Pro'), 'Pro');
  assert.equal(plan('Current plan\nSuperGrok Heavy'), 'SuperGrok Heavy');
  assert.equal(plan("You're on the Max plan"), 'Max');
  assert.equal(plan('Subscription: Google AI Pro'), 'Google AI Pro');
  assert.equal(plan('Pro plan'), 'Pro');
  assert.equal(plan('Choose a plan'), undefined);
  assert.equal(plan('Plan: jane.roe@example.com'), undefined);
  // A comparison table lists every plan; none of them is said to be this one.
  assert.equal(plan('Free plan\nPro plan\nTeam plan'), undefined);
});

test('a price with its period', () => {
  assert.deepEqual(one('$20/month'),
    { path: 'price per month', kind: 'price', label: 'price per month', value: { amount: 20, currency: 'USD' } });
  assert.deepEqual(one('€199.99 per year'),
    { path: 'price per year', kind: 'price', label: 'price per year', value: { amount: 199.99, currency: 'EUR' } });
  assert.deepEqual(one('£8 / mo'),
    { path: 'price per month', kind: 'price', label: 'price per month', value: { amount: 8, currency: 'GBP' } });
  assert.deepEqual(read('$20').proposals, [], 'a bare amount of money with no name is not kept');
});

// --- what is never kept ---

const HOSTILE = [
  'jane.roe@example.com has 310 credits left',
  'Signed in as Jane Roe',
  'Jane Roe 42% used',
  'Welcome back, Jane Roe',
  '55% used',
  "Jane's workspace: 12 seats used",
  'Hi Jane you have 90 tokens left',
  'Account owner: Jane Roe · 4 seats available',
  'Plan: Jane Roe',
  'Jane Roe plan',
  'API key sk-live-9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c credits left 5',
  'Token ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8 40% used',
  'Org 3f2b8c1e-5d4a-4b7e-9c1d-2a6f8e0b7c55 requests left 70',
  'https://orbit.example/u/jane-roe/usage?token=abc123def456 credits left 8',
  'user_2aB9xQ7Lm4Tz usage 12%',
  'Roe, Jane: 15 credits remaining',
].join('\n');

test('an email address, a person\'s name and anything that looks like a key are never kept', () => {
  const r = read(HOSTILE);
  assert.ok(r.proposals.length >= 8, 'the numbers themselves are still read');
  const kept = JSON.stringify(r.proposals);
  for (const banned of ['jane', 'roe', '@', 'example.com', 'sk-live', 'ghp_', '9f8a7b6c', '3f2b8c1e', 'https://', 'abc123def456', 'user_2ab9']) {
    assert.ok(!kept.toLowerCase().includes(banned), `kept ${banned}: ${kept}`);
  }
  assert.equal(r.proposals.find((p) => p.kind === 'plan'), undefined);
});

test('nothing but the proposals comes back: no page text, no title, no address beyond the host', () => {
  const r = readPage({ text: fixture('page-credits.txt'), title: 'Billing for Jane Roe', url: 'https://app.lumen.example/billing/acct_8812?session=xyz#frag' }, { now: NOW });
  assert.deepEqual(Object.keys(r).sort(), ['host', 'proposals', 'status']);
  const out = JSON.stringify(r);
  for (const banned of ['Jane', 'jane.roe', 'acct_8812', 'session=xyz', 'sk-live', 'Invite link', 'Workspace ID']) {
    assert.ok(!out.includes(banned), banned);
  }
});

test('a very long page is capped at 40 proposals', () => {
  assert.equal(MAX_PROPOSALS, 40);
  const many = Array.from({ length: 120 }, (_, i) => `Pool ${i + 1}\n${i + 1} credits left`).join('\n');
  const r = read(many);
  assert.equal(r.proposals.length, 40);
  assert.equal(r.status, 'ok');
});

// --- signed out ---

test('looksSignedOut: sign-in walls', () => {
  for (const t of [
    'Sign in to continue',
    'Log in to your account\nEmail\nPassword\nLog in',
    'Your session has expired. Please sign in again.',
    'Welcome back\nEmail address\nPassword\nForgot password?\nContinue',
    'Orbit\nPricing\nLog in\nSign up\nThe fastest way to make video\n$20/month',
    'You have been signed out.',
    'Continue with Google\nContinue with Apple\nContinue with email',
  ]) {
    assert.equal(looksSignedOut(t), true, t);
  }
  assert.equal(looksSignedOut(fixture('page-signed-out.html')), true);
  assert.equal(looksSignedOut('Loading…', { title: 'Log in | Orbit' }), true);
  assert.equal(looksSignedOut('', { url: 'https://accounts.example.com/signin?continue=x' }), true);
});

test('looksSignedOut: pages that are signed in', () => {
  for (const name of ['page-credits.txt', 'page-windows.html', 'page-grok-like.txt', 'page-nothing.txt']) {
    assert.equal(looksSignedOut(fixture(name)), false, name);
  }
  for (const t of [
    'Weekly usage 64%\nSign out',
    'Security\nPassword\nChange password\nTwo-factor sign in\nLog out',
    'Usage\n310 credits left',
    '',
  ]) {
    assert.equal(looksSignedOut(t), false, t);
  }
  assert.equal(looksSignedOut(null), false);
});

test('odd input is an empty answer, never a throw', () => {
  for (const input of [undefined, null, {}, { text: null }, { text: 42 }, { text: '', url: 'not a url' }, { text: 'x'.repeat(10), url: 'chrome://extensions' }]) {
    const r = readPage(input, { now: NOW });
    assert.equal(r.status, 'nothing_found');
    assert.deepEqual(r.proposals, []);
  }
  assert.equal(readPage({ text: 'x', url: 'chrome://extensions' }).host, '');
  assert.equal(readPage({ text: '310 credits left', url: 'https://Example.COM:8443/a' }).host, 'example.com');
});
