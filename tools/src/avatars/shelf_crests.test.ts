// GH-1416 C3a: the six shelf crests and the three crest frames. Every check reads the files ON DISK (what ships) and takes its colours from
// data/palette.json and its ids from data/cosmetics, never from the generator's own table. The twelve free crests and their pins are
// tools/src/avatars/crests.test.ts and are untouched: a shelf crest lives in its own directory and is not in the free catalogue.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { avatarFrames, avatarPresets, shelfPresets } from '../../../packages/data/src/avatar';
import { assertLegible, measureCharge, MIN_RETENTION, MAX_CLOSING_GAIN, parsePath, readLion } from '../../avatars/crest_geometry.mjs';
// @ts-expect-error: a plain .mjs module with no declarations.
import { SHELF_CRESTS, buildShelf } from '../../avatars/build_shelf_crests.mjs';

const ROOT = join(__dirname, '..', '..', '..');
const DIR = join(ROOT, 'assets', 'ui', 'avatars', 'shelf');
const read = (id: string): string => readFileSync(join(DIR, `${id}.svg`), 'utf8');
const palette = JSON.parse(readFileSync(join(ROOT, 'data', 'palette.json'), 'utf8')) as {
  ramps: Record<string, { colors: string[] }>;
  reserved: Record<string, { colors: Record<string, string>; variants?: Record<string, Record<string, string>> }>;
};
const rampHexes = new Set(Object.values(palette.ramps).flatMap((r) => r.colors.map((h) => h.toUpperCase())));
const reservedHexes = new Set(
  Object.values(palette.reserved)
    .flatMap((band) => [...Object.values(band.colors), ...Object.values(band.variants ?? {}).flatMap((v) => Object.values(v))])
    .map((h) => h.toUpperCase()),
);
const hexOf = (key: string): string => {
  const [ramp, i] = key.split('.');
  return (palette.ramps[ramp ?? '']?.colors[Number(i)] ?? '').toUpperCase();
};
const cosmetics = readdirSync(join(ROOT, 'data', 'cosmetics'))
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(ROOT, 'data', 'cosmetics', f), 'utf8')) as { id: string; kind: string; art: string[] });

// Written out: id -> [ground, rim], and the charge tones that must appear (spec: the mock the lead approved, GH-1416 C0).
const TABLE: Record<string, [string, string, string[]]> = {
  'crest-ariim-roundel': ['shadow.1', 'dust.3', ['dust.0', 'shadow.1']],
  'crest-ariim-shield': ['olive.3', 'olive.1', ['dust.0', 'olive.2']],
  'crest-ariim-tab': ['gunmetal.3', 'gunmetal.2', ['dust.0', 'terracotta.1']],
  'crest-front-marj': ['scrub.1', 'scrub.0', ['limestone.0', 'dust.1', 'water.0']],
  'crest-front-sur': ['gunmetal.3', 'gunmetal.2', ['limestone.1', 'dust.0']],
  'crest-front-naharin': ['grass.4', 'scrub.1', ['water.0']],
};
const IDS = Object.keys(TABLE);
/** Carry the GH-1096 lion stencil scaled down inside a roundel; the stencil's own cutouts fall under 18 units at those scales, as crest-lion's do. */
const LION_CRESTS = ['crest-ariim-roundel', 'crest-ariim-shield', 'crest-ariim-tab'];
const chargeGroup = (svg: string): string => /<g id="charge">([\s\S]*)<\/g><\/svg>/.exec(svg)?.[1] ?? '';

