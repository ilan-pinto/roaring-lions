/**
 * GH-3054: the four `qarn_hadid` scenes are drawn with no fog of war (`QARN_CLEAR`), because the fog follows the ground now and
 * would leave half of each frame dark. That lifting the fog lights every tile is `ThreeRenderer.set-viewer.test.ts`'s to prove; here:
 * each scene does it, does it before what it photographs, and shows nobody new by it. The sandbox is built and stepped as the app
 * does it (`sandboxSpawns` with `&layout=table`).
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { applyTerrain, parseMap, units } from '@lions/data';
import { maps } from '@lions/data/content';
import { sandboxAnchors } from '../../../packages/app/src/sandbox-anchors';
import { sandboxSpawns } from '../../../packages/app/src/sandbox-spawn';
import { standMapStructures } from '../../../packages/app/src/map-sim';
import { FogTracker } from '../../../packages/app/src/net/computer/fog-tracker';
import { AFTERMATH_SCENARIO, CAPTURE_VIEWPORT, QARN_CLEAR, RAGDOLL_SCENARIO, RUBBLE_SCENARIO, SOFT_SMOKE_SCENARIO, type Scenario } from './capture-protocol';

const pm = parseMap(maps.qarn_hadid);
/** The enemy pickup that stands inside three of the frames. */
const TRUCK = 22;
const SCENES: [string, Scenario][] = [
  ['aftermath', AFTERMATH_SCENARIO], ['rubble', RUBBLE_SCENARIO], ['ragdoll', RAGDOLL_SCENARIO], ['soft-smoke', SOFT_SMOKE_SCENARIO],
];

/** The sandbox at the capture tick, with the orders run as the page runs them, or not. */
function atCapture(cleared: boolean): { sim: Sim; views: unknown[]; truckMoved: number } {
  const views: unknown[] = [];
  let truckMoved = -1;
  const sim = new Sim({ seed: 20260727, width: pm.width, height: pm.height, capacity: 256 });
  applyTerrain(pm, sim);
  standMapStructures(sim, pm);
  const typeOf = new Map<string, number>();
  for (const u of Object.values(units)) typeOf.set(u.id, sim.addUnitType(u as never));
  sandboxSpawns(sim, typeOf, sandboxAnchors(pm), { tunnel: false, sur: false, civ: false, works: false, layout: 'table' });
  const page = { __lions: { sim, renderer: { setViewer: (v: unknown) => views.push(v) } } };
  while (sim.tickCount < 300) {
    if (cleared && sim.tickCount === QARN_CLEAR.atTick) new Function('window', QARN_CLEAR.commands.join('\n'))(page);
    const [x, y] = [sim.state.posX[TRUCK], sim.state.posY[TRUCK]];
    sim.tick();
    if (sim.state.posX[TRUCK] !== x || sim.state.posY[TRUCK] !== y) truckMoved = sim.tickCount;
  }
  return { sim, views, truckMoved };
}

/** Whether a ground point is inside the frame grown by `margin` px. The iso projection as literals: 64x32 px a tile, 10 px a level. */
function inFrame(s: Scenario, x: number, y: number, margin = 0): boolean {
  const [cx, cy] = s.cameraTile!;
  const lift = pm.elevation[Math.floor(y) * pm.width + Math.floor(x)] - pm.elevation[Math.floor(cy) * pm.width + Math.floor(cx)];
  const sx = (x - cx - (y - cy)) * 32 * s.zoom!;
  const sy = ((x - cx + (y - cy)) * 16 - lift * 10) * s.zoom!;
  return Math.abs(sx) <= CAPTURE_VIEWPORT.width / 2 + margin && Math.abs(sy) <= CAPTURE_VIEWPORT.height / 2 + margin;
}

describe('GH-3054: the qarn_hadid scenes are drawn with no fog of war', () => {
  const { sim, views, truckMoved } = atCapture(true);
  const before = atCapture(false).sim;
  const fog = new FogTracker(before, 0);
  fog.step();

  it('takes the spectator\'s view, once', () => {
    expect(views).toEqual(['all']);
  });

  it('sends the truck away and changes nobody else', () => {
    expect(sim.unitTypes[sim.state.typeIdx[TRUCK]].id).toBe('technical');
    expect(sim.state.alive[TRUCK]).toBe(1);
    expect(truckMoved).toBeGreaterThan(QARN_CLEAR.atTick);
    expect(truckMoved).toBeLessThan(260);
    expect(sim.entityCount).toBe(before.entityCount);
    const row = (s: Sim, i: number): number[] => [s.state.alive[i], s.state.posX[i], s.state.posY[i], s.state.facing[i], s.state.hp[i], s.state.curTarget[i]];
    for (let i = 0; i < sim.entityCount; i++) if (i !== TRUCK) expect(row(sim, i), `unit ${i}`).toEqual(row(before, i));
  });

  it.each(SCENES)('%s lifts it first, well before its capture tick', (_id, s) => {
    expect(s.sandboxMap).toBe('qarn_hadid');
    expect(s.targetTick).toBe(300);
    expect(s.orders?.atTick).toBe(QARN_CLEAR.atTick);
    expect(s.orders?.commands.slice(0, 2)).toEqual(QARN_CLEAR.commands);
  });

  it.each(SCENES)('%s needs it: the game\'s own fog would leave a third of the frame dark or more', (_id, s) => {
    let lit = 0;
    let all = 0;
    for (let y = 0; y < pm.height; y++) for (let x = 0; x < pm.width; x++) {
      if (!inFrame(s, x + 0.5, y + 0.5)) continue;
      all++;
      if (fog.visibleTile(x + 0.5, y + 0.5)) lit++;
    }
    expect(all).toBeGreaterThan(200);
    expect(lit / all).toBeLessThan(0.66);
  });

  it.each(SCENES)('%s shows no enemy by it: none stands in or near the frame', (_id, s) => {
    let hostile = 0;
    for (let i = 0; i < sim.entityCount; i++) {
      // A living one: the few who died early lie past the frame's corner, as they always have.
      if (sim.state.side[i] !== 1 || sim.state.alive[i] === 0) continue;
      hostile++;
      expect(inFrame(s, sim.state.posX[i] / 65536, sim.state.posY[i] / 65536, 200), `unit ${i}`).toBe(false);
    }
    expect(hostile).toBeGreaterThan(5);
  });
});
