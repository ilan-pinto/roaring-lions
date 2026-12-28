/**
 * Terrain tones, composited the way Pixi composites them, then quantised to
 * the palette.
 *
 * Pixi tints the ground by layering alpha fills over its own clear colour:
 * open ground at `0.92 + rnd * 0.08` (or `0.96 + rnd * 0.04` on sward), a road
 * tone at `0.85` over that, `underBuilding` at `0.22` over that. The composite
 * of two palette entries is NOT a palette entry -- reproducing that blending
 * faithfully would put off-palette colour across most of the screen, exactly
 * what Phase 0 measured and Phase B1 installed a pipeline to prevent.
 *
 * So: composite in plain sRGB byte space, the way Pixi's alpha fill does --
 * no linear conversion here, that is the GPU-side pipeline's job -- then snap
 * the result to the nearest `data/palette.json` entry. The look survives, and
 * the palette guarantee survives with it.
 */
import { tileHash } from '../../tile-hash';
import type { TerrainTones } from '../../api';
import type { TerrainInput } from './types';

// `data/palette.json` imported directly, not through `@lions/data`: CLAUDE.md
// and renderer.ts:116-120/640 both establish that `@lions/render` must not
// depend on `@lions/data` (TERRAIN_DECOR is redeclared there for the same
// reason). This is the same JSON file `@lions/data`'s `palette` export reads
// -- no second parser, no transcribed copy -- just read directly rather than
// through the package boundary render is not allowed to cross.
import paletteJson from '../../../../../data/palette.json';
import { DECOR_MARSH, DECOR_ROAD, DECOR_RIDGE } from './shared';

/** Every colour in `data/palette.json`, flattened. Derived, not transcribed:
 *  a hand-copied list goes stale silently the first time the palette changes,
 *  and `quantise` would start snapping to a partial palette without a single
 *  failing test pointing at why. */
const ramps = paletteJson.ramps as Record<string, { colors: string[]; theme_only?: boolean }>;
const reserved = paletteJson.reserved as Record<string, { colors: Record<string, string> }>;

export const PALETTE_HEXES: readonly string[] = [
  ...Object.values(ramps).flatMap((ramp) => ramp.colors),
  ...Object.values(reserved).flatMap((band) => Object.values(band.colors)),
];

/**
 * The palette every terrain theme quantises onto: `PALETTE_HEXES` minus the
 * ramps `data/palette.json` marks `theme_only` (GH-322's `karst`).
 *
 * Why a theme-only ramp exists at all: `quantise` snaps to the NEAREST entry
 * in whatever set it is given, so adding a colour to the shared set can move
 * a tile on a map that never asked for it. Measured when `karst` landed: in
 * the shared set it moved 11 of the 18 non-highland maps' composed terrain.
 * Keeping it out of this set and letting a theme opt in by name
 * (`TerrainTones.paletteRamps`) makes adding a biome's colours a change to
 * that biome only. `PALETTE_HEXES` stays the whole palette, because it is
 * also the palette GUARANTEE every test checks output against, and a karst
 * grey on a highland map is a palette entry.
 */
export const SHARED_PALETTE_HEXES: readonly string[] = [
  ...Object.values(ramps)
    .filter((ramp) => ramp.theme_only !== true)
    .flatMap((ramp) => ramp.colors),
  ...Object.values(reserved).flatMap((band) => Object.values(band.colors)),
];

const themePalettes = new Map<string, readonly string[]>();

/** The set `tones`' theme quantises onto: the shared palette plus any
 *  theme-only ramp it names. Memoised by the ramp list, so the hot builder
 *  loops pay one Map lookup per call rather than a rebuild. An unknown ramp
 *  name throws -- a typo here would otherwise quantise a whole biome onto
 *  the shared palette and look merely "a bit off". */