describe('the shelf crest files', () => {
  it('are exactly the six shelf presets, both ways, and each preset names a real crest cosmetic whose art is its id', () => {
    const onDisk = readdirSync(DIR).filter((f) => f.endsWith('.svg')).map((f) => f.slice(0, -4)).sort();
    expect(onDisk).toEqual([...IDS].sort());
    expect(shelfPresets.map((p) => p.id).sort()).toEqual(onDisk);
    expect(Object.keys(SHELF_CRESTS).sort()).toEqual(onDisk);
    const crestCosmetics = cosmetics.filter((c) => c.kind === 'crest');
    expect(crestCosmetics).toHaveLength(6);
    for (const p of shelfPresets) {
      const c = crestCosmetics.find((x) => x.id === p.cosmetic);
      expect(c, `${p.id} names ${p.cosmetic}`).toBeDefined();
      expect(`crest-${c?.art[0]}`, p.id).toBe(p.id);
    }
    for (const c of crestCosmetics) expect(shelfPresets.some((p) => p.cosmetic === c.id), `${c.id} has a preset`).toBe(true);
  });

  it('are not in the free catalogue, which stays the twelve and its own directory', () => {
    expect(avatarPresets.filter((p) => p.family === 'crest')).toHaveLength(12);
    for (const id of IDS) {
      expect(avatarPresets.some((p) => p.id === id), id).toBe(false);
      expect(existsSync(join(ROOT, 'assets', 'ui', 'avatars', 'crests', `${id}.svg`)), id).toBe(false);
    }
  });

  it('a re-run is byte-identical: the generator reproduces every file as shipped', () => {
    for (const { id, svg } of buildShelf() as { id: string; svg: string }[]) expect(svg, id).toBe(read(id));
  });

  it.each(IDS)('%s: every fill and stroke is a ramp colour, none a reserved band, and ground, rim and charge tones are the table', (id) => {
    const svg = read(id);
    for (const m of svg.matchAll(/(?:fill|stroke)="([^"]+)"/g)) {
      const v = m[1] ?? '';
      if (v === 'none') continue;
      expect(rampHexes.has(v.toUpperCase()), `${id}: ${v} is not a palette ramp hex`).toBe(true);
      expect(reservedHexes.has(v.toUpperCase()), `${id}: ${v} is in a reserved band`).toBe(false);
    }
    const [ground, rim, tones] = TABLE[id] as [string, string, string[]];
    expect(/id="ground"[^>]*fill="(#[0-9A-F]{6})"/.exec(svg)?.[1]).toBe(hexOf(ground));
    expect(/id="rim"[^>]*stroke="(#[0-9A-F]{6})"/.exec(svg)?.[1]).toBe(hexOf(rim));
    const used = new Set([...svg.matchAll(/fill="(#[0-9A-F]{6})"/g)].map((m) => m[1]));
    for (const t of tones) expect(used.has(hexOf(t)), `${id}: charge tone ${t}`).toBe(true);
    expect(SHELF_CRESTS[id]).toEqual([ground, rim]);
  });

  it.each(IDS)('%s: no image, script, style, foreignObject or reference that leaves the file; within its size', (id) => {
    const svg = read(id);
    expect(svg).not.toMatch(/<(image|script|style|foreignObject)\b/i);
    expect(svg).not.toMatch(/(?:https?|data|file):(?!\/\/www\.w3\.org\/2000\/svg)/);
    for (const m of svg.matchAll(/(?:xlink:)?href="([^"]*)"/g)) expect(m[1], id).toMatch(/^#/);
    expect(svg).not.toMatch(/url\(/);
    expect(Buffer.byteLength(svg), id).toBeLessThanOrEqual(LION_CRESTS.includes(id) ? 8 * 1024 : 3 * 1024);
  });

  it.each(IDS.filter((id) => !LION_CRESTS.includes(id)))('%s: the charge sits inside radius 96, no stroke thinner than 18, no gap narrower than 18', (id) => {
    const paths = [...chargeGroup(read(id)).matchAll(/ d="([^"]+)"/g)].map((m) => ({ d: m[1] ?? '' }));
    expect(paths.length).toBeGreaterThanOrEqual(3);
    for (const { d } of paths) for (const ring of parsePath(d) as [number, number][][]) for (const [x, y] of ring) expect(Math.hypot(x - 128, y - 128)).toBeLessThanOrEqual(96.05);
    const { retention, closingGain } = measureCharge(paths) as { retention: number[]; closingGain: number };
    expect(Math.min(...retention), `${id} retention`).toBeGreaterThanOrEqual(MIN_RETENTION);
    expect(closingGain, id).toBeLessThanOrEqual(MAX_CLOSING_GAIN);
  });

  it.each(LION_CRESTS)('%s: the lion is the approved stencil, scaled and mirrored, every path number for number, inside radius 96', (id) => {
    const src = readLion() as { silhouette: { d: string }[]; cutouts: { d: string }[] };
    const svg = read(id);
    const half = /<g id="half">([\s\S]*?)<\/g><\/defs>/.exec(svg)?.[1] ?? '';
    const drawn = [...half.matchAll(/<path fill="#[0-9A-F]{6}" d="([^"]+)"/g)].map((m) => m[1] ?? '');
    const wanted = [...src.silhouette, ...src.cutouts].map((p) => p.d);
    expect(drawn).toHaveLength(wanted.length);
    wanted.forEach((d, i) => expect((drawn[i]?.match(/-?\d*\.?\d+/g) ?? []).map(Number), `path ${i}`).toEqual((d.match(/-?\d*\.?\d+/g) ?? []).map(Number)));
    expect(svg).toContain('matrix(-1 0 0 1 200 0)');
    const m = /matrix\(([\d.]+) 0 0 ([\d.]+) ([\d.-]+) ([\d.-]+)\)/.exec(svg);
    const [s, , tx, ty] = [Number(m?.[1]), 0, Number(m?.[3]), Number(m?.[4])];
    expect(s).toBeGreaterThan(0);
    for (const ring of src.silhouette.flatMap((p) => parsePath(p.d) as [number, number][][])) {
      for (const [x, y] of ring) for (const px of [x * s + tx, (200 - x) * s + tx]) expect(Math.hypot(px - 128, y * s + ty - 128)).toBeLessThanOrEqual(96.05);
    }
  });

  it('the legibility gate that built the front marks still goes red on a 10-unit stroke (the check can fail)', () => {
    const thin = { id: 'crest-thin', ground: 'olive.2', rim: 'olive.4', charge: () => [{ fill: 'olive.4', d: 'M60,60L230,60L230,70L60,70Z' }] };
    expect(() => assertLegible(thin)).toThrow(/keeps/);
  });
});

