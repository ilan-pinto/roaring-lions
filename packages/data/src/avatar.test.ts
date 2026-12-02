import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { avatarFrames, avatarPresets, defaultAvatar, defaultAvatarPool, fnv1a32, isAvatarPreset, isShelfPreset, resolveAvatar, resolveBadge, shelfCosmeticOf, shelfPresets, unitBadges } from './avatar';

const en = JSON.parse(readFileSync(new URL('../../app/src/i18n/en.json', import.meta.url), 'utf8')) as Record<string, string>;

// The pool as it was authored at version 1. Written out as a literal: the pool is frozen, so a reorder is a
// change to every member's default, and this is the line that goes red.
const FROZEN_POOL = [
  'crest-chevrons', 'crest-claw', 'crest-lion', 'crest-tower', 'crest-star', 'crest-wing',
  'crest-track', 'crest-sprig', 'crest-ridge', 'crest-wave', 'crest-dune', 'crest-reticle',
];

// Public ids in the Worker's shape (8 Crockford characters) and the crest each must get. Computed OUTSIDE this
// code (a Python FNV-1a over the UTF-8 bytes, then mod 12) at authoring, one id per pool index, so a swap of any
// two pool entries moves at least two of these rows.
const LITERALS: readonly (readonly [string, string])[] = [
  ['VMXXQKFB', 'crest-chevrons'], ['P1XPA7Z3', 'crest-claw'], ['6CQ643DZ', 'crest-lion'], ['Q5E6EYCN', 'crest-tower'],
  ['YA1DQ91K', 'crest-star'], ['D25VT4F5', 'crest-wing'], ['DJ8FSSZ5', 'crest-track'], ['CYBVN5SX', 'crest-sprig'],
  ['V37E3S3E', 'crest-ridge'], ['96Q14DR9', 'crest-wave'], ['M4FV4DK7', 'crest-dune'], ['M9S346Q3', 'crest-reticle'],
];

describe('fnv1a32', () => {
  it('matches the published FNV-1a 32-bit vectors', () => {
    expect(fnv1a32('')).toBe(0x811c9dc5);
    expect(fnv1a32('a')).toBe(0xe40c292c);
    expect(fnv1a32('foobar')).toBe(0xbf9cf968);
  });
  it('hashes UTF-8 bytes, not UTF-16 units', () => {
    // Python: FNV-1a over 'é'.encode() (c3 a9) is 0x1e9de8c1; over UTF-16-LE it would be 0x59fb6f0c.
    expect(fnv1a32('é')).toBe(0x1e9de8c1);
  });
});

describe('the default avatar (GH-1075 section 4.1)', () => {
  it('the pool is the frozen version-1 list, in order', () => {
    expect([...defaultAvatarPool]).toEqual(FROZEN_POOL);
  });
  it.each(LITERALS)('public id %s gets %s', (publicId, crest) => {
    expect(defaultAvatar(publicId)).toBe(crest);
  });
  it('the literals cover every pool index once', () => {
    expect(LITERALS.map(([, c]) => c)).toEqual(FROZEN_POOL);
  });
  it('10,000 seeded ids put every crest between 5% and 12%', () => {
    let s = 0x9e3779b9; // mulberry32, seeded: the test must repeat
    const next = (): number => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    const counts = new Map<string, number>();
    for (let i = 0; i < 10000; i++) {
      let id = '';
      for (let k = 0; k < 8; k++) id += alphabet[Math.floor(next() * 32)];
      const crest = defaultAvatar(id);
      counts.set(crest, (counts.get(crest) ?? 0) + 1);
    }
    expect(counts.size).toBe(12);
    for (const [crest, n] of counts) {
      expect(n / 10000, crest).toBeGreaterThan(0.05);
      expect(n / 10000, crest).toBeLessThan(0.12);
    }
  });
  it('every pool id is a crest preset, and a default is never empty', () => {
    for (const id of defaultAvatarPool) {
      expect(avatarPresets.find((p) => p.id === id)?.family, id).toBe('crest');
    }
    for (const id of ['', ' ', 'x', 'é', '\u{1F981}']) expect(defaultAvatar(id)).not.toBe('');
  });
});

