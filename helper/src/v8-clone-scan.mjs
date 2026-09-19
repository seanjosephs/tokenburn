// v8-clone-scan.mjs — targeted scanner for Chromium's V8 structured-clone
// (ValueSerializer) byte format, as used by Claude Desktop's IndexedDB blob
// storage (~/Library/Application Support/Claude/IndexedDB/.../.blob/**).
//
// This is NOT a general deserializer. It does not walk object/array nesting —
// it scans a buffer for exact [tag, varint-length, literal key bytes]
// matches for a small set of known field names, then decodes the single
// primitive value immediately following each match. That's sufficient for
// pulling specific fields out of a huge, mixed persisted-cache blob without
// needing to understand the rest of the object graph (React Query's own
// cache internals, conversation history, etc. are never touched).
//
// Tag values below are taken verbatim from v8/src/objects/value-serializer.cc
// (SerializationTag enum) and confirmed empirically against real bytes from
// Claude Desktop's own IndexedDB blob — see project memory
// claude-desktop-indexeddb-ratelimit-source.md for the verification trail.
// Strings are never backreferenced/deduped by V8 (confirmed from source), so
// an exact tag+length+content match is unambiguous — no need to track a
// backreference id table.
//
// Zero dependencies — Node built-ins only.

const TAG = {
  DOUBLE: 0x4e, // 'N'
  ONE_BYTE_STRING: 0x22, // '"'  (Latin1)
  UTF8_STRING: 0x53, // 'S'
  TRUE: 0x54, // 'T'
  FALSE: 0x46, // 'F'
  NULL: 0x30, // '0'
};

function readVarint(buf, pos) {
  let result = 0;
  let shift = 0;
  let i = pos;
  for (;;) {
    if (i >= buf.length) return null;
    const b = buf[i];
    i += 1;
    result |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) break;
    shift += 7;
    if (shift > 28) return null; // guard against a runaway/corrupt varint
  }
  return { value: result, end: i };
}

/**
 * Decode a single primitive value at `pos`. Only handles the types this
 * scanner actually needs (double, string, bool, null) — anything else
 * (objects, arrays, dates, maps...) is reported as `unknown` rather than
 * guessed at, since we never need to recurse into them.
 * @returns {{type: string, value: any, end: number}|null} null on truncation.
 */
export function readValueAt(buf, pos) {
  if (pos >= buf.length) return null;
  const tag = buf[pos];
  if (tag === TAG.DOUBLE) {
    if (pos + 9 > buf.length) return null;
    return { type: 'double', value: buf.readDoubleLE(pos + 1), end: pos + 9 };
  }
  if (tag === TAG.ONE_BYTE_STRING || tag === TAG.UTF8_STRING) {
    const len = readVarint(buf, pos + 1);
    if (!len) return null;
    const { value: n, end: contentStart } = len;
    if (n < 0 || n > 4096 || contentStart + n > buf.length) return null;
    const raw = buf.subarray(contentStart, contentStart + n);
    const value = tag === TAG.UTF8_STRING ? raw.toString('utf8') : raw.toString('latin1');
    return { type: 'string', value, end: contentStart + n };
  }
  if (tag === TAG.TRUE) return { type: 'bool', value: true, end: pos + 1 };
  if (tag === TAG.FALSE) return { type: 'bool', value: false, end: pos + 1 };
  if (tag === TAG.NULL) return { type: 'null', value: null, end: pos + 1 };
  return { type: 'unknown', value: undefined, end: pos + 1 };
}

/**
 * Find every position in `buf` where an exact one-byte-string (or utf8
 * string) key equal to `key` appears — tag byte + varint length that equals
 * key.length + the literal key bytes, no more, no less. This is what makes
 * the scan safe against false positives: `key` appearing as a mere substring
 * of some unrelated longer string (very common in a large mixed blob) never
 * matches, because the length byte won't agree.
 * @param {Buffer} buf
 * @param {string} key  ASCII/Latin1 field name to search for
 * @param {{from?: number, to?: number}} [range]  bound the search window
 * @returns {number[]} value-start offsets (immediately after the matched key)
 */
export function findKeyMatches(buf, key, range = {}) {
  const from = Math.max(0, range.from ?? 0);
  const to = Math.min(buf.length, range.to ?? buf.length);
  const keyBuf = Buffer.from(key, 'latin1');
  const n = keyBuf.length;
  const hits = [];
  let searchFrom = from;
  for (;;) {
    const idx = buf.indexOf(keyBuf, searchFrom);
    if (idx === -1 || idx + n > to) break;
    searchFrom = idx + 1;
    const tagPos = idx - 2; // tag byte, then a 1-byte varint length (n < 128 for every field we care about)
    if (tagPos < from) continue;
    const tag = buf[tagPos];
    if (tag !== TAG.ONE_BYTE_STRING && tag !== TAG.UTF8_STRING) continue;
    if (buf[tagPos + 1] !== n) continue; // length must match exactly, single-byte varint
    hits.push(idx + n); // value starts right after the key content
  }
  return hits;
}

/**
 * Convenience: find the first key match and decode the value right after it,
 * optionally requiring the decoded type to be one of `types`.
 * @returns {{value: any, type: string}|null}
 */
export function findFieldValue(buf, key, { range, types } = {}) {
  const hits = findKeyMatches(buf, key, range);
  for (const valuePos of hits) {
    const decoded = readValueAt(buf, valuePos);
    if (!decoded) continue;
    if (types && !types.includes(decoded.type)) continue;
    return { value: decoded.value, type: decoded.type };
  }
  return null;
}
