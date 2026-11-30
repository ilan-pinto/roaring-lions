// GH-1416 C1: data/cosmetics/*.json, data/store/shelf.json and data/store/shipped.lock, their two schemas, and the rules
// tools/validate_cosmetics.mjs holds over them. Fixture tests, the validate_formations pattern: the real tree passes (and is not empty, so a
// vacuous pass cannot hide), then each rule has a constructed input that makes it fail. The never-power guards named C1, C5 and C7 (the lock
// half) in docs/superpowers/specs/2026-11-15-cosmetics-shelf-design.md section 5 are the three describe blocks marked so.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import AjvModule from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { cosmeticFailures, parseLock } from '../validate_cosmetics.mjs';

const ROOT = join(__dirname, '..', '..');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
const json = <T>(p: string): T => JSON.parse(read(p)) as T;
const en = json<Record<string, string>>('packages/app/src/i18n/en.json');

interface Cosmetic {
  id: string;
  kind: string;
  label: string;
  blurb: string;
  art: string[];
  [k: string]: unknown;
}
interface Item {
  id: string;
  band: string;
  grants: string[];
  [k: string]: unknown;
}
interface Shelf {
  version: number;
  items: Item[];
  [k: string]: unknown;
}

const files = readdirSync(join(ROOT, 'data', 'cosmetics')).filter((f) => f.endsWith('.json')).sort();
const real = (): { cosmetics: { file: string; doc: Cosmetic }[]; shelf: { file: string; doc: Shelf }; lock: string } => ({
  cosmetics: files.map((f) => ({ file: `data/cosmetics/${f}`, doc: json<Cosmetic>(`data/cosmetics/${f}`) })),
  shelf: { file: 'data/store/shelf.json', doc: json<Shelf>('data/store/shelf.json') },
  lock: read('data/store/shipped.lock'),
});

const Ajv2020 = (AjvModule as unknown as { default?: typeof AjvModule }).default ?? AjvModule;
const ajv = new (Ajv2020 as unknown as new (o: object) => { compile: (s: object) => ((d: unknown) => boolean) & { errors?: unknown } })({ allErrors: true, strict: false });
const validateCosmetic = ajv.compile(json<object>('data/schemas/cosmetic.schema.json'));
const validateShelf = ajv.compile(json<object>('data/schemas/store_item.schema.json'));

describe('the first shelf as shipped', () => {
  it('is 16 cosmetics, 16 shelf items and 16 locked ids, every one valid and none failing a rule', () => {
    const r = real();
    expect(r.cosmetics).toHaveLength(16);
    expect(r.shelf.doc.items).toHaveLength(16);
    expect(parseLock(r.lock).ids).toHaveLength(16);
    for (const { file, doc } of r.cosmetics) expect([file, validateCosmetic(doc)]).toEqual([file, true]);
    expect(validateShelf(r.shelf.doc)).toBe(true);
    expect(cosmeticFailures({ ...r, en })).toEqual([]);
  });

  it('is the lead\'s D-C2 first shelf by kind: 6 crests, 3 frames, 5 badge items (3 of them a set or tapes), 2 banners', () => {
    const kinds: Record<string, number> = {};
    for (const { doc } of real().cosmetics) kinds[doc.kind] = (kinds[doc.kind] ?? 0) + 1;
    expect(kinds).toEqual({ crest: 6, frame: 3, badge: 5, banner: 2 });
  });
});

