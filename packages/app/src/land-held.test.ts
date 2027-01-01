/**
 * GH-3389: a closed mission leaves nothing of its map's land in memory.
 *
 * The cut rock and the curved outline are kept in their modules between calls (`CUT` and `SPARE` in `cliff.ts`; `MADE`,
 * `OUTLINE` and `LAST` in `cliff-round.ts`), so a building that falls is redrawn inside a frame. Nothing let them go, and every
 * map with cut cliffs left 3 to 10 MiB behind in the menu (CI's memory walk, PR 3516). This boots a REAL `ThreeRenderer` with a
 * fake GPU on the shipped map, draws it, disposes it, and weighs what is left.
 *
 * It weighs bytes and names no store. `crowdOut` comes before each weighing: a store that is NOT emptied would else be full of
 * this same map already, and read nothing. The control: the same land drawn with no renderer to close is held, until
 * `forgetLandWork`; so a weighing that sees nothing fails here.
 */
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, paletteColor, structures as structureCatalogue, type MapId, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { ThreeRenderer, composeTerrainFrom } from '../../render/src/three/ThreeRenderer';
import { crownMask, DECOR_RIDGE, forgetLandWork, liftCrowns } from '../../render/src/three/terrain';
import { rendererOptionsFor } from './renderer-options';
import { withLandGround } from './land-ground';

// The one place a GPU is asked for. Everything else of the renderer is the real one. A plain function and not `vi.spyOn`: a spy
// keeps every `this` it was called on, which here is the renderer being weighed (20 MiB).
(ThreeRenderer.prototype as unknown as { makeGlRenderer(): unknown }).makeGlRenderer = () => ({
  domElement: {},
  setClearColor(): void {},
  render(): void {},
  getContext: () => ({ isContextLost: () => false }),
  forceContextLoss(): void {},
  dispose(): void {},
});

setFlagsFromString('--expose_gc');
const collect = runInNewContext('gc') as () => void;
const MIB = 1024 * 1024;

/**
 * What is reachable now, in MiB: objects and typed arrays both. The loop turns first: a renderer's unfinished loads, and every
 * `WeakRef` read this turn, hold it until then (20 MiB, when this weighed at once). Then again until three readings agree: V8
 * drops code it has not run lately some collections later, 4 MiB of it here.
 */
async function weigh(): Promise<number> {
  const seen: number[] = [];
  for (let i = 0; i < 40; i++) {
    await new Promise((done) => setTimeout(done, 10));
    collect();
    const m = process.memoryUsage();
    seen.push((m.heapUsed + m.arrayBuffers) / MIB);
    const last = seen.slice(-3);
    if (i >= 4 && Math.max(...last) - Math.min(...last) < 0.05) break;
  }
  return seen[seen.length - 1] as number;
}

function world(id: MapId, land: boolean) {
  const file = { ...(maps[id] as MapJson) };
  if (!land) delete file.land;
  const map = parseMap(file);
  const sim = new Sim({ seed: 1, width: map.width, height: map.height, capacity: 4 });
  applyTerrain(map, sim);
  const types = new Map<string, number>();
  for (const [name, spec] of Object.entries(structureCatalogue)) types.set(name, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of map.structures) sim.addStructure(types.get(b.type) as number, b.tiles);
  const { options } = withLandGround(rendererOptionsFor(map, { colorVision: 'default', quality: 'high' }, '/'), map, { preset: 'high' });
  return { map, sim, options };
}

/** A mission's renderer from boot to close. */
function openAndClose(id: MapId, land: boolean): void {
  const { map, sim, options } = world(id, land);
  const r = new ThreeRenderer(sim, options);
  r.setDecor(map.decor);
  r.setElevation(map.elevation);
  r.frame(1, 0);
  r.dispose();
}

function drawWithoutRenderer(id: MapId): void {
  const { map, sim, options } = world(id, true);
  const crown = crownMask(map.decor, sim.blocked, map.elevation, map.width, map.height);
  if (options.terrainTones === undefined) throw new Error('no tones');
  composeTerrainFrom(null, sim, map.decor, liftCrowns(map.elevation, crown), () => true, options.terrainTones, paletteColor, paletteColor('shadow.1'), crown, false);
}

/** Small ridges, each another rock: they push a map's work out of any store that keeps the last few. */
function crowdOut(id: MapId): void {
  const { terrainTones } = world(id, true).options;
  if (terrainTones === undefined) throw new Error('no tones');
  const size = 16;
  for (let k = 0; k < 6; k++) {
    const sim = new Sim({ seed: 1, width: size, height: size, capacity: 4 });
    const decor = new Uint8Array(size * size);
    const levels = new Uint8Array(size * size);
    for (let y = 4; y < 8; y++) {
      for (let x = 3; x < 6 + k; x++) {
        const t = y * size + x;
        decor[t] = DECOR_RIDGE;
        levels[t] = 2;
        sim.blocked[t] = 1;
      }
    }
    composeTerrainFrom(null, sim, decor, levels, () => true, terrainTones, paletteColor, paletteColor('shadow.1'), undefined, false);
  }
}

const middle = (v: readonly number[]): number => [...v].sort((a, b) => a - b)[v.length >> 1] as number;

describe('GH-3389: closing a mission lets its land go', { timeout: 120_000 }, () => {
  it.each(['qarn_hadid_3', 'umm_zeitoun_4', 'tel_marum_3'] as MapId[])('%s', async (id) => {
    openAndClose(id, false); // the code, and the tables every map shares
    const left: number[] = [];
    const drawn: number[] = [];
    // The middle of three rounds: V8 drops some megabytes of its own once or twice, in the middle of any of them.
    for (let round = 0; round < 4; round++) {
      crowdOut(id);
      forgetLandWork();
      const before = await weigh();
      openAndClose(id, true);
      const closed = await weigh();
      drawWithoutRenderer(id);
      const held = await weigh();
      forgetLandWork();
      const forgotten = await weigh();
      if (round === 0) continue; // this map's code is compiled in the first
      left.push(closed - before);
      drawn.push(held - forgotten);
    }
    const say = (v: readonly number[]): string => v.map((n) => n.toFixed(2)).join(' ');
    console.log(`[land-held] ${id}: left by a closed mission ${say(left)} MiB; its land when nothing lets it go ${say(drawn)}`);
    expect(middle(drawn), 'the control: the land of this map is weighed').toBeGreaterThan(2);
    expect(middle(left), 'MiB left after the mission closed').toBeLessThan(0.75);
  });
});
