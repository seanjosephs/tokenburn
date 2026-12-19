// Tokenburn: the "Find my tools" card in Settings, pure logic.
//
// POST /helper/discover returns what the helper found on this machine
// (helper/src/discover.mjs documents the shape). This turns it into rows a
// card can list: what was found, how its dials get filled, and whether there
// is anything to add. app.js renders; nothing here touches the DOM, React or
// the network, and it imports nothing.
//
// Copy rules for every string in this file: describe the machine and the
// tool, never the person; plain sentences; no em dashes.

// How a tool's dials get filled, as a short label.
export const FEED_LABELS = {
  automatic: "Auto-fed",
  needs_key: "Needs an API key",
  page: "From its page",
  manual: "Typed in",
};

const FEED_SENTENCES = {
  automatic: "Fills its dials on its own.",
  needs_key: "Fills its dials once an API key is saved in the helper config. Until then, Capture this page or type it in.",
  page: "No automatic reader for this yet. Capture this page or type it in.",
  manual: "Its numbers are typed in.",
};

// ["a", "b", "c"] -> "a, b and c"
const listed = (parts) =>
  parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;

// "deepseek API key saved" reads as "deepseek API key" in a list that ends "found".
const evidencePhrase = (e) => String(e?.label ?? "").replace(/ saved$/, "").trim();

function summaryFor(found, feed) {
  const parts = (Array.isArray(found.evidence) ? found.evidence : []).map(evidencePhrase).filter(Boolean);
  const what = parts.length ? `${listed(parts)} found.` : "Found on this machine.";
  // A typed-in tool has a reason only the helper knows (its command-line tool
  // is not here, or its reader is turned off), so its note is the sentence.
  const note = typeof found.note === "string" ? found.note.trim() : "";
  const how = feed === "manual" && note ? note : FEED_SENTENCES[feed];
  return `${what} ${how}`;
}

// Not on the board first, then the ones whose place is unknown, then the rest.
const rank = (onBoard) => (onBoard === false ? 0 : onBoard === true ? 2 : 1);

/**
 * Rows for the card, not-on-the-board first, otherwise in the helper's order.
 * @param {object|null} discoverResult  the body of POST /helper/discover
 * @param {Array<{slug: string, name?: string}>|null} catalog  tool_catalog rows;
 *   null or empty while it has not loaded
 * @returns {Array<{slug, name, summary, action: 'add'|'none', feedLabel, onBoard}>}
 *   action is 'add' only for a tool that is known to be off the board and that
 *   the catalog has a preset for.
 */
export function findMyToolsRows(discoverResult, catalog) {
  const found = Array.isArray(discoverResult?.found) ? discoverResult.found : [];
  const presets = Array.isArray(catalog) && catalog.length
    ? new Map(catalog.filter((c) => c?.slug).map((c) => [c.slug, c]))
    : null;
  return found
    .filter((f) => f && typeof f.slug === "string" && f.slug)
    .map((f, i) => {
      const feed = Object.prototype.hasOwnProperty.call(FEED_LABELS, f.feed) ? f.feed : "manual";
      const onBoard = f.onBoard === true ? true : f.onBoard === false ? false : null;
      const addable = onBoard === false && (!presets || presets.has(f.slug));
      return {
        i,
        row: {
          slug: f.slug,
          name: presets?.get(f.slug)?.name || f.name || f.slug,
          summary: summaryFor(f, feed),
          action: addable ? "add" : "none",
          feedLabel: FEED_LABELS[feed],
          onBoard,
        },
      };
    })
    .sort((a, b) => rank(a.row.onBoard) - rank(b.row.onBoard) || a.i - b.i)
    .map((x) => x.row);
}

/**
 * The line to show when the search turned up nothing to add, or null when
 * there are rows worth listing (something off the board, or a board whose
 * state is unknown).
 */
export function findMyToolsEmpty(result) {
  const found = Array.isArray(result?.found) ? result.found.filter(Boolean) : [];
  if (!found.length) return "Nothing on this machine matches a tool in the catalog.";
  if (found.every((f) => f.onBoard === true)) return "Everything found on this machine is already on the board.";
  return null;
}