describe('guard C1: a cosmetic carries no number the sim reads', () => {
  // The oracle is a literal list, not a recomputation from the schema under test: the only property names the cosmetic schema may share with
  // unit.schema.json are these four words of identity and presentation. A fifth (hp, cost, speed, ...) is a field the sim could read.
  const SHARED_OK = ['art', 'blurb', 'id', 'label'];
  const names = (schema: unknown): Set<string> => {
    const out = new Set<string>();
    const walk = (o: unknown): void => {
      if (o && typeof o === 'object') {
        const props = (o as { properties?: Record<string, unknown> }).properties;
        if (props && typeof props === 'object') for (const k of Object.keys(props)) out.add(k);
        for (const v of Object.values(o)) walk(v);
      }
    };
    walk(schema);
    return out;
  };
  const shared = (cosmetic: unknown): string[] => {
    const unit = names(json('data/schemas/unit.schema.json'));
    return [...names(cosmetic)].filter((k) => unit.has(k)).sort();
  };

  it('shares only identity and presentation words with unit.schema.json', () => {
    expect(shared(json('data/schemas/cosmetic.schema.json'))).toEqual(SHARED_OK);
  });
  it('turns red when the cosmetic schema gains `hp`', () => {
    const s = json<{ properties: Record<string, unknown> }>('data/schemas/cosmetic.schema.json');
    s.properties.hp = { type: 'integer' };
    expect(shared(s)).toEqual([...SHARED_OK, 'hp'].sort());
  });
  it('is closed: no extra property, and `kind` is exactly the four shelf kinds (a fifth is a schema change with its own guard)', () => {
    const s = json<{ additionalProperties: unknown; properties: { kind: { enum: string[] } } }>('data/schemas/cosmetic.schema.json');
    expect(s.additionalProperties).toBe(false);
    expect(s.properties.kind.enum).toEqual(['crest', 'frame', 'badge', 'banner']);
    const withHp = { ...real().cosmetics[0]!.doc, hp: 10 };
    expect(validateCosmetic(withHp)).toBe(false);
    expect(validateCosmetic({ ...real().cosmetics[0]!.doc, kind: 'team_colour' })).toBe(false);
  });
});

describe('guard C5: a shelf item grants only a cosmetic', () => {
  const item = (extra: Record<string, unknown>): Shelf => ({ version: 1, items: [{ ...real().shelf.doc.items[0]!, ...extra }] });
  it('accepts the shipped shelf and refuses a credits grant, a chance key and a pool key', () => {
    expect(validateShelf(real().shelf.doc)).toBe(true);
    expect(validateShelf(item({ grants: [{ credits: 500 }] }))).toBe(false);
    expect(validateShelf(item({ grants: ['credits:500'] }))).toBe(false);
    expect(validateShelf(item({ grants: ['stars:3'] }))).toBe(false);
    expect(validateShelf(item({ chance: 0.1 }))).toBe(false);
    expect(validateShelf(item({ weight: 3 }))).toBe(false);
    expect(validateShelf(item({ pool: 'crate' }))).toBe(false);
  });
  it('refuses a price: a band is a word, never a number', () => {
    expect(validateShelf(item({ band: 120 }))).toBe(false);
    expect(validateShelf(item({ price: 120 }))).toBe(false);
  });
  it('refuses a grant of two things at once', () => {
    expect(validateShelf(item({ grants: ['cosmetic:crest_ariim_roundel', 'cosmetic:crest_ariim_shield'] }))).toBe(false);
  });
});