export function quantisePalette(tones: Pick<TerrainTones, 'paletteRamps' | 'paletteExtra'>): readonly string[] {
  const names = tones.paletteRamps ?? [];
  // GH-3248 (mock): colours the app adds by value, after the ramps'.
  const added = tones.paletteExtra ?? [];
  if (names.length === 0 && added.length === 0) return SHARED_PALETTE_HEXES;
  const key = `${names.join(',')}|${added.join(',')}`;
  const cached = themePalettes.get(key);
  if (cached) return cached;
  const extra = names.flatMap((name) => {
    const ramp = ramps[name];
    if (!ramp) throw new Error(`quantisePalette: unknown palette ramp "${name}"`);
    return ramp.theme_only === true ? ramp.colors : [];
  });
  const built = [...SHARED_PALETTE_HEXES, ...extra, ...added];
  themePalettes.set(key, built);
  return built;
}

/**
 * GH-3100: the two answers below are remembered. Both are pure (a colour string in, a value out), and the terrain builders
 * ask them the same few hundred questions for every tile: cutting one 32x32 chunk of a large map parsed and searched its
 * way through about 60 ms of them (Node), and a collapsed house cuts a chunk on the frame it falls. Remembered, the cut is
 * about 13 ms, and every float it writes is the one it wrote before: an answer is stored only after it has been computed
 * the long way, and is never changed.
 *
 * Each store holds at most `TONE_CACHE_LIMIT` answers and is emptied when it is full, so a session that walks many themes
 * cannot grow it without end. A 96x96 map asks about a hundred distinct colours (117 parsed and 46 searched in the first
 * build of long_crest, read once by hand on 23 Dec 2026; nothing gates that figure).
 *
 * The nearest-entry answers are kept per palette ARRAY, by identity. A palette must therefore not be changed once it has been
 * asked about: an entry added to it later would not be found for a colour already answered. Every caller passes one of the
 * arrays `quantisePalette` hands out, which are built once and never written again.
 */
export const TONE_CACHE_LIMIT = 4096;

const parsedHex = new Map<string, readonly [number, number, number]>();
const nearestByPalette = new WeakMap<readonly string[], Map<string, string>>();
const work = { parses: 0, searches: 0 };

/** How many colour strings have been parsed and how many palette searches run, the long way, since the module loaded.
 *  For the specs: a count is a gate a clock cannot be. */
export function toneWork(): { readonly parses: number; readonly searches: number } {
  return { parses: work.parses, searches: work.searches };
}

function remember<V>(store: Map<string, V>, key: string, value: V): V {
  if (store.size >= TONE_CACHE_LIMIT) store.clear();
  store.set(key, value);
  return value;
}

function hexToRgb(hex: string): readonly [number, number, number] {
  const known = parsedHex.get(hex);
  if (known !== undefined) return known;
  work.parses++;
  const h = hex.charAt(0) === '#' ? hex.slice(1) : hex;
  return remember(parsedHex, hex, [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)] as const);
}

