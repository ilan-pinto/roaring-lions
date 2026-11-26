// Release-note fragments (Q8, 24 Nov 2026): the pure fold. A PR may write its own data/release-notes/next.d/GH-<issue>.json
// (the three sections of next.json, no "version" or "version": "next") instead of touching the hot next.json; the release
// cut, the promotion preview, decide_version and release:align all read the FOLD of next.json plus the fragments.
//
//   order: next.json's entries first, then each fragment by issue number, ascending NUMERICALLY (GH-9 before GH-10;
//          a tie on the number, GH-7 and GH-07, falls back to the file name);
//   dedupe: an entry word for word equal to one already in the same section is dropped (the first stays) and reported;
//   never: an entry's text is changed.
//
// Pure: no filesystem. The cut (release-notes-md.mjs) and the readers pass the parsed documents in.

/** The fragment directory, relative to the repository root. */
export const FRAGMENT_DIR = 'data/release-notes/next.d';

/** A fragment's file name. */
export const FRAGMENT_NAME = /^GH-(\d+)\.json$/;

/** The sections, in the order the panel and the release show them. */
export const FOLD_SECTIONS = /** @type {const} */ (['units', 'rules', 'fixes']);

/**
 * @param {unknown} doc
 * @param {string} key
 * @returns {string[]}
 */
function entriesOf(doc, key) {
  const v = typeof doc === 'object' && doc !== null ? /** @type {Record<string, unknown>} */ (doc)[key] : undefined;
  return Array.isArray(v) ? v.filter((e) => typeof e === 'string') : [];
}

/**
 * The fragments in fold order. Throws on a name that is not GH-<digits>.json, naming it.
 *
 * @param {readonly { name: string, doc: unknown }[]} fragments
 * @returns {{ name: string, doc: unknown }[]}
 */
export function orderFragments(fragments) {
  const keyed = fragments.map((f) => {
    const m = FRAGMENT_NAME.exec(f.name);
    if (!m) throw new Error(`release-notes: the fragment "${f.name}" must be named GH-<issue>.json`);
    return { f, n: BigInt(m[1]) };
  });
  keyed.sort((a, b) => (a.n < b.n ? -1 : a.n > b.n ? 1 : a.f.name < b.f.name ? -1 : a.f.name > b.f.name ? 1 : 0));
  return keyed.map((k) => k.f);
}

/**
 * @param {unknown} nextJson the parsed next.json (or null: none)
 * @param {readonly { name: string, doc: unknown }[]} fragments the parsed next.d files
 * @returns {{ units: string[], rules: string[], fixes: string[], duplicates: { section: string, entry: string, from: string }[], fromFragments: number }}
 *   `duplicates` lists each dropped entry with the file it came from; `fromFragments` counts the entries kept from fragments.
 */
export function foldNotes(nextJson, fragments) {
  const ordered = orderFragments(fragments);
  /** @type {{ section: string, entry: string, from: string }[]} */
  const duplicates = [];
  let fromFragments = 0;
  /** @type {Record<string, string[]>} */
  const out = { units: [], rules: [], fixes: [] };
  for (const section of FOLD_SECTIONS) {
    /** @type {Set<string>} */
    const seen = new Set();
    /** @type {[string, unknown, boolean][]} */
    const sources = [['next.json', nextJson, false], ...ordered.map((f) => /** @type {[string, unknown, boolean]} */ ([f.name, f.doc, true]))];
    for (const [from, doc, isFragment] of sources) {
      for (const entry of entriesOf(doc, section)) {
        if (seen.has(entry)) {
          duplicates.push({ section, entry, from });
          continue;
        }
        seen.add(entry);
        out[section].push(entry);
        if (isFragment) fromFragments += 1;
      }
    }
  }
  return { units: out.units, rules: out.rules, fixes: out.fixes, duplicates, fromFragments };
}
