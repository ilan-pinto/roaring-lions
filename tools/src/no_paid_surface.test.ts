// GH-2043: the game is sold once (the lead, 4 Dec 2026), so the client offers nothing for money. Paid coin packs, the purchases flag and
// the cosmetics shelf (GH-1416) are gone, and this file fails if any of them comes back.
//
// What "comes back" looks like, and which test sees it:
//   - a coin pack or the flag, as code: an identifier the removed code was named by turns up in a source file (the scan below);
//   - a shelf item, as data: a catalogue file in data/store/ (which holds the store page copy, .md, and nothing else), a store-item schema,
//     or the buy rule that spent paid coins on a cosmetic;
//   - a pack or the cosmetics tab on the screen: the Stores' own spec (packages/app/src/ui/stores.test.ts) mounts it and finds neither;
//   - a paid balance: packages/app/src/roar-wallet.test.ts reads a file that claims paid coins and gets 0.
// Every check here has a constructed input that makes it fail, run once and shown red in the PR that added it.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');

/** Names the removed code had. A source file that holds one has put a paid surface back (or left one behind). */
const BANNED_IDENTIFIERS = ['PURCHASES_OPEN', 'COIN_PACKS', 'CoinPack', 'packBonusPercent', 'usdCents', 'storeShelf', 'buyCosmetic'];

/** Files that may not exist: the shelf's catalogue, its schema, its lock and the rule that sold a cosmetic for paid coins. */
const BANNED_FILES = [
  'data/store/shelf.json',
  'data/store/shipped.lock',
  'data/schemas/store_item.schema.json',
  'packages/economy/src/cosmetic-buy.ts',
  'packages/economy/src/cosmetic-buy.test.ts',
];

const SKIP_DIRS = new Set(['node_modules', 'dist', 'coverage', '.git', '.superpowers']);
const SOURCE = /\.(ts|tsx|mts|mjs|js|css|json)$/;

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('dist-')) walk(join(dir, e.name), out);
    } else if (SOURCE.test(e.name)) out.push(join(dir, e.name));
  }
  return out;
}

/** The scan: every `file: identifier` pair in `files` that names a banned identifier as a whole word. */
export function paidSurfaceHits(files: readonly { path: string; text: string }[], identifiers: readonly string[] = BANNED_IDENTIFIERS): string[] {
  const hits: string[] = [];
  for (const { path, text } of files) {
    for (const id of identifiers) if (new RegExp(`\\b${id}\\b`).test(text)) hits.push(`${path}: ${id}`);
  }
  return hits.sort();
}

/** The JSON files a store directory holds: the store page copy is Markdown, so any `.json` here is a catalogue. */
export function storeCatalogues(names: readonly string[]): string[] {
  return names.filter((n) => n.endsWith('.json') || n.endsWith('.lock')).sort();
}

describe('GH-2043: the client sells nothing for money', () => {
  const roots = ['packages', 'tools', 'data', 'eslint.config.mjs'];
  const files = roots
    .flatMap((r) => (r.includes('.') ? [join(ROOT, r)] : walk(join(ROOT, r))))
    .filter((p) => !p.endsWith('no_paid_surface.test.ts'))
    .map((p) => ({ path: relative(ROOT, p), text: readFileSync(p, 'utf8') }));

  it('scans a real set of files (a scan over nothing passes forever)', () => {
    expect(files.length).toBeGreaterThan(1500);
    expect(files.some((f) => f.path === 'packages/economy/src/stores.ts')).toBe(true);
    expect(files.some((f) => f.path === 'packages/app/src/ui/stores.ts')).toBe(true);
    expect(files.some((f) => f.path === 'packages/app/src/i18n/en.json')).toBe(true);
  });

  it('finds no coin pack, purchases flag, shelf or cosmetic buy rule in any source file', () => {
    expect(paidSurfaceHits(files)).toEqual([]);
  });

  it('holds no shelf catalogue, store-item schema, lock or cosmetic buy rule on disk', () => {
    expect(BANNED_FILES.filter((f) => existsSync(join(ROOT, f)))).toEqual([]);
  });

  it('keeps data/store to the store page copy: no catalogue file of any name', () => {
    expect(storeCatalogues(readdirSync(join(ROOT, 'data', 'store')))).toEqual([]);
  });

  it('has no pack or cosmetics-tab string left in the catalogue', () => {
    const en = JSON.parse(readFileSync(join(ROOT, 'packages/app/src/i18n/en.json'), 'utf8')) as Record<string, string>;
    const stale = Object.keys(en).filter((k) => /^stores\.packs?\./.test(k) || k === 'stores.shelf.cosmetics' || k === 'stores.empty.cosmetics');
    expect(stale).toEqual([]);
  });

  it('reads both ends: the scan finds a constructed pack, flag and shelf file, and the catalogue check finds a constructed shelf.json', () => {
    const planted = [
      { path: 'a.ts', text: 'export const PURCHASES_OPEN = false;' },
      { path: 'b.ts', text: "export const COIN_PACKS = [{ id: 'patrol', usdCents: 499 }];" },
      { path: 'c.ts', text: "import { storeShelf } from '@lions/data'; buyCosmetic();" },
      { path: 'd.ts', text: 'const ok = PURCHASES_OPEN_NOT_A_WORD; const paid = 0;' },
    ];
    expect(paidSurfaceHits(planted)).toEqual(['a.ts: PURCHASES_OPEN', 'b.ts: COIN_PACKS', 'b.ts: usdCents', 'c.ts: buyCosmetic', 'c.ts: storeShelf']);
    expect(storeCatalogues(['README.md', 'en.md', 'shelf.json'])).toEqual(['shelf.json']);
    expect(storeCatalogues(['README.md', 'en.md', 'shipped.lock'])).toEqual(['shipped.lock']);
    expect(storeCatalogues(['README.md', 'en.md', 'de.md'])).toEqual([]);
  });
});
