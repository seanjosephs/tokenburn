// Tokenburn — gemini.google.com passive usage reader.
// Honest v1: reads the usage surface WHEN THE USER VISITS it — no synthetic
// navigation, no alarms that open tabs. "Last read when you last visited."
//
// The script ships a small TEXT excerpt (lines near usage words) to the
// service worker; parsing lives in src/lib/gemini.js (pure, tested). Zero DOM
// mutation; nothing is injected into the page.
(() => {
  'use strict';
  const RELEVANT = /%|hour|week|usage|limit|reset/i;
  const MUST_HAVE = /\d{1,3}(?:\.\d+)?\s*%/; // no percent, nothing to read
  const MIN_SEND_GAP_MS = 15_000;
  let lastSent = 0;
  let lastExcerpt = '';

  // Lines near usage words, capped — never the whole page.
  function excerpt() {
    const text = document.body ? document.body.innerText || '' : '';
    if (!MUST_HAVE.test(text)) return '';
    const lines = text.split('\n');
    const keep = new Set();
    lines.forEach((line, i) => {
      if (!RELEVANT.test(line)) return;
      for (let j = Math.max(0, i - 3); j <= Math.min(lines.length - 1, i + 3); j++) keep.add(j);
    });
    return lines.filter((_, i) => keep.has(i)).join('\n').slice(0, 6000);
  }

  function maybeSend() {
    try {
      const now = Date.now();
      if (now - lastSent < MIN_SEND_GAP_MS) return;
      const text = excerpt();
      if (!text || text === lastExcerpt) return;
      lastSent = now;
      lastExcerpt = text;
      chrome.runtime.sendMessage({ type: 'tokentool:gemini-usage', text, capturedAt: now })
        .catch(() => { /* worker asleep/extension reloaded */ });
    } catch { /* never break the page */ }
  }

  let timer = null;
  const debounced = () => {
    clearTimeout(timer);
    timer = setTimeout(maybeSend, 2000);
  };

  // Initial read (SPA content lands late), then react to DOM changes only.
  setTimeout(maybeSend, 3000);
  const mo = new MutationObserver(debounced);
  if (document.body) mo.observe(document.body, { childList: true, subtree: true, characterData: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) debounced(); });
})();