function rgbToHex(r: number, g: number, b: number): string {
  const byte = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${byte(r)}${byte(g)}${byte(b)}`.toUpperCase();
}

/**
 * sRGB-space alpha composite, hex in, hex out -- the same arithmetic Pixi's
 * `Graphics.fill({ color, alpha })` performs against whatever is already on
 * screen. Deliberately not linear: the goal is to reproduce the byte value
 * Pixi produces, then quantise it, not to relight it.
 */
export function composite(base: string, over: string, alpha: number): string {
  const [br, bg, bb] = hexToRgb(base);
  const [or, og, ob] = hexToRgb(over);
  return rgbToHex(br * (1 - alpha) + or * alpha, bg * (1 - alpha) + og * alpha, bb * (1 - alpha) + ob * alpha);
}

/**
 * Nearest palette entry to `hex`, by squared Euclidean distance in RGB. Not
 * perceptually ideal, and it does not need to be: every input reaching this
 * function is a near-miss of a palette entry by construction (a composite of
 * palette colours), so the nearest entry is unambiguous.
 *
 * Total over its input: `palette` is never empty in practice (it is always
 * `PALETTE_HEXES`, which the last test in tones.test.ts asserts has more than
 * 40 entries), so this always returns one of `palette`'s own entries -- no
 * hex, known or not, can produce an off-palette output.
 */
export function quantise(hex: string, palette: readonly string[]): string {
  // Remembered per PALETTE (GH-3100): the same colour snaps to different entries on different palettes.
  let answers = nearestByPalette.get(palette);
  if (answers === undefined) nearestByPalette.set(palette, (answers = new Map()));
  const known = answers.get(hex);
  if (known !== undefined) return known;
  work.searches++;
  const [r, g, b] = hexToRgb(hex);
  let best = palette[0];
  let bestDist = Infinity;
  for (const candidate of palette) {
    const [cr, cg, cb] = hexToRgb(candidate);
    const dist = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2;
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }
  return remember(answers, hex, best);
}

/**
 * Pixi's per-tile ground-tone decision (`drawTerrain`), reproduced in the
 * same order and quantised once at the end:
 *
 * | tile                        | Pixi source          | composite |
 * |------------------------------|----------------------|-----------|
 * | open ground (either scatter) | renderer.ts:1514-1518| `open` at a fixed alpha -- see below |
 * | road                         | renderer.ts:1522-1525| open wash, then `road` at `0.85` |
 * | under a (sprited) structure  | renderer.ts:1489-1491| `open` at `0.92 + rnd * 0.08`, then `underBuilding` at `0.22` |
 * | blocked, ridge decor         | renderer.ts:1439-1452| `rock` at `0.92` |
 *
 * `rnd` is `tileHash(x, y)` -- the same per-tile hash Pixi's `h2` produces,
 * extracted verbatim in Task B2.1. `background` is the base beneath the
 * first fill on every tile: Pixi never clears `terrainG` to anything else,
 * so the canvas's own clear colour (`RendererOptions.background`) is what a
 * `< 1` alpha reveals underneath. It is a parameter here rather than an
 * import so this module stays a pure function of its inputs.
 *
 * The open-ground wash uses a FIXED alpha, not Pixi's per-tile hash jitter
 * (`0.92 + rnd * 0.08`, or `0.96 + rnd * 0.04` on sward) -- a Task B2.5
 * review ruling. Quantised, that jitter's raw range does not survive as
 * texture: sweeping `rnd` over the `arid` theme's own tones lands on exactly
 * two palette entries, assigned by tile hash, which is a checkerboard by
 * construction rather than the smooth per-tile variation Pixi's continuous
 * alpha produces. Quantisation makes it worse, not just flatter: the
 * darker of the two entries sits outside the jitter's own continuous range,
 * so the step between adjacent tiles ends up LARGER than the entire range
 * Pixi's jitter ever spanned. Any alpha from 0.96 to 1.0 quantises to the
 * same single entry for `arid`, so 1.0 is used -- the simplest value that
 * settles the choice, not a tuned one. `buildScatter`'s grain now supplies
 * the per-tile texture the jitter was standing in for, which is what makes
 * dropping it free rather than a loss. The under-building wash (the other
 * `openWash` below) keeps its jitter -- it was not what this ruling measured
 * or asked to change, and a building's footprint is small enough that its
 * checkerboard, if any, was never the complaint.
 */
export function groundTone(
  input: TerrainInput,
  tones: TerrainTones,
  ti: number,
  palette: readonly string[],
  background: string
): string {
  const x = ti % input.width;
  const y = Math.floor(ti / input.width);
  const rnd = tileHash(x, y);
  const decorHere = input.decor ? input.decor[ti] : 0;

  // A `^` tile takes the ridge tone by its symbol, not by the mask -- see
  // `tileSurface` (`control-map.ts`) for why.
  if (decorHere === DECOR_RIDGE) {
    return quantise(composite(background, tones.rock, 0.92), palette);
  }
  if (input.blocked[ti] !== 0) {
    const openWash = composite(background, tones.open, 0.92 + rnd * 0.08);
    return quantise(composite(openWash, tones.underBuilding, 0.22), palette);
  }

  const openWash = composite(background, tones.open, 1);

  if (decorHere === DECOR_ROAD) {
    return quantise(composite(openWash, tones.road, 0.85), palette);
  }

  // A marsh tile takes the theme's mud tone when it has one (R-11), else the
  // open wash below, so a theme without `marsh` is byte-identical.
  if (decorHere === DECOR_MARSH && tones.marsh !== undefined) {
    return quantise(composite(background, tones.marsh, 1), palette);
  }

  return quantise(openWash, palette);
}
