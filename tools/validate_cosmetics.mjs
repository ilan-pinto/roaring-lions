// GH-1416 C1: the cross-file rules for data/cosmetics/*.json, data/store/shelf.json and data/store/shipped.lock that the two schemas
// (cosmetic.schema.json, store_item.schema.json) cannot see. Its own module for the reason every validate_*.mjs is one: validate_data.mjs
// runs its whole sweep at import time and exits, so a test cannot import it. The never-power guard it serves is
// docs/superpowers/specs/2026-11-15-cosmetics-shelf-design.md section 5 (C1 the closed schema, C5 a grant is only a cosmetic, C7's lock half).
//
//   - a cosmetic's id is its file's name, and no two files share one;
//   - `label` and `blurb` are keys in en.json, and the id inside each key is the cosmetic's own;
//   - no two cosmetics of one kind name the same art id (a banner and a badge may share a word);
//   - every shelf item grants exactly one cosmetic that exists, an item's id is the cosmetic it grants (the first shelf sells one thing per
//     SKU), no cosmetic is granted by two items, and no cosmetic is left off the shelf (an item nobody can buy is dead data);
//   - data/store/shipped.lock is one id per line, sorted, unique, `#` comments and blanks aside, and EVERY id in it is still a cosmetic and
//     still on the shelf: a catalogue cannot drop an id it has already listed there (a member who owns one keeps it, C7).
//
// What it does NOT do, on purpose: it does not check that a kind's art exists. A crest's SVG and preset, a badge's SVG and a banner's
// diorama variant land in their own slices (C3, C4, C5), and each adds its own check beside the art, so a slice cannot ship a cosmetic
// whose picture is missing and a slice that has not shipped its art cannot be blocked by one that has not.

const ID = /^[a-z][a-z0-9_]{0,47}$/;

/**
 * @param {string} text the contents of data/store/shipped.lock
 * @returns {{ ids: string[], failures: string[] }}
 */
export function parseLock(text) {
  const failures = [];
  const ids = [];
  String(text)
    .split(/\r?\n/)
    .forEach((raw, i) => {
      const line = raw.trim();
      if (line === '' || line.startsWith('#')) return;
      if (line !== raw) failures.push(`shipped.lock line ${i + 1}: "${raw}" has leading or trailing space`);
      if (!ID.test(line)) failures.push(`shipped.lock line ${i + 1}: "${line}" is not a cosmetic id`);
      ids.push(line);
    });
  return { ids, failures };
}

/**
 * @param {{ cosmetics: { file: string, doc: any }[], shelf: { file: string, doc: any } | null, lock: string | null, en: Record<string, string> }} input
 * @returns {string[]} one line per failure
 */
export function cosmeticFailures({ cosmetics, shelf, lock, en }) {
  const out = [];
  const has = (key) => Object.hasOwn(en, key);
  const byId = new Map();
  const artSeen = new Map();
  for (const { file, doc } of cosmetics) {
    if (!doc || typeof doc !== 'object') continue; // the schema check reports it
    const stem = String(file).replace(/^.*[\\/]/, '').replace(/\.json$/, '');
    if (doc.id !== stem) out.push(`${file}: id "${doc.id}" is not its filename "${stem}"`);
    if (byId.has(doc.id)) out.push(`${file}: a second cosmetic with id "${doc.id}" (after ${byId.get(doc.id)})`);
    else byId.set(doc.id, file);
    for (const [field, tail] of [['label', 'name'], ['blurb', 'blurb']]) {
      const key = doc[field];
      if (typeof key !== 'string') continue;
      if (!has(key)) out.push(`${file}: ${field} key "${key}" is not in en.json`);
      if (key !== `shelf.item.${doc.id}.${tail}`) out.push(`${file}: ${field} key "${key}" is not shelf.item.${doc.id}.${tail}`);
    }
    for (const art of Array.isArray(doc.art) ? doc.art : []) {
      const k = `${doc.kind}/${art}`;
      if (artSeen.has(k)) out.push(`${file}: ${doc.kind} art "${art}" is already used by ${artSeen.get(k)}`);
      else artSeen.set(k, file);
    }
  }

  const sold = new Set();
  if (!shelf || !shelf.doc || typeof shelf.doc !== 'object') {
    out.push('data/store/shelf.json: missing or not an object');
  } else {
    const granted = new Map();
    const items = Array.isArray(shelf.doc.items) ? shelf.doc.items : [];
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      if (sold.has(item.id)) out.push(`${shelf.file}: a second shelf item with id "${item.id}"`);
      sold.add(item.id);
      const grants = Array.isArray(item.grants) ? item.grants : [];
      for (const g of grants) {
        const m = /^cosmetic:(.+)$/.exec(String(g));
        if (!m) {
          out.push(`${shelf.file}: item "${item.id}" grants "${g}", and a shelf item grants only cosmetic:<id>`);
          continue;
        }
        if (!byId.has(m[1])) out.push(`${shelf.file}: item "${item.id}" grants cosmetic "${m[1]}", which is not in data/cosmetics`);
        if (m[1] !== item.id) out.push(`${shelf.file}: item "${item.id}" grants "${m[1]}", and an item's id is the cosmetic it grants`);
        if (granted.has(m[1])) out.push(`${shelf.file}: cosmetic "${m[1]}" is granted by "${granted.get(m[1])}" and again by "${item.id}"`);
        else granted.set(m[1], item.id);
      }
    }
    for (const id of byId.keys()) {
      if (!granted.has(id)) out.push(`${shelf.file}: cosmetic "${id}" is on no shelf item`);
    }
  }

  if (lock === null) {
    out.push('data/store/shipped.lock: missing');
  } else {
    const { ids, failures } = parseLock(lock);
    out.push(...failures);
    for (let i = 1; i < ids.length; i++) {
      if (ids[i] === ids[i - 1]) out.push(`shipped.lock: "${ids[i]}" is listed twice`);
      else if (ids[i] < ids[i - 1]) out.push(`shipped.lock: "${ids[i]}" is out of order after "${ids[i - 1]}" (sorted, so a merge cannot hide a removal)`);
    }
    for (const id of ids) {
      if (!byId.has(id)) out.push(`shipped.lock: "${id}" is no longer a cosmetic in data/cosmetics (a shipped id is never dropped)`);
      else if (!sold.has(id)) out.push(`shipped.lock: "${id}" is no longer on the shelf (a shipped id is never dropped)`);
    }
  }
  return out;
}
