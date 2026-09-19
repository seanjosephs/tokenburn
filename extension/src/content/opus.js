// Tokenburn — Agent Opus passive credits reader.
(() => {
  'use strict';
  const MIN_SEND_GAP_MS = 15_000;
  let lastSent = 0;
  let lastExcerpt = '';

  function excerpt() {
    return document.body ? (document.body.innerText || '').slice(0, 4000) : '';
  }

  function maybeSend() {
    try {
      const now = Date.now();
      if (now - lastSent < MIN_SEND_GAP_MS) return;
      const text = excerpt();
      if (!text || text === lastExcerpt) return;
      lastSent = now;
      lastExcerpt = text;
      chrome.runtime.sendMessage({ type: 'tokentool:opus-credits', text, capturedAt: now })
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