describe('the catalogue', () => {
  it('has 12 crests and no unit busts (the lead dropped them from this release), unique ids, and every label in en.json', () => {
    expect(avatarPresets.filter((p) => p.family === 'crest')).toHaveLength(12);
    expect(avatarPresets.filter((p) => p.family === 'unit')).toHaveLength(0);
    expect(new Set(avatarPresets.map((p) => p.id)).size).toBe(12);
    for (const p of avatarPresets) expect(en[p.label], p.label).toBeTruthy();
  });
  it('a unit preset id is "unit-" plus its unit id', () => {
    for (const p of avatarPresets) if (p.family === 'unit') expect(p.id).toBe(`unit-${p.unit}`);
  });
});

describe('resolveAvatar', () => {
  const publicId = LITERALS[4]?.[0] ?? '';
  it('an upload wins and carries the chosen preset (or the default) as its fallback', () => {
    expect(resolveAvatar({ publicId, preset: 'crest-wave', uploadRev: 3 })).toEqual({ kind: 'upload', rev: 3, fallback: 'crest-wave' });
    expect(resolveAvatar({ publicId, uploadRev: 1 })).toEqual({ kind: 'upload', rev: 1, fallback: 'crest-star' });
  });
  it('a chosen preset is chosen; none is the default, unchosen', () => {
    expect(resolveAvatar({ publicId, preset: 'crest-claw' })).toEqual({ kind: 'preset', id: 'crest-claw', chosen: true });
    expect(resolveAvatar({ publicId, preset: null })).toEqual({ kind: 'preset', id: 'crest-star', chosen: false });
  });
  it('an id the catalogue does not hold is no choice, and the result is never empty', () => {
    expect(isAvatarPreset('crest-nope')).toBe(false);
    expect(isAvatarPreset('unit-mbt_lavi')).toBe(false); // busts are not in the catalogue for now
    expect(resolveAvatar({ publicId, preset: 'crest-nope' })).toEqual({ kind: 'preset', id: 'crest-star', chosen: false });
    expect(resolveAvatar({ publicId: '' }).kind).toBe('preset');
  });
});

