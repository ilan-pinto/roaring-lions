/**
 * GH-3054: the four `qarn_hadid` scenes are drawn with no fog of war (`QARN_CLEAR`), because the fog follows the ground now and
 * would leave half of each frame dark. That lifting the fog lights every tile is `ThreeRenderer.set-viewer.test.ts`'s to prove; here:
 * each scene does it, does it before what it photographs, and shows nobody new by it. The sandbox is built and stepped as the app
 * does it (`sandboxSpawns` with `&layout=table`).
 *
 * GH-3507: and nobody fires in them, whatever a missile's speed is, so no picture here holds a muzzle flash and none moves with a
 * change to the fight.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { applyTerrain, parseMap, units } from '@lions/data';
import { maps } from '@lions/data/content';
import { sandboxAnchors } from '../../../packages/app/src/sandbox-anchors';
import { sandboxSpawns } from '../../../packages/app/src/sandbox-spawn';
import { standMapStructures } from '../../../packages/app/src/map-sim';
import { PROJ_SPEED } from '../../../packages/sim/src/tuning';
import { FogTracker } from '../../../packages/app/src/net/computer/fog-tracker';
import { AFTERMATH_SCENARIO, CAPTURE_VIEWPORT, QARN_CLEAR, RAGDOLL_SCENARIO, RUBBLE_SCENARIO, SOFT_SMOKE_SCENARIO, type Scenario } from './capture-protocol';

const pm = parseMap(maps.qarn_hadid);
/** The enemy pickup that stands inside three of the frames. */
const TRUCK = 22;
/** The militia cell the sandbox force finds at tick 137 and, left alone, shoots. */
const CELL = 17;
/** The guided, shoulder-fired and rocket-battery speeds (`PROJ_SPEED` 3, 4, 9), Q16.16: before GH-3507 and after. Literals. */
const MISSILE_SPEEDS: [string, [number, number, number]][] = [
  ['before', [262144, 393216, 327680]], ['after', [393216, 524288, 458752]],
];
const SCENES: [string, Scenario][] = [
  ['aftermath', AFTERMATH_SCENARIO], ['rubble', RUBBLE_SCENARIO], ['ragdoll', RAGDOLL_SCENARIO], ['soft-smoke', SOFT_SMOKE_SCENARIO],
];

/** The sandbox at the capture tick, with the orders run as the page runs them, or not. */
function atCapture(cleared: boolean): { sim: Sim; views: unknown[]; lastMoved: Map<number, number>; fired: string[] } {
  const views: unknown[] = [];
  const lastMoved = new Map<number, number>();
  const fired: string[] = [];
  const sim = new Sim({ seed: 20260727, width: pm.width, height: pm.height, capacity: 256 });
  applyTerrain(pm, sim);
  standMapStructures(sim, pm);
  const typeOf = new Map<string, number>();
  for (const u of Object.values(units)) typeOf.set(u.id, sim.addUnitType(u as never));
  sandboxSpawns(sim, typeOf, sandboxAnchors(pm), { tunnel: false, sur: false, civ: false, works: false, layout: 'table' });
  const page = { __lions: { sim, renderer: { setViewer: (v: unknown) => views.push(v) } } };
  while (sim.tickCount < 300) {
    if (cleared && sim.tickCount === QARN_CLEAR.atTick) new Function('window', QARN_CLEAR.commands.join('\n'))(page);
    const was = [TRUCK, CELL].map((i) => [i, sim.state.posX[i], sim.state.posY[i]]);
    for (const e of sim.tick()) if (e.kind === 'fire') fired.push(`unit ${e.shooter} at tick ${sim.tickCount}`);
    for (const [i, x, y] of was) if (sim.state.posX[i] !== x || sim.state.posY[i] !== y) lastMoved.set(i, sim.tickCount);
  }
  return { sim, views, lastMoved, fired };
}

/** `atCapture` with the three missile speeds set, and put back. */
function atSpeeds(cleared: boolean, [guided, shoulder, battery]: [number, number, number]): ReturnType<typeof atCapture> {
  const was = PROJ_SPEED.slice();
  try {
    PROJ_SPEED[3] = guided;
    PROJ_SPEED[4] = shoulder;
    PROJ_SPEED[9] = battery;
    return atCapture(cleared);
  } finally {
    PROJ_SPEED.set(was);
  }
}

