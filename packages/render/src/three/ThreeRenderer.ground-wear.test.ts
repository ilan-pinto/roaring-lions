/**
 * GH-2056: the ground wear through the renderer's snapshot clock, end to end. `units/ground-wear.test.ts` pins the pure
 * accumulator; this pins the WIRING (`snapshot()` -> `stepGroundWear` -> one `wear` decal through `stampGroundDecal`, into the
 * PERSISTENT pool), which a pure function nobody calls would leave green.
 *
 * Harness: `ThreeRenderer.pivot-fx-wiring.test.ts`'s faked `WebGLRenderer` and a real `Sim`. A hull parked in one tile adds 1
 * a tick (a standing hull), so layers 1, 2 and 3 land at ticks 400, 1,200 and 3,000 (`WEAR_LEVEL_AT`, literals here).
 *
 * Falsification (run, watched red, reverted): deleting the `this.stepGroundWear(i)` call in `snapshot()` fails "lays layer 1".
 */
import { describe, expect, it, vi } from 'vitest';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {}
    render(): void {}
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    dispose(): void {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

const TONES: TerrainTones = {
  open: '#C8B494', cover: ['#8F9464', '#6E7449', '#4E5433'],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#8E9491', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree',
  haze: '#E0B87A',
};

function makeOpts(): RendererOptions {
  return {
    background: '#14150F',
    teamColors: ['#C8B494', '#6E7449', '#8E9491'],
    hullColors: ['#8F9464', '#6E7449', '#4E5433'],
    infantryColors: ['#8F9464', '#6E7449', '#4E5433'],
    groupColors: ['#C8B494', '#6E7449', '#8E9491', '#3A3C33', '#E6D8BE', '#4E5433', '#8E9491', '#F2E8D5', '#6E7449'],
    terrainTones: TONES,
    tracerColors: ['#F2E8D5', '#E6D8BE'],
    shellColors: ['#FFB43C', '#E8541E'],
    flashColor: '#F2E8D5',
    nearMissColor: '#6E7449',
    interceptColor: '#8E9491',
  };
}

/** A tracked hull with the shipped Lavi's rates: 1.1 tiles/s cruise, and the
 *  sim's own turn rate (`turn_per_tick`) is what `CHURN_PIVOT_*` measures the
 *  steered 0.2 turn/s against. `armor.front` clears `SOFT_ARMOR_LIMIT`, so
 *  `updateVehicleAmbientFx`'s infantry gate lets it through. */
const TANK: UnitTypeJson = {
  id: 'mbt_lavi',
  role: 'armor',
  hull: { hp: 1200, armor: { front: 60, side: 40, rear: 25 } },
  mobility: { speed_tiles_s: 1.1 },
  sensors: { optics: 2, sight_tiles: 14, signature: 1 },
};


const HOME = { x: 6.5, y: 6.5 };

interface Decal {
  kind: string;
  x: number;
  z: number;
  simMs: number;
  /** The sim's tick when it was stamped, written by the spy. */
  tickAt?: number;
}
interface Priv {
  stampGroundDecal(s: Decal): boolean;
  decalsPersistent: { liveCount: number };
  decalsFading: { liveCount: number };
}

function world(type: UnitTypeJson, at = HOME): { sim: Sim; r: ThreeRenderer; priv: Priv; wear: Decal[]; tick(n: number): void; id: number } {
  const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 4 });
  const id = sim.spawn(sim.addUnitType(type), 0, fx.from(at.x), fx.from(at.y));
  const r = new ThreeRenderer(sim, makeOpts());
  const priv = r as unknown as Priv;
  const wear: Decal[] = [];
  const stamped = priv.stampGroundDecal.bind(r);
  priv.stampGroundDecal = (s: Decal): boolean => {
    if (s.kind === 'wear') wear.push({ ...s, tickAt: sim.tickCount });
    return stamped(s);
  };
  // Twice: the first snapshot only seeds `prevX`/`curX` from zero-filled slots.
  r.snapshot();
  r.snapshot();
  return {
    sim, r, priv, wear, id,
    tick(n: number): void {
      for (let i = 0; i < n; i++) {
        sim.tick();
        r.snapshot();
      }
    },
  };
}

