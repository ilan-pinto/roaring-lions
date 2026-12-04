// GH-1416 C1: the cross-file rules for data/cosmetics/*.json that cosmetic.schema.json cannot see. Its own module for the reason every
// validate_*.mjs is one: validate_data.mjs runs its whole sweep at import time and exits, so a test cannot import it. The never-power guard
// it serves is docs/superpowers/specs/2026-11-15-cosmetics-shelf-design.md section 5 (C1 the closed schema).
//
//   - a cosmetic's id is its file's name, and no two files share one;
//   - `label` and `blurb` are keys in en.json, and the id inside each key is the cosmetic's own;
//   - no two cosmetics of one kind name the same art id (a banner and a badge may share a word).
//
// The shelf that sold them (data/store/shelf.json, its schema and shipped.lock) is gone: the game is sold once and has no store (the lead,
// 4 Dec 2026, GH-2043), and tools/src/no_paid_surface.test.ts fails if any of it comes back. The cosmetics themselves stay, because the
// avatar resolution and the account server (GH-2046) still read them.
//
// What it does NOT do, on purpose: it does not check that a kind's art exists. A crest's SVG and preset, a badge's SVG and a banner's
// diorama variant each carry their own check beside the art.

const ID = /^[a-z][a-z0-9_]{0,47}$/;

/**
 * @param {{ cosmetics: { file: string, doc: any }[], en: Record<string, string> }} input
 * @returns {string[]} one line per failure
 */
export function cosmeticFailures({ cosmetics, en }) {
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
  return out;
}