describe('the shelf crests and frames (GH-1416 C3a)', () => {
  // The oracle is written out: the six presets and the cosmetic each unlocks, and the three frames' tokens. Nothing here is read back from the code under test.
  const SHELF: [string, string][] = [
    ['crest-ariim-roundel', 'crest_ariim_roundel'], ['crest-ariim-shield', 'crest_ariim_shield'], ['crest-ariim-tab', 'crest_ariim_tab'],
    ['crest-front-marj', 'crest_front_marj'], ['crest-front-sur', 'crest_front_sur'], ['crest-front-naharin', 'crest_front_naharin'],
  ];
  const publicId = 'p-shelf-1';

  it('are six, each naming its cosmetic, and none of them is a free preset (the picker and the Worker take only the free twelve)', () => {
    expect(shelfPresets.map((p) => [p.id, p.cosmetic])).toEqual(SHELF);
    expect(avatarPresets).toHaveLength(12);
    for (const [id, cosmetic] of SHELF) {
      expect(isShelfPreset(id), id).toBe(true);
      expect(isAvatarPreset(id), id).toBe(false);
      expect(shelfCosmeticOf(id), id).toBe(cosmetic);
      expect(defaultAvatarPool).not.toContain(id);
    }
    expect(shelfCosmeticOf('crest-lion')).toBeNull();
    expect(isShelfPreset('crest-lion')).toBe(false);
  });

  it('an unowned shelf crest is no choice: the member sees the default, however it was chosen', () => {
    const unchosen = resolveAvatar({ publicId });
    for (const [id] of SHELF) {
      expect(resolveAvatar({ publicId, preset: id })).toEqual(unchosen);
      expect(resolveAvatar({ publicId, preset: id, owned: [] })).toEqual(unchosen);
      expect(resolveAvatar({ publicId, preset: id, owned: new Set() })).toEqual(unchosen);
      expect(resolveAvatar({ publicId, preset: id, owned: ['crest_front_sur', 'frame_rope'].filter((c) => c !== shelfCosmeticOf(id)) })).toEqual(unchosen);
    }
    expect(unchosen).toEqual({ kind: 'preset', id: defaultAvatar(publicId), chosen: false });
  });

  it('an owned shelf crest is the chosen one, from an array or a Set, and an upload still wins over it', () => {
    for (const [id, cosmetic] of SHELF) {
      expect(resolveAvatar({ publicId, preset: id, owned: [cosmetic] })).toEqual({ kind: 'preset', id, chosen: true });
      expect(resolveAvatar({ publicId, preset: id, owned: new Set([cosmetic]) })).toEqual({ kind: 'preset', id, chosen: true });
    }
    expect(resolveAvatar({ publicId, preset: 'crest-front-sur', owned: ['crest_front_sur'], uploadRev: 2 })).toEqual({ kind: 'upload', rev: 2, fallback: 'crest-front-sur' });
  });

  it('owning something changes no free choice', () => {
    expect(resolveAvatar({ publicId, preset: 'crest-claw', owned: ['crest_front_sur'] })).toEqual({ kind: 'preset', id: 'crest-claw', chosen: true });
  });

  it('a frame is drawn only when it is a known frame cosmetic and owned, as the token its cosmetic names', () => {
    expect(avatarFrames).toEqual({ frame_rope: 'rope', frame_steel: 'steel', frame_wreath: 'wreath' });
    for (const [cosmetic, token] of Object.entries(avatarFrames)) {
      expect(resolveAvatar({ publicId, frame: cosmetic, owned: [cosmetic] })).toEqual({ kind: 'preset', id: defaultAvatar(publicId), chosen: false, frame: token });
      expect(resolveAvatar({ publicId, frame: cosmetic })).toEqual({ kind: 'preset', id: defaultAvatar(publicId), chosen: false });
      expect(resolveAvatar({ publicId, frame: cosmetic, owned: ['frame_other'] })).toEqual({ kind: 'preset', id: defaultAvatar(publicId), chosen: false });
    }
    expect(resolveAvatar({ publicId, frame: 'crest_front_sur', owned: ['crest_front_sur'] })).not.toHaveProperty('frame'); // owned, but not a frame
    expect(resolveAvatar({ publicId, frame: null, owned: ['frame_rope'] })).not.toHaveProperty('frame');
  });
});

describe('the unit badges (GH-1416 C4b)', () => {
  // Written out: the nine art ids and the cosmetic that unlocks each (a set unlocks all of its art).
  const BADGES: [string, string][] = [
    ['tab-alef', 'badge_company_tabs'], ['tab-bet', 'badge_company_tabs'], ['tab-gimel', 'badge_company_tabs'],
    ['plate-ari', 'badge_crew_nameplates'], ['plate-sahar', 'badge_crew_nameplates'], ['plate-set', 'badge_crew_nameplates'],
    ['tape-marj', 'badge_tape_marj'], ['tape-sur', 'badge_tape_sur'], ['tape-naharin', 'badge_tape_naharin'],
  ];
  it('are nine, each named by the cosmetic that unlocks it', () => {
    expect(Object.entries(unitBadges).sort()).toEqual([...BADGES].sort());
  });
  it('resolve only while the unlocking cosmetic is owned (an array or a Set), and never for an unknown art id', () => {
    for (const [art, cosmetic] of BADGES) {
      expect(resolveBadge(art, [cosmetic]), art).toBe(art);
      expect(resolveBadge(art, new Set([cosmetic])), art).toBe(art);
      expect(resolveBadge(art, []), art).toBeNull();
      expect(resolveBadge(art, undefined), art).toBeNull();
      expect(resolveBadge(art, ['badge_tape_naharin', 'frame_rope'].filter((c) => c !== cosmetic)), art).toBeNull();
    }
    for (const bad of [null, undefined, '', 'tab-nope', 'badge_company_tabs', '__proto__', 'constructor']) expect(resolveBadge(bad, ['badge_company_tabs']), String(bad)).toBeNull();
  });
});