describe('the cross-file rules (tools/validate_cosmetics.mjs)', () => {
  const clone = (): ReturnType<typeof real> => JSON.parse(JSON.stringify(real())) as ReturnType<typeof real>;
  const run = (m: (r: ReturnType<typeof real>) => void, enOver: Record<string, string> = en): string[] => {
    const r = clone();
    m(r);
    return cosmeticFailures({ ...r, en: enOver });
  };

  it('refuses an id that is not its filename, and two files with one id', () => {
    expect(run((r) => (r.cosmetics[0]!.doc.id = 'something_else')).join('\n')).toMatch(/is not its filename/);
    expect(run((r) => (r.cosmetics[1]!.doc.id = r.cosmetics[0]!.doc.id)).join('\n')).toMatch(/a second cosmetic with id/);
  });
  it('refuses a label or blurb key that en.json lacks, or that names another cosmetic', () => {
    const { [real().cosmetics[0]!.doc.label]: _gone, ...enLess } = en;
    void _gone;
    expect(run(() => undefined, enLess).join('\n')).toMatch(/label key .* is not in en\.json/);
    expect(run((r) => (r.cosmetics[0]!.doc.blurb = r.cosmetics[1]!.doc.blurb)).join('\n')).toMatch(/is not shelf\.item\./);
  });
  it('refuses the same art id twice in one kind', () => {
    expect(run((r) => (r.cosmetics[1]!.doc.art = [...r.cosmetics[0]!.doc.art])).join('\n')).toMatch(/is already used by/);
  });
  it('refuses a grant of something that is not a cosmetic, of a cosmetic that does not exist, and of another SKU\'s cosmetic', () => {
    expect(run((r) => (r.shelf.doc.items[0]!.grants = ['credits:500'])).join('\n')).toMatch(/grants only cosmetic:<id>/);
    expect(run((r) => (r.shelf.doc.items[0]!.grants = ['cosmetic:no_such_thing'])).join('\n')).toMatch(/not in data\/cosmetics/);
    expect(run((r) => (r.shelf.doc.items[0]!.grants = [`cosmetic:${r.cosmetics[1]!.doc.id}`])).join('\n')).toMatch(/an item's id is the cosmetic it grants/);
  });
  it('refuses a cosmetic that is on no shelf item, and a shelf item listed twice', () => {
    expect(run((r) => r.shelf.doc.items.pop()).join('\n')).toMatch(/is on no shelf item/);
    expect(run((r) => r.shelf.doc.items.push({ ...r.shelf.doc.items[0]! })).join('\n')).toMatch(/a second shelf item with id/);
  });
  it('refuses a missing shelf or lock', () => {
    expect(cosmeticFailures({ ...real(), shelf: null, en }).join('\n')).toMatch(/shelf\.json: missing/);
    expect(cosmeticFailures({ ...real(), lock: null, en }).join('\n')).toMatch(/shipped\.lock: missing/);
  });

  describe('guard C7, lock half: a catalogue cannot drop a shipped id', () => {
    it('refuses a cosmetic deleted from the catalogue while its id stays in the lock', () => {
      const out = run((r) => r.cosmetics.pop());
      expect(out.join('\n')).toMatch(/shipped\.lock: ".*" is no longer a cosmetic in data\/cosmetics/);
    });
    it('refuses a shelf item deleted while its id stays in the lock', () => {
      const out = run((r) => {
        const gone = r.shelf.doc.items.pop()!;
        r.cosmetics = r.cosmetics.filter((c) => c.doc.id !== gone.id);
      });
      expect(out.join('\n')).toMatch(/shipped\.lock: ".*" is no longer a cosmetic/);
    });
    it('refuses a lock id that is unsorted, duplicated or malformed, so a merge cannot hide a removal', () => {
      const lines = real().lock.split('\n').filter((l) => l && !l.startsWith('#'));
      const lockOf = (ids: string[]): string => `# c\n${ids.join('\n')}\n`;
      expect(run((r) => (r.lock = lockOf([lines[1]!, lines[0]!, ...lines.slice(2)]))).join('\n')).toMatch(/is out of order/);
      expect(run((r) => (r.lock = lockOf([lines[0]!, lines[0]!, ...lines.slice(1)]))).join('\n')).toMatch(/is listed twice/);
      expect(run((r) => (r.lock = lockOf([...lines, 'Not An Id']))).join('\n')).toMatch(/is not a cosmetic id/);
      expect(parseLock(' a_b\n').failures.join('\n')).toMatch(/leading or trailing space/);
    });
    it('lets the lock lag the catalogue: a new item not yet shipped is fine', () => {
      const out = run((r) => (r.lock = r.lock.split('\n').filter((l) => !l.startsWith('banner_dawn')).join('\n')));
      expect(out).toEqual([]);
    });
  });
});