describe('ground wear through the snapshot clock (GH-2056)', () => {
  it('lays layer 1, 2 and 3 of a parked hull\'s tile at ticks 400, 1200 and 3000, into the persistent pool, dated at the tick', () => {
    const w = world(TANK);
    w.tick(390);
    expect(w.wear, 'before the first threshold').toHaveLength(0);
    w.tick(20);
    expect(w.wear).toHaveLength(1);
    expect(w.wear[0].x).toBe(6.5);
    expect(w.wear[0].z).toBe(6.5);
    expect(w.wear[0].simMs, 'dated at the tick, on the sim clock').toBe((w.wear[0].tickAt ?? -1) * 50);
    expect(w.wear[0].tickAt).toBeGreaterThanOrEqual(395);
    expect(w.wear[0].tickAt).toBeLessThanOrEqual(400);
    expect(w.priv.decalsPersistent.liveCount).toBe(1);
    expect(w.priv.decalsFading.liveCount, 'wear never goes in the fading pool').toBe(0);
    w.tick(800 - 10);
    expect(w.wear).toHaveLength(2);
    w.tick(1800);
    expect(w.wear).toHaveLength(3);
    w.tick(500);
    expect(w.wear, 'the third layer is the last').toHaveLength(3);
    w.r.dispose();
  });

  it('a passenger wears nothing: only the carrier it rides in adds to the ground (tech-artist review, PR 2106)', () => {
    // The sim moves a passenger with its carrier, so its `entitySpeed` is the hull's and, unfiltered, every man aboard
    // wore the ground as a walker. A real `load` order and a real move: nothing about the passengers is injected. The
    // carrier's id is in no track table, so it weighs as `foot` (1 a moving tick) -- the same weight a passenger would
    // add, which makes the two counts distinguishable only by how MANY entities wore the tile.
    // Falsify (run, watched red, reverted): drop `|| st.carriedBy[i] >= 0` from `stepGroundWear` and this reads 3x.
    const CARRIER: UnitTypeJson = {
      id: 'wear_carrier', role: 'apc',
      hull: { hp: 900, armor: { front: 30, side: 20, rear: 15 }, transport_slots: 2 },
      mobility: { speed_tiles_s: 1.5 },
      sensors: { optics: 1, sight_tiles: 10, signature: 0.9 },
    };
    const MAN: UnitTypeJson = { ...TANK, id: 'wear_rifle', role: 'infantry', hull: { hp: 100, armor: { front: 0, side: 0, rear: 0 } }, mobility: { speed_tiles_s: 0.9 } };
    const sim = new Sim({ seed: 1, width: 32, height: 32, capacity: 8 });
    const carrierId = sim.spawn(sim.addUnitType(CARRIER), 0, fx.from(5.2), fx.from(9.5));
    const manIdx = sim.addUnitType(MAN);
    const men = [sim.spawn(manIdx, 0, fx.from(4.5), fx.from(9.5)), sim.spawn(manIdx, 0, fx.from(4.5), fx.from(10.5))];
    const r = new ThreeRenderer(sim, makeOpts());
    r.snapshot();
    r.snapshot();
    const step = (): void => {
      sim.tick();
      r.snapshot();
    };
    sim.queueCommand({ kind: 'load', ids: men, carrier: carrierId });
    for (let t = 0; t < 80 && men.some((m) => sim.state.carriedBy[m] < 0); t++) step();
    if (men.some((m) => sim.state.carriedBy[m] < 0)) throw new Error('the squad never boarded -- fixture assumption broken');
    const weight = (r as unknown as { groundWear: { weight: Uint16Array } }).groundWear.weight;
    const before = weight.reduce((a, b) => a + b, 0);
    sim.queueCommand({ kind: 'move', ids: [carrierId], x: fx.from(24.5), y: fx.from(9.5) });
    let carrierMovingTicks = 0;
    const speed = (r as unknown as { entitySpeed: Float64Array }).entitySpeed;
    for (let t = 0; t < 120; t++) {
      step();
      if (speed[carrierId] >= 0.1) carrierMovingTicks++;
    }
    const added = weight.reduce((a, b) => a + b, 0) - before;
    expect(carrierMovingTicks, 'the carrier actually drove').toBeGreaterThan(60);
    expect(men.every((m) => sim.state.carriedBy[m] === carrierId), 'still aboard').toBe(true);
    expect(added, 'one wearer (the carrier), not three').toBe(carrierMovingTicks);
    r.dispose();
  });

  it('a man standing still wears nothing', () => {
    const w = world({ ...TANK, id: 'inf_squad', role: 'infantry', mobility: { speed_tiles_s: 0.9 } });
    w.tick(1500);
    expect(w.wear).toHaveLength(0);
    w.r.dispose();
  });
});