const row = (s: Sim, i: number): number[] => [s.state.alive[i], s.state.posX[i], s.state.posY[i], s.state.facing[i], s.state.hp[i], s.state.curTarget[i]];

/** Whether a ground point is inside the frame grown by `margin` px. The iso projection as literals: 64x32 px a tile, 10 px a level. */
function inFrame(s: Scenario, x: number, y: number, margin = 0): boolean {
  const [cx, cy] = s.cameraTile!;
  const lift = pm.elevation[Math.floor(y) * pm.width + Math.floor(x)] - pm.elevation[Math.floor(cy) * pm.width + Math.floor(cx)];
  const sx = (x - cx - (y - cy)) * 32 * s.zoom!;
  const sy = ((x - cx + (y - cy)) * 16 - lift * 10) * s.zoom!;
  return Math.abs(sx) <= CAPTURE_VIEWPORT.width / 2 + margin && Math.abs(sy) <= CAPTURE_VIEWPORT.height / 2 + margin;
}

describe('GH-3054: the qarn_hadid scenes are drawn with no fog of war', () => {
  const { sim, views, lastMoved } = atCapture(true);
  const before = atCapture(false).sim;
  const fog = new FogTracker(before, 0);
  fog.step();

  it('takes the spectator\'s view, once', () => {
    expect(views).toEqual(['all']);
  });

  it('sends the truck and the cell away, parked well before the picture, and changes only the four who used to shoot', () => {
    for (const [i, type] of [[TRUCK, 'technical'], [CELL, 'militia_cell']] as const) {
      expect(sim.unitTypes[sim.state.typeIdx[i]].id).toBe(type);
      expect(sim.state.alive[i], type).toBe(1);
      expect(lastMoved.get(i), type).toBeGreaterThan(QARN_CLEAR.atTick);
      expect(lastMoved.get(i), type).toBeLessThan(260);
    }
    // The Lavi, the Namer, the guided-missile team and the mortar team: they stand where they stood, and no longer turn to fire.
    const SHOOTERS = [0, 2, 8, 9];
    for (let i = 0; i < sim.entityCount; i++) {
      if (i === TRUCK || i === CELL) continue;
      if (SHOOTERS.includes(i)) expect(row(sim, i).slice(0, 3), `unit ${i}`).toEqual(row(before, i).slice(0, 3));
      else expect(row(sim, i), `unit ${i}`).toEqual(row(before, i));
    }
  });

  it.each(MISSILE_SPEEDS)('GH-3507: nobody fires by the capture tick, at the missile speeds %s the change; left alone, they do', (_w, speeds) => {
    expect(atSpeeds(true, speeds).fired).toEqual([]);
    // The control: the same count sees the fight when the scene is not cleared, so an empty list is not a blind one.
    expect(atSpeeds(false, speeds).fired.length).toBeGreaterThan(5);
  });

  it('GH-3507: the scenes are the same, unit for unit, at both missile speeds', () => {
    const [a, b] = MISSILE_SPEEDS.map(([, s]) => atSpeeds(true, s).sim);
    expect(a.entityCount).toBe(b.entityCount);
    for (let i = 0; i < a.entityCount; i++) expect(row(a, i), `unit ${i}`).toEqual(row(b, i));
    // The control: the speeds set here do reach the sim. Left alone, a faster missile ends the fight sooner, with fewer shots.
    const [slow, fast] = MISSILE_SPEEDS.map(([, s]) => atSpeeds(false, s).fired.length);
    expect(slow).toBeGreaterThan(fast);
  });

  it.each(SCENES)('%s lifts it first, well before its capture tick', (_id, s) => {
    expect(s.sandboxMap).toBe('qarn_hadid');
    expect(s.targetTick).toBe(300);
    expect(s.orders?.atTick).toBe(QARN_CLEAR.atTick);
    expect(s.orders?.commands.slice(0, QARN_CLEAR.commands.length)).toEqual(QARN_CLEAR.commands);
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