describe('the three crest frames (GH-1416 C3a)', () => {
  const css = readFileSync(join(ROOT, 'packages', 'app', 'src', 'ui', 'theme.css'), 'utf8');
  const frameCosmetics = cosmetics.filter((c) => c.kind === 'frame');

  it('are the three frame cosmetics, each drawn by a data-frame token the avatar knows', () => {
    expect(frameCosmetics.map((c) => c.id).sort()).toEqual(['frame_rope', 'frame_steel', 'frame_wreath']);
    expect(Object.keys(avatarFrames).sort()).toEqual(frameCosmetics.map((c) => c.id).sort());
    for (const c of frameCosmetics) expect(avatarFrames[c.id], c.id).toBe(c.art[0]);
  });

  it('have a rule in theme.css each, drawn from --frame-* tokens, with no colour literal in it', () => {
    for (const c of frameCosmetics) {
      const token = c.art[0] as string;
      const rule = new RegExp(`\\.rl-avatar\\[data-frame='${token}'\\]::after \\{([^}]*)\\}`).exec(css)?.[1] ?? '';
      expect(rule, `${token} has a rule`).not.toBe('');
      expect(rule, token).toMatch(/var\(--frame-/);
      expect(rule, token).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
    }
    for (const m of css.matchAll(/var\((--frame-[a-z-]+)\)/g)) expect(css, `${m[1]} is defined`).toMatch(new RegExp(`\\n\\s*${m[1]}:`));
  });
});
