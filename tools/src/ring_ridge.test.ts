/**
 * GH-3187 (the manager, 29 Dec 2026): a unit's ring beside a one-tile ridge stays near the ground the unit stands on. It
 * does not climb the ridge's flank; where the ridge is higher, the ring runs on under it.
 *
 * Run 17's picture of tel_marum_2 had the task force parked against a ridge, and the team rings of four vehicles ran up
 * its flank, two of them to the crest: a ring took the height of the drawn ground at each of its vertices
 * (`decalGroundY`), and on that map the ground really rises there. This sweeps the real map: every tile a vehicle can
 * stand on within two tiles of a ridge, the widest carrier's SELECTED ring (the largest ring that tile will see), four
 * headings, five places in the tile, written by the batch's own `writeRingAttributes` through the renderer's sampler
 * (`ringGroundY`).
 *
 * The limit is a LITERAL: a tenth of a tile (0.3 m), and over it the lift every mark has over the ground it lies on (its
 * sag lift, 0.08 at the most, and its 0.01 clearance). Only the RIDGE's rise is held: tel_marum_2 is a hill, and where the
 * hillside a ridge stands on is itself higher than the limit, the ring lies on that hillside as it does on any slope.
 *
 * `ThreeRenderer.selection-ring.test.ts` holds the other half: that the renderer hands a ring THIS sampler on such a map.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, paletteColor, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { composeTerrainFrom } from '../../packages/render/src/three/ThreeRenderer';
import { crownMask, liftCrowns, buildTerrainSurface, humpRiseAt, type TerrainInput } from '../../packages/render/src/three/terrain';
import { fieldWorldY } from '../../packages/render/src/three/terrain/surface';
import { cliffContext } from '../../packages/render/src/three/terrain/cliff';
import { decalGroundY, ringGroundY } from '../../packages/render/src/three/ground-height';
import { ringGridFor, writeRingAttributes, type GridScratch } from '../../packages/render/src/three/units/selection-ring';
import { rendererOptionsFor } from '../../packages/app/src/renderer-options';
import { withLandGround } from '../../packages/app/src/land-ground';

const note = (line: string): void => {
  if (process.env.LAND_NOTES !== undefined) console.log(line);
};

/** A tenth of a tile in world units (a tile is one world unit across). */
const LIMIT = 0.1;
/** What any mark stands over the ground it lies on, at the most: the sag lift's cap and the clearance. */
const MARK_LIFT = 0.08 + 0.01;
/** The widest carrier's selected ring, restated: 1.61 by 1.05 tiles (the Namer's hull), 1.25 times for a selected unit. */
const ALONG = 1.61 * 1.25;
const ACROSS = 1.05 * 1.25;
/** Half a turn in four steps: an ellipse is the same turned by half a turn. */
const HEADINGS = [0, 1, 2, 3].map((h) => (h / 4) * Math.PI);
const OFFSETS: readonly (readonly [number, number])[] = [[0, 0], [-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]];

/** GH-3325: tel_marum_2's FILE carries no land block until the rounder cliffs (the lead, 30 December 2026), and it is the
 *  one map with one-tile ridges. These tests write the block here, as tel_marum_1's file has it, so the code stays held.
 *  The curves' change puts the block back in the file and drops this. */
function world(id: 'tel_marum_2') {
  const parsed = parseMap({ ...(maps[id] as MapJson), land: (maps.tel_marum_1 as MapJson).land });
  const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  const tones = withLandGround(rendererOptionsFor(parsed, { colorVision: 'default', quality: 'high' }, '/'), parsed, { preset: 'high' }).options.terrainTones;
  if (tones === undefined) throw new Error('no tones');
  const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, tones, paletteColor, paletteColor('shadow.1'), crown, false).composed;
  const input = built.input as TerrainInput;
  const surface = buildTerrainSurface(input);
  return { parsed, sim, input, surface, cliff: cliffContext(input, surface) };
}

