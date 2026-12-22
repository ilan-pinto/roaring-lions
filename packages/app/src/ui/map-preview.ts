// The ground a briefing is about, as one pixel per tile (shell-upgrade Phase 3,
// Task 3; spec Decision 4: "a map preview right").
//
// This is `Minimap`'s own terrain painter, taken OUT of the class rather than
// copied beside it. `Minimap` cannot be built off-mission -- its constructor
// demands a live `Sim` (`MinimapDeps.sim`) -- while the deploy screen is up
// before the mission's runtime exists at all. The painter never needed the
// `Sim`: it reads the map's three terrain layers and four tones and nothing
// else. So the loop lives here once, `Minimap.paintTerrain` is a wrapper that
// calls it, and the two screens cannot drift into showing the same ground two
// ways -- one loop, two callers.
//
// What stayed in `Minimap`: the `dataset.source = 'painted'` label (the
// minimap's own way of telling a test WHICH of its two grounds it blitted,
// pre-flight T3 (5)) and the throw on a missing 2D context. Here a missing
// context is an answer, `null`: the deploy screen degrades to no preview
// rather than losing its Deploy button to a canvas that could not be drawn.

import { DECOR } from '@lions/data';
import type { TerrainTones } from '@lions/render';
import type { MinimapMap } from './minimap';

/** The three layers the painter reads, and the two dimensions it needs to
 *  read them -- a structural subset of `MinimapMap` (itself a subset of the
 *  parsed map), so `main.ts`'s own `map` passes straight in. `decor` is
 *  optional: only the marsh reads it (GH-871), so a caller without the decor
 *  layer (deploy, loading, debrief) paints exactly as before. */
export type PreviewMap = Pick<MinimapMap, 'width' | 'height' | 'blocked' | 'boulder' | 'cover'> & {
  readonly decor?: Uint8Array;
};

/** The four tones the painter fills with -- the SAME resolved values the
 *  battlefield is drawn with (`TerrainTones`), so neither caller can show a
 *  differently coloured version of the ground the player is about to fight on.
 *  `marsh` is the wetland's optional fifth, read only where `decor` is set. */
export type PreviewTones = Pick<TerrainTones, 'open' | 'blocked' | 'rock' | 'cover'> & {
  readonly marsh?: string;
};

/**
 * The ground, once: a canvas `map.width` x `map.height`, one pixel per tile.
 *
 * Cover tiers read as the graining they are on the field; `blocked` covers
 * both buildings and rock ridge; a marsh tile (`decor` 6, when the theme has a
 * `marsh` tone) paints that tone, checked before `boulder` because a `~` tile
 * is also a vehicle wall and would otherwise read as rock; `boulder` gets the
 * rock tone because it is rock, and because on `tel_marum` the boulder
 * corridor is a piece of terrain the player has to plan around and therefore
 * has to be able to see. Where layers overlap, blocked wins over marsh wins
 * over boulder wins over cover wins over open, and a cover tier above 3 is
 * clamped onto the last tone rather than reading off the end of the ramp.
 *
 * Returns `null` when the canvas has no 2D context -- the caller decides
 * whether that is fatal (`Minimap`) or a thing to go without (the deploy
 * screen).
 */
export function paintMapTerrain(map: PreviewMap, tones: PreviewTones): HTMLCanvasElement | null {
  const c = document.createElement('canvas');
  c.width = map.width;
  c.height = map.height;
  const g = c.getContext('2d');
  if (!g) return null;
  g.fillStyle = tones.open;
  g.fillRect(0, 0, map.width, map.height);
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const i = y * map.width + x;
      let tone: string | null = null;
      if (map.blocked[i] !== 0) tone = tones.blocked;
      else if (tones.marsh !== undefined && map.decor !== undefined && map.decor[i] === DECOR.marsh) tone = tones.marsh;
      else if (map.boulder[i] !== 0) tone = tones.rock;
      else if (map.cover[i] > 0) tone = tones.cover[Math.min(map.cover[i], 3) - 1];
      if (tone === null) continue;
      g.fillStyle = tone;
      g.fillRect(x, y, 1, 1);
    }
  }
  return c;
}

/** The relief a flat painting loses (GH-2749). A highland ground is one dark open tone with grey ridges, so `tel_marum` read as a
 *  brown block and `long_crest` as brown noise: what makes them places is their ELEVATION, which the painter never read. This is
 *  that relief as one signed shade a tile, the light from the north-west (the top-left of the picture): a tile that stands above
 *  its north-western neighbour faces the light (+), one below it is in shade (-), and higher ground is a little lighter overall.
 *  Pure, so a literal grid can pin it; a map with flat or no elevation shades nothing (every value 0). */
export const RELIEF_SLOPE_PER_LEVEL = 0.2;
export const RELIEF_SLOPE_CAP = 0.45;
export const RELIEF_HEIGHT_MAX = 0.16;

export function reliefShade(width: number, height: number, elevation: Uint8Array): Float32Array {
  const out = new Float32Array(width * height);
  let lo = 255;
  let hi = 0;
  for (let i = 0; i < width * height; i++) {
    lo = Math.min(lo, elevation[i]);
    hi = Math.max(hi, elevation[i]);
  }
  if (hi <= lo) return out;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const nw = Math.max(0, y - 1) * width + Math.max(0, x - 1);
      const slope = Math.max(-RELIEF_SLOPE_CAP, Math.min(RELIEF_SLOPE_CAP, (elevation[i] - elevation[nw]) * RELIEF_SLOPE_PER_LEVEL));
      out[i] = slope + (RELIEF_HEIGHT_MAX * (elevation[i] - lo)) / (hi - lo);
    }
  }
  return out;
}

/** Lays `reliefShade` over a painted preview: `lit` at the shade's strength where it is positive, `shadow` where negative. Tones
 *  are the caller's (palette keys resolved, never literals). A canvas with no 2D context is left as it is. */
export function paintMapRelief(c: HTMLCanvasElement, map: { width: number; height: number; elevation: Uint8Array }, lit: string, shadow: string): void {
  const g = c.getContext('2d');
  if (!g) return;
  const shade = reliefShade(map.width, map.height, map.elevation);
  for (let i = 0; i < shade.length; i++) {
    const s = shade[i];
    if (s === 0) continue;
    g.globalAlpha = Math.min(1, Math.abs(s));
    g.fillStyle = s > 0 ? lit : shadow;
    g.fillRect(i % map.width, Math.floor(i / map.width), 1, 1);
  }
  g.globalAlpha = 1;
}
