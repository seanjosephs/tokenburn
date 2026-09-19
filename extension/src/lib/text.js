// Shared text utilities for the DOM-scrape parsers (gemini, flow).
// The content scripts ship page TEXT (innerText excerpts), never DOM nodes,
// so these parsers stay pure string processing — node --test safe.

// Rough innerText for tests / defensive re-parse: strip script/style, turn
// block boundaries + <br> into newlines, drop tags, decode common entities.
export function htmlToText(html) {
  return String(html)
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|header|footer|ul|ol|table)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .split('\n')
    .map((l) => l.replace(/[ \t\r\f]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

// Content scripts pass innerText; fixtures/tests may pass raw HTML.
export function asText(input) {
  const s = String(input ?? '');
  return /<[a-z!/]/i.test(s) ? htmlToText(s) : s;
}

// All matches of re (forced global) with indices.
export function findAll(text, re) {
  const flags = re.flags.includes('g') ? re.flags : re.flags + 'g';
  const r = new RegExp(re.source, flags);
  const out = [];
  let m;
  while ((m = r.exec(text)) !== null) {
    out.push({ match: m, index: m.index });
    if (m.index === r.lastIndex) r.lastIndex++; // zero-width guard
  }
  return out;
}

// The re match nearest to anchorIndex within maxDist chars, else null.
// Text-anchored proximity beats brittle class-name selectors: the scrape
// survives DOM reshuffles as long as the words stay near each other.
export function nearestMatch(text, re, anchorIndex, maxDist = 200) {
  let best = null;
  for (const c of findAll(text, re)) {
    const dist = Math.abs(c.index - anchorIndex);
    if (dist <= maxDist && (best === null || dist < best.dist)) best = { ...c, dist };
  }
  return best;
}

// Short excerpt around an index — stored in readings.raw for debugging.
export function excerptAround(text, index, radius = 80) {
  const start = Math.max(0, index - radius);
  return text.slice(start, index + radius).replace(/\s+/g, ' ').trim();
}