describe('GH-3187 a ring beside a one-tile ridge on tel_marum_2', () => {
  const w = world('tel_marum_2');
  const { width, height } = w.parsed;
  const humps = w.input.humps?.mask;
  /** Where a vehicle can stand within two tiles of a ridge. */
  const parked: [number, number][] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = y * width + x;
      if (w.sim.blocked[t] !== 0 || w.sim.boulder[t] !== 0) continue;
      let near = false;
      for (let dy = -2; dy <= 2 && !near; dy++) {
        for (let dx = -2; dx <= 2 && !near; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < width && ny < height && humps !== undefined && humps[ny * width + nx] !== 0) near = true;
        }
      }
      if (near) parked.push([x, y]);
    }
  }

  /** Over every parked place, with the ring's sampler or a mark's: the most any vertex of a ring on a flank stands over
   *  the limit (a tenth of a tile over the ground under its unit, or the hillside under the ridge where that is higher:
   *  tel_marum_2 is a hill, and a ring on a plain slope follows it); how many rings reach a flank; and how far under the
   *  ridge's surface a ring runs at the deepest. */
  function sweep(sampler: 'ring' | 'mark'): { worst: number; onFlank: number; rings: number; deepest: number } {
    const grid: GridScratch = { cx: 0, cz: 0, halfLength: 0, halfWidth: 0, facingRad: 0 };
    const n = ringGridFor(ALONG, ACROSS);
    const pos = new Float32Array(n * n * 3);
    const col = new Float32Array(n * n * 3);
    const ax = new Float32Array(n * n * 2);
    let worst = -Infinity;
    let deepest = 0;
    let onFlank = 0;
    let rings = 0;
    for (const [tx, ty] of parked) {
      for (const [ox, oz] of OFFSETS) {
        const cx = tx + 0.5 + ox;
        const cz = ty + 0.5 + oz;
        const centre = decalGroundY(w.surface, width, height, cx, cz, w.cliff);
        const sampleY = sampler === 'ring'
          ? (x: number, z: number): number => ringGroundY(w.surface, width, height, x, z, centre, w.cliff)
          : (x: number, z: number): number => decalGroundY(w.surface, width, height, x, z, w.cliff);
        for (const headingRad of HEADINGS) {
          writeRingAttributes(pos, col, ax, 0, { x: cx, z: cz, radiusTiles: ALONG, color: [1, 1, 1], alongTiles: ALONG, acrossTiles: ACROSS, headingRad }, sampleY, grid, n);
          rings++;
          let flank = false;
          for (let v = 0; v < n * n; v++) {
            const x = pos[v * 3] as number;
            const y = pos[v * 3 + 1] as number;
            const z = pos[v * 3 + 2] as number;
            if (humpRiseAt(w.surface, x, z) > 0) {
              flank = true;
              // The hillside the ridge stands on, where that is itself over the limit: the ring lies on it, as on any slope.
              worst = Math.max(worst, y - Math.max(centre + LIMIT, fieldWorldY(w.surface, x, z)));
              deepest = Math.max(deepest, decalGroundY(w.surface, width, height, x, z, w.cliff) - y);
            }
          }
          if (flank) onFlank++;
        }
      }
    }
    return { worst, onFlank, rings, deepest };
  }

  it('no vertex of the widest selected ring stands on a flank more than a tenth of a tile, and a mark\'s own lift, over the ground under its unit; a mark\'s height carries it a metre and more over that', () => {
    expect(humps).toBeDefined();
    const ring = sweep('ring');
    const mark = sweep('mark');
    note(`tel_marum_2: ${parked.length} parked tiles, ${ring.rings} rings, ${ring.onFlank} reach a flank; highest over the limit: ring ${ring.worst.toFixed(3)}, as a mark ${mark.worst.toFixed(3)}; deepest under the ridge ${ring.deepest.toFixed(3)}`);
    expect(ring.onFlank).toBeGreaterThan(5000);
    // Falsify: hand the ring a mark's sampler (`decalGroundY`), as the renderer did until now.
    // (The positions are 32-bit floats: 1e-5 of slack.)
    expect(ring.worst).toBeLessThanOrEqual(MARK_LIFT + 1e-5);
    expect(mark.worst).toBeGreaterThan(1 / 3);
    // It goes UNDER the ridge: somewhere the ridge stands a metre and more over the ring.
    expect(ring.deepest).toBeGreaterThan(1 / 3);
  }, 120_000);
});
