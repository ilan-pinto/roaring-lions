/**
 * GH-3054: the four `qarn_hadid` scenes stay lit now that the fog follows the ground. The sandbox is built and stepped here as the app
 * builds and steps it (`sandboxSpawns` with `&layout=table`), the scene's own order is run, and the fog is the game's. What the
 * scenes check must be in the light, and the drone that lights it must be out of the picture and at rest.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { applyTerrain, parseMap, units } from '@lions/data';
import { maps } from '@lions/data/content';
import { sandboxAnchors } from '../../../packages/app/src/sandbox-anchors';
import { sandboxSpawns } from '../../../packages/app/src/sandbox-spawn';
import { standMapStructures } from '../../../packages/app/src/map-sim';
import { FogTracker } from '../../../packages/app/src/net/computer/fog-tracker';
import { AFTERMATH_SCENARIO, CAPTURE_VIEWPORT, QARN_LOOKOUT, RAGDOLL_SCENARIO, RUBBLE_SCENARIO, SOFT_SMOKE_SCENARIO, type Scenario } from './capture-protocol';

const pm = parseMap(maps.qarn_hadid);
const DRONE = 11;
const END = 300;

/** The sandbox at the capture tick, with `command` run at the lookout's tick exactly as the page runs it. */
function run(command: string | null): { sim: Sim; fires: number; drone: [number, number]; lastMove: number } {
  const sim = new Sim({ seed: 20261222, width: pm.width, height: pm.height, capacity: 256 });
  applyTerrain(pm, sim);
  standMapStructures(sim, pm);
  const typeOf = new Map<string, number>();
  for (const u of Object.values(units)) typeOf.set(u.id, sim.addUnitType(u as never));
  sandboxSpawns(sim, typeOf, sandboxAnchors(pm), { tunnel: false, sur: false, civ: false, works: false, layout: 'table' });
  expect(sim.unitTypes[sim.state.typeIdx[DRONE]].id).toBe('recon_drone');
  let fires = 0;
  let lastMove = -1;
  const st = sim.state;
  while (sim.tickCount < END) {
    if (command !== null && sim.tickCount === QARN_LOOKOUT.atTick) new Function('window', command)({ __lions: { sim } });
    const [x, y] = [st.posX[DRONE], st.posY[DRONE]];
    for (const e of sim.tick()) if (e.kind === 'fire') fires++;
    if (st.posX[DRONE] !== x || st.posY[DRONE] !== y) lastMove = sim.tickCount;
  }
  return { sim, fires, drone: [st.posX[DRONE] / 65536, st.posY[DRONE] / 65536], lastMove };
}

/** A ground point's place on screen, px from the frame's centre. The iso projection as literals (64x32 px a tile, 10 px a level). */
function screen(s: Scenario, x: number, y: number, lift: number): [number, number] {
  const [cx, cy] = s.cameraTile!;
  return [(x - cx - (y - cy)) * 32 * s.zoom!, ((x - cx + (y - cy)) * 16 - lift * 10) * s.zoom!];
}

/** Tile centres inside the frame. */
function inFrame(s: Scenario): [number, number][] {
  const [cx, cy] = s.cameraTile!;
  const base = pm.elevation[Math.floor(cy) * pm.width + Math.floor(cx)];
  const out: [number, number][] = [];
  for (let y = 0; y < pm.height; y++) for (let x = 0; x < pm.width; x++) {
    const [sx, sy] = screen(s, x + 0.5, y + 0.5, pm.elevation[y * pm.width + x] - base);
    if (Math.abs(sx) <= CAPTURE_VIEWPORT.width / 2 && Math.abs(sy) <= CAPTURE_VIEWPORT.height / 2) out.push([x + 0.5, y + 0.5]);
  }
  return out;
}

/** The middle of everything each scene stamps, and the reach of each mark, in tiles. */
const MARKS: [string, Scenario, [number, number][]][] = [
  ['aftermath', AFTERMATH_SCENARIO, [[30.5, 28.5], [34.5, 31.5], [38.5, 36.5]]],
  ['rubble', RUBBLE_SCENARIO, [[38.5, 36.5], [31, 29]]],
  ['ragdoll', RAGDOLL_SCENARIO, [[37.5, 36.5], [39.5, 36.5]]],
  ['soft-smoke', SOFT_SMOKE_SCENARIO, [[32, 30.75], [34.5, 30.75], [37, 30.75], [32, 33.25], [34.5, 33.25], [37, 33.25]]],
];

describe('GH-3054: the qarn_hadid scenes stay lit', () => {
  const flown = run(QARN_LOOKOUT.command);
  const still = run(null);
  const fog = new FogTracker(flown.sim, 0);
  fog.step();
  const dark = new FogTracker(still.sim, 0);
  dark.step();
  const share = (f: FogTracker, s: Scenario): number => {
    const t = inFrame(s);
    return t.filter(([x, y]) => f.visibleTile(x, y)).length / t.length;
  };

  it('the drone gets there, and is at rest well before the capture', () => {
    expect(flown.drone).toEqual([...QARN_LOOKOUT.tile]);
    expect(flown.lastMove).toBeGreaterThan(QARN_LOOKOUT.atTick);
    expect(flown.lastMove).toBeLessThan(150);
  });

  it('sending it starts no fight of its own', () => {
    expect(flown.fires).toBe(still.fires);
  });

  it.each(MARKS)('%s: its order is the lookout, its marks are lit and so is most of its frame', (_id, s, marks) => {
    expect(s.sandboxMap).toBe('qarn_hadid');
    expect(s.targetTick).toBe(END);
    expect(s.orders?.atTick).toBe(QARN_LOOKOUT.atTick);
    expect(s.orders?.commands[0]).toBe(QARN_LOOKOUT.command);
    for (const [x, y] of marks) expect(fog.visibleTile(x, y), `(${x}, ${y})`).toBe(true);
    expect(share(fog, s)).toBeGreaterThan(0.7);
    // Without it more than a third of the frame is dark, which is why it flies.
    expect(share(dark, s)).toBeLessThan(0.66);
  });

  it.each(MARKS)('%s: the drone stands outside the frame, however high it is drawn', (_id, s) => {
    for (let lift = 0; lift <= 12; lift++) {
      const [sx, sy] = screen(s, flown.drone[0], flown.drone[1], lift);
      expect(Math.max(Math.abs(sx) - CAPTURE_VIEWPORT.width / 2, Math.abs(sy) - CAPTURE_VIEWPORT.height / 2)).toBeGreaterThan(100);
    }
  });
});
