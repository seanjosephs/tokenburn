// Tokenburn — Google Flow (labs.google) passive credits reader.
// Honest v1: reads the credits counter WHEN THE USER VISITS Flow — no
// synthetic navigation, no background polling of Google. "Last read when you
// last visited."
//
// Ships a small TEXT excerpt (lines near "credit") to the service worker;
// parsing lives in src/lib/flow.js (pure, tested). Zero DOM mutation.
(() => {
  'use strict';
  const ANCHOR = /credit/i;
  const MIN_SEND_GAP_MS = 15_000;
  let lastSent = 0;
  let lastExcerpt = '';

  function excerpt() {
    const text = document.body ? document.body.innerText || '' : '';
    if (!ANCHOR.test(text)) return '';
    const lines = text.split('\n');
    const keep = new Set();
    lines.forEach((line, i) => {
      if (!ANCHOR.test(line)) return;
      for (let j = Math.max(0, i - 2); j <= Math.min(lines.length - 1, i + 2); j++) keep.add(j);
    });
    return lines.filter((_, i) => keep.has(i)).join('\n').slice(0, 4000);
  }

  function maybeSend() {
    try {
      const now = Date.now();
      if (now - lastSent < MIN_SEND_GAP_MS) return;
      const text = excerpt();
      if (!text || text === lastExcerpt) return;
      lastSent = now;
      lastExcerpt = text;
      chrome.runtime.sendMessage({ type: 'tokentool:flow-credits', text, capturedAt: now })
        .catch(() => { /* worker asleep/extension reloaded */ });
    } catch { /* never break the page */ }
  }

  let timer = null;
  const debounced = () => {
    clearTimeout(timer);
    timer = setTimeout(maybeSend, 2000);
  };

  setTimeout(maybeSend, 3000);
  const mo = new MutationObserver(debounced);
  if (document.body) mo.observe(document.body, { childList: true, subtree: true, characterData: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) debounced(); });
})();
