/**
 * GH-1197 P3: an explosive direct-fire round hitting a building throws masonry and dust from the HIT FACE,
 * through the real renderer: a `fire` at the structure, then the `structureHit` that resolves it.
 *
 * Harness: the faked `WebGLRenderer` of `ThreeRenderer.versus-leaks.test.ts` (fog starts all-unseen and nothing
 * calls `frame()`, so a tile is in sight only where a test writes 2 into the fog grid).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { planDebris } from './units/debris-flight';
import { MUNITIONS } from './munitions';
import { Sim, fx, type SimEvent, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import type { DebrisPool } from './units/debris-pool';
import { hexToLinear } from './terrain/shared';
import { paletteHex } from './palette-hex';
import buildingHitDust from '../../../../data/vfx/building_hit_dust.json';
import missileImpact from '../../../../data/vfx/missile_impact.json';
import mbtLaviJson from '../../../../data/units/kdf/mbt_lavi.json';
import type { EmitterSpec } from '../vfx/emitters';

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
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree', haze: '#E0B87A',
};

type Room = Pick<RendererOptions, 'viewerSide' | 'versus'>;

function makeOpts(room: Room = {}): RendererOptions {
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
    ...room,
  };
}

function shooter(id: string, weapon: Record<string, unknown>): UnitTypeJson {
  return {
    id,
    role: 'armor',
    hull: { hp: 3000, armor: { front: 700, side: 300, rear: 120 } },
    mobility: { speed_tiles_s: 0 },
    sensors: { optics: 1, sight_tiles: 20 },
    weapons: [{ range_tiles: 12, effective_range_tiles: 10, accuracy: 0.8, damage: 300, suppression: 50, rof_per_min: 6, can_target: ['ground', 'structure'], ...weapon } as never],
  };
}
/** An explosive direct-fire round the munitions table does not map (so direct_he at its reference S), and a rifle squad.
 *  GH-1930: this was `gun_120`, which now maps to its own `tank_gun` class (the block at the end of this file). */
const TANK = shooter('t_tank', { id: 't_warhead_round', type: 'autocannon', penetration: 120 });
/** GH-3088: `munitions.json`'s `structure_hits.weapons` puts every shipped weapon on a step, and a weapon the table does not know throws
 *  no burst, so the fixture's round is put on the `warhead` step for this file (the step the old "unmapped round" meant). */
beforeAll(() => {
  (MUNITIONS.structure_hits.weapons as Record<string, string>)['t_warhead_round'] = 'warhead';
});
afterAll(() => {
  delete (MUNITIONS.structure_hits.weapons as Record<string, string>)['t_warhead_round'];
});
/** `mbt_lavi`'s `gun_120`, mapped to `tank_gun` (GH-1930). */
const LAVI = shooter('t_lavi', { id: 'gun_120', type: 'apfsds', penetration: 700 });
const RIFLES = shooter('t_rifles', { id: 'rifles', type: 'small_arms', penetration: 8 });

const W = 32;

interface Priv {
  debris: DebrisPool | null;
  fog: Uint8Array;
  pendingStructShots: unknown[];
  spawnFlatFx(...args: unknown[]): void;
  spawnFacePuff(...args: unknown[]): void;
  flashLights: { spawn(...args: unknown[]): void };
  flipbook: { ready: boolean; spawnRecipe(...args: unknown[]): number };
  particleSystem: { spawn(...args: unknown[]): void } | null;
  explosionBursts: { ready: boolean; spawn(...args: unknown[]): void };
  holeRoot(s: number): unknown;
  surfaceAlong(...args: unknown[]): unknown;
  cutBuildingHole(...args: unknown[]): void;
  cutClassHole(...args: unknown[]): void;
  spawnCollapseDebris(structure: number, fly: boolean): number;
  missileFx: { missiles: unknown[] };
  spawnMissileImpactFx(l: Record<string, unknown>): void;
  spawnBuildingHitFx(...args: unknown[]): number;
  bolts: unknown[];
}

/** A 2x2 house at tiles (20..21, 20..21), colour limestone.3, and a side-1 shooter EAST of it at (27.5, 20.5). */
function world(type: UnitTypeJson, room: Room = {}): { sim: Sim; r: ThreeRenderer; p: Priv; shooter: number; house: number } {
  const sim = new Sim({ seed: 1, width: W, height: W, capacity: 8 });
  const t = sim.addUnitType(type);
  const shooterId = sim.spawn(t, 1, fx.from(27.5), fx.from(20.5));
  const hut = sim.addStructureType({ id: 'house', hp_per_tile: 400, height_px: 30, color: 'limestone.3' });
  const house = sim.addStructure(hut, [20 * W + 20, 20 * W + 21, 21 * W + 20, 21 * W + 21]);
  const r = new ThreeRenderer(sim, makeOpts(room));
  r.useEmitters([buildingHitDust as unknown as EmitterSpec], (key) => (key.startsWith('#') ? key : '#C8B494'));
  r.snapshot();
  r.snapshot();
  const p = r as unknown as Priv;
  if (room.versus) p.fog.fill(0);
  return { sim, r, p, shooter: shooterId, house };
}

function fireAt(shooterId: number, house: number, weaponId: string, tick = 5, willHit = true): SimEvent {
  return {
    kind: 'fire', tick, shooter: shooterId, target: -1, structure: house, weaponId, pHit: 0, roll: 0, willHit,
    breakdown: { accuracy: 0, rangeFalloff: 0, coverMod: 0, motionMod: 0, stanceMod: 0 },
  } as unknown as SimEvent;
}
/** The centroid puffs among a `spawnFlatFx` spy's calls: the house's centre is (21, 21). Muzzle fallbacks are not. */
function centroidPuffs(spy: { mock: { calls: unknown[][] } }): number {
  return spy.mock.calls.filter((c) => c[0] === 21 && c[1] === 21).length;
}

/** The `spawnFacePuff` calls at the east face (x = 22 plus the standoff) with the small-arms row (9 px, 30 frames). */
function faceDraws(spy: { mock: { calls: unknown[][] } }): unknown[][] {
  return spy.mock.calls.filter((c) => Math.abs((c[0] as number) - 22.05) < 1e-4 && (c[5] as { radius_px: number }).radius_px === 9 && (c[5] as { life_frames: number }).life_frames === 30);
}

function hit(shooterId: number, house: number, tick = 5): SimEvent {
  return { kind: 'structureHit', tick, structure: house, by: shooterId, damage: fx.from(100), hpLeft: fx.from(1000) } as SimEvent;
}


/** GH-1930: a direct round's breach (hole, dust, bricks) or ground blast waits for its bolt to land on the frame clock
 *  (the lead: "tie to arrival"), so a test steps frames until every bolt in flight has landed. */
function landBolts(r: ThreeRenderer): void {
  const bolts = (): unknown[] => (r as unknown as { bolts: unknown[] }).bolts;
  for (let i = 0; i < 400 && bolts().length > 0; i++) r.frame(1, 50);
  expect(bolts()).toHaveLength(0);
}

describe('an explosive direct-fire hit throws masonry from the hit face (GH-1197 P3)', () => {
  it("an unmapped direct round on the house's east face: direct_he's 12 + 8 pieces, no centroid puff", () => {
    const { r, p, shooter: s, house } = world(TANK);
    const puff = vi.spyOn(p, 'spawnFlatFx');
    r.onEvents([fireAt(s, house, 't_warhead_round'), hit(s, house)]);
    landBolts(r);
    expect(p.debris!.liveCount).toBe(20);
    expect(centroidPuffs(puff)).toBe(0);
    expect(p.pendingStructShots).toHaveLength(0);
    r.dispose();
  });

  it('throws them back toward the shooter: mean velocity . (shooter - centre) > 0, every piece from the east face', () => {
    const { r, p, shooter: s, house } = world(TANK);
    r.onEvents([fireAt(s, house, 't_warhead_round'), hit(s, house)]);
    landBolts(r);
    const toShooter = [27.5 - 21, 20.5 - 21];
    let dot = 0;
    let n = 0;
    for (let shape = 0; shape < 3; shape++) {
      for (let i = 0; i < 7; i++) {
        const slot = p.debris!.slot(shape, i);
        if (slot.t[3] === 0 && slot.p0[0] === 0) continue;
        if (n >= 20) break;
        // The face: x = 22 (maxX + 1) plus the standoff.
        expect(slot.p0[0]).toBeCloseTo(22.05, 4);
        dot += slot.v0[0] * toShooter[0] + slot.v0[2] * toShooter[1];
        // Inside the +-35 degree cone about +x.
        expect(Math.abs(Math.atan2(slot.v0[2], slot.v0[0]))).toBeLessThanOrEqual((38 * Math.PI) / 180 + 1e-6);
        n++;
      }
    }
    expect(n).toBe(20);
    expect(dot / n).toBeGreaterThan(0);
    r.dispose();
  });

  it("in the house's own ramp: limestone.3, .4, .5 and a quarter its next step, .6 (never the fixed cool grey)", () => {
    const { r, p, shooter: s, house } = world(TANK);
    r.onEvents([fireAt(s, house, 't_warhead_round'), hit(s, house)]);
    landBolts(r);
    const allowed = ['limestone.3', 'limestone.4', 'limestone.5', 'limestone.6'];
    const seen = new Set<string>();
    for (let shape = 0; shape < 3; shape++) {
      for (let i = 0; i < 6; i++) {
        const c = p.debris!.slot(shape, i).color;
        const key = allowed.find((k) => hexToLinear(paletteHex(k)).every((v, j) => Math.abs(v - [c.r, c.g, c.b][j]) < 1e-6));
        expect(key, `shape ${shape} slot ${i}`).toBeDefined();
        seen.add(key!);
      }
    }
    expect([...seen].sort()).toEqual(allowed.slice().sort());
    r.dispose();
  });

  it('throws its masonry dust at the face, not the centroid', () => {
    const { r, p, shooter: s, house } = world(TANK);
    const dust = vi.spyOn(p.particleSystem!, 'spawn');
    r.onEvents([fireAt(s, house, 't_warhead_round'), hit(s, house)]);
    landBolts(r);
    const atFace = dust.mock.calls.filter((c) => Math.abs((c[1] as number) - 22.05) < 1e-4);
    expect(atFace.length).toBeGreaterThan(0);
    expect(dust.mock.calls.some((c) => c[1] === 21 && c[2] === 21)).toBe(false);
    r.dispose();
  });

  it('a rifle hit puffs at the face it struck (GH-3088), throws nothing, and leaves no centroid puff', () => {
    const { r, p, shooter: s, house } = world(RIFLES);
    const puff = vi.spyOn(p, 'spawnFlatFx');
    const face = vi.spyOn(p, 'spawnFacePuff');
    r.onEvents([fireAt(s, house, 'rifles'), hit(s, house)]);
    landBolts(r);
    expect(centroidPuffs(puff)).toBe(0);
    // The east face is x = 22 plus the 0.05 standoff; the row is `structure_hits.steps.small_arms.puff` (9 px, 30 frames); lifted up the wall.
    const atFace = faceDraws(face);
    expect(atFace).toHaveLength(1);
    expect((atFace[0][1] as number) - (atFace[0][3] as number)).toBeGreaterThan(0);
    expect(p.debris!.liveCount).toBe(0);
    r.dispose();
  });

  it('a rifle hit with the flipbook ready is a soft smoke layer, not the flat disc; with it not ready, the flat sprite remains (GH-3088)', () => {
    for (const ready of [true, false]) {
      const { r, p, shooter: s, house } = world(RIFLES);
      vi.spyOn(p.flipbook, 'ready', 'get').mockReturnValue(ready);
      const recipe = vi.spyOn(p.flipbook, 'spawnRecipe');
      const flat = vi.spyOn(p, 'spawnFlatFx');
      r.onEvents([fireAt(s, house, 'rifles'), hit(s, house)]);
      landBolts(r);
      const dust = recipe.mock.calls.filter((c) => Math.abs((c[1] as number) - 22.05) < 1e-4 && (c[0] as { type: string }[])[0].type === 'smoke' && (c[0] as unknown[]).length === 1);
      const disc = flat.mock.calls.filter((c) => Math.abs((c[0] as number) - 22.05) < 1e-4 && c[3] === 9 && c[4] === 30);
      expect(dust).toHaveLength(ready ? 1 : 0);
      expect(disc).toHaveLength(ready ? 0 : 1);
      r.dispose();
    }
  });

  it('a hit with no round in flight (a stray splash) keeps the centroid puff', () => {
    const { r, p, shooter: s, house } = world(TANK);
    const puff = vi.spyOn(p, 'spawnFlatFx');
    r.onEvents([hit(s, house)]);
    expect(centroidPuffs(puff)).toBe(1);
    expect(p.debris!.liveCount).toBe(0);
    r.dispose();
  });

  it('two rounds on one tick throw one burst (at most one a building per 4 ticks)', () => {
    const { r, p, shooter: s, house } = world(TANK);
    r.onEvents([fireAt(s, house, 't_warhead_round'), fireAt(s, house, 't_warhead_round'), hit(s, house), hit(s, house)]);
    landBolts(r);
    expect(p.debris!.liveCount).toBe(20);
    r.dispose();
  });
});

describe('a hostile hit in versus fog draws nothing (versus-leaks style)', () => {
  function pieces(room: Room, reveal: boolean): number {
    const { r, p, shooter: s, house } = world(TANK, room);
    if (reveal) p.fog[20 * W + 21] = 2;
    const puff = vi.spyOn(p, 'spawnFlatFx');
    r.onEvents([fireAt(s, house, 't_warhead_round'), hit(s, house)]);
    landBolts(r);
    const n = p.debris!.liveCount + centroidPuffs(puff);
    r.dispose();
    return n;
  }
  it('single-player draws it, as ever', () => {
    expect(pieces({}, false)).toBe(20);
  });
  it('a versus seat draws nothing for a hostile hit on a building it cannot see', () => {
    expect(pieces({ versus: true, viewerSide: 0 }, false)).toBe(0);
  });
  it('a versus seat draws it when a tile of the building is in sight', () => {
    expect(pieces({ versus: true, viewerSide: 0 }, true)).toBe(20);
  });
});

describe('a missile fired at a building throws no ground debris on landing (its hit throws the masonry)', () => {
  type Landing = { x: number; y: number; headingTurns: number; power: number; scale: number; miss: boolean; munition?: unknown; atStructure?: boolean };
  function landed(l: Partial<Landing>): number {
    const { r, p } = world(TANK);
    (r as unknown as { spawnMissileImpactFx(l: Landing): void }).spawnMissileImpactFx({
      x: 21, y: 21, headingTurns: 0, power: 1, scale: 1, miss: false, munition: { cls: 'direct_he', splash: 0.9 }, ...l,
    });
    const n = p.debris!.liveCount;
    r.dispose();
    return n;
  }
  it('a hit on a building: no ground debris', () => {
    expect(landed({ atStructure: true })).toBe(0);
  });
  it('a miss still marks the ground, and a round at a unit throws as P2 did', () => {
    expect(landed({ atStructure: true, miss: true })).toBeGreaterThan(0);
    expect(landed({})).toBeGreaterThan(0);
  });
});

describe('a tank round on a building breaches it: all 22 pieces back off the hit face (GH-1930, GH-3088)', () => {
  /** Every live piece: its start x and its velocity . (shooter - centre). */
  function pieces(p: Priv): Array<{ x: number; towardShooter: number }> {
    const toShooter = [27.5 - 21, 20.5 - 21];
    const out: Array<{ x: number; towardShooter: number }> = [];
    for (let shape = 0; shape < 3; shape++) {
      for (let i = 0; i < 32; i++) {
        const slot = p.debris!.slot(shape, i);
        if (slot.t[3] === 0 && slot.p0[0] === 0) continue;
        out.push({ x: slot.p0[0], towardShooter: slot.v0[0] * toShooter[0] + slot.v0[2] * toShooter[1] });
      }
    }
    return out;
  }

  it('at 0.2 s the pieces are spread wider along the wall than they are tall: no stack (GH-3088, the Metal pictures)', () => {
    const { r, p, shooter: s, house } = world(LAVI);
    r.onEvents([fireAt(s, house, 'gun_120'), hit(s, house)]);
    landBolts(r);
    const at: number[][] = [];
    for (let shape = 0; shape < 3; shape++) {
      for (let i = 0; i < 32; i++) {
        const slot = p.debris!.slot(shape, i);
        if (slot.t[3] === 0 && slot.p0[0] === 0) continue;
        // The same drop for every piece, so it is left out: it cannot change a range.
        at.push([slot.p0[0] + slot.v0[0] * 0.2, slot.p0[1] + slot.v0[1] * 0.2, slot.p0[2] + slot.v0[2] * 0.2]);
      }
    }
    expect(at).toHaveLength(22);
    const range = (i: number): number => Math.max(...at.map((q) => q[i])) - Math.min(...at.map((q) => q[i]));
    expect(range(2)).toBeGreaterThan(range(1));
    r.dispose();
  });

  it('22 pieces, all from the east (hit) face thrown back toward the shooter, none from the far face', () => {
    const { r, p, shooter: s, house } = world(LAVI);
    r.onEvents([fireAt(s, house, 'gun_120'), hit(s, house)]);
    landBolts(r);
    const all = pieces(p);
    expect(all).toHaveLength(22);
    const back = all.filter((q) => q.towardShooter > 0);
    const away = all.filter((q) => q.towardShooter < 0);
    expect(back).toHaveLength(22);
    expect(away).toHaveLength(0);
    // The hit face is x = 22 + the 0.05 standoff; the far face its mirror through the centre x = 21: 19.95.
    for (const q of back) expect(q.x).toBeCloseTo(22.05, 4);
    r.dispose();
  });
});

describe('a tank round that lands on the ground makes its class blast and crater, and no ring (GH-1930)', () => {
  interface Ground {
    spawnClassBlast(...args: unknown[]): void;
    stampCrater(impact: { cls: string }): void;
    blastRings: { spawn(x: number, y: number, spec: unknown): void };
  }
  function nearMiss(shooterId: number, weaponId: string, x: number, y: number): SimEvent {
    return { kind: 'nearMiss', tick: 9, shooter: shooterId, weaponId, x: fx.from(x), y: fx.from(y) } as SimEvent;
  }

  it("gun_120's nearMiss: the tank_gun class blast and a tank_gun crater where the sim put it, no flat flash, no ring", () => {
    const { r, p, shooter: s } = world(LAVI);
    const g = p as unknown as Ground;
    const blast = vi.spyOn(g, 'spawnClassBlast');
    const crater = vi.spyOn(g, 'stampCrater');
    const ring = vi.spyOn(g.blastRings, 'spawn');
    const flat = vi.spyOn(p, 'spawnFlatFx');
    r.onEvents([nearMiss(s, 'gun_120', 12.5, 14.5)]);
    expect(blast).toHaveBeenCalledTimes(1);
    expect((blast.mock.calls[0]![0] as { cls: string }).cls).toBe('tank_gun');
    expect(blast.mock.calls[0]!.slice(2, 4)).toEqual([12.5, 14.5]);
    expect(crater.mock.calls.map((c) => c[0].cls)).toContain('tank_gun');
    // spawnReachFx may hand the pool a spec, but never a ring: the tank gun has none.
    for (const c of ring.mock.calls) expect(c[2]).toBeNull();
    expect(flat).not.toHaveBeenCalled();
    r.dispose();
  });

  it("a rifle's nearMiss keeps today's flat flash and throws no class blast", () => {
    const { r, p, shooter: s } = world(RIFLES);
    const blast = vi.spyOn(p as unknown as Ground, 'spawnClassBlast');
    const flat = vi.spyOn(p, 'spawnFlatFx');
    r.onEvents([nearMiss(s, 'rifles', 12.5, 14.5)]);
    expect(blast).not.toHaveBeenCalled();
    expect(flat).toHaveBeenCalledTimes(1);
    r.dispose();
  });

  it('an unmapped direct round (no nominal S) keeps the flat flash too: only a class sized by a nominal S blasts', () => {
    const { r, p, shooter: s } = world(TANK);
    const blast = vi.spyOn(p as unknown as Ground, 'spawnClassBlast');
    const flat = vi.spyOn(p, 'spawnFlatFx');
    r.onEvents([nearMiss(s, 't_warhead_round', 12.5, 14.5)]);
    expect(blast).not.toHaveBeenCalled();
    expect(flat).toHaveBeenCalledTimes(1);
    r.dispose();
  });
});

describe('the blast waits for the round: a tank hit lands with its bolt, on the frame clock (GH-1930, the lead: "tie to arrival")', () => {
  interface Late {
    bolts: Array<{ tx: number; ty: number; onLand?: () => void }>;
    spawnClassBlast(...args: unknown[]): void;
    spawnBuildingHitFx(...args: unknown[]): number;
  }

  it('a house hit: no bricks, dust or hole until the bolt reaches the wall; then all 22 pieces', () => {
    const { r, p, shooter: s, house } = world(LAVI);
    const late = p as unknown as Late;
    const burst = vi.spyOn(late, 'spawnBuildingHitFx');
    r.onEvents([fireAt(s, house, 'gun_120'), hit(s, house)]);
    // The round is in flight: one bolt, carrying the hit.
    expect(late.bolts).toHaveLength(1);
    expect(late.bolts[0]!.onLand).toBeTypeOf('function');
    expect(burst).not.toHaveBeenCalled();
    expect(p.debris!.liveCount).toBe(0);
    expect((p as unknown as { buildingHoles: Map<number, unknown> }).buildingHoles.has(house)).toBe(false);
    landBolts(r);
    expect(burst).toHaveBeenCalledTimes(1);
    expect(p.debris!.liveCount).toBe(22);
    r.dispose();
  });

  it('a ground miss: no blast until the bolt lands, and the bolt is turned to land where the sim says the round came down', () => {
    const { sim, r, p, shooter: s } = world(LAVI);
    const late = p as unknown as Late;
    // A target to miss: a unit 6 tiles west of the tank.
    const t = sim.addUnitType(RIFLES);
    const target = sim.spawn(t, 0, fx.from(21.5), fx.from(20.5));
    r.snapshot();
    r.snapshot();
    const blast = vi.spyOn(late, 'spawnClassBlast');
    const fire = {
      kind: 'fire', tick: 9, shooter: s, target, weaponId: 'gun_120', pHit: 0, roll: 0, willHit: false,
      breakdown: { accuracy: 0, rangeFalloff: 0, coverMod: 0, motionMod: 0, stanceMod: 0 },
    } as unknown as SimEvent;
    const miss = { kind: 'nearMiss', tick: 9, shooter: s, weaponId: 'gun_120', x: fx.from(20.25), y: fx.from(22.75) } as SimEvent;
    r.onEvents([fire, miss]);
    expect(late.bolts).toHaveLength(1);
    expect([late.bolts[0]!.tx, late.bolts[0]!.ty]).toEqual([20.25, 22.75]);
    expect(blast).not.toHaveBeenCalled();
    landBolts(r);
    expect(blast).toHaveBeenCalledTimes(1);
    expect(blast.mock.calls[0]!.slice(2, 4)).toEqual([20.25, 22.75]);
    r.dispose();
  });
});

describe("a hit is drawn at its weapon's step (GH-3088): the tank round throws the most, an autocannon round the least", () => {
  const AUTOCANNON = shooter('t_cannon', { id: 'cannon_30', type: 'autocannon', penetration: 120 });
  function burst(type: UnitTypeJson, weaponId: string): { pieces: number; dustScale: number[]; dustCount: number } {
    const { r, p, shooter: s, house } = world(type);
    const fb = vi.spyOn(p.particleSystem!, 'spawn');
    r.onEvents([fireAt(s, house, weaponId), hit(s, house)]);
    landBolts(r);
    const out = {
      pieces: p.debris!.liveCount,
      dustScale: fb.mock.calls.filter((c) => Math.abs((c[1] as number) - 22.05) < 1e-4).map((c) => c[4] as number),
      dustCount: fb.mock.calls.length,
    };
    r.dispose();
    return out;
  }
  it('a 30 mm round throws 1 clod and 1 chunk (cube root of 0.03 kg against 1.3 kg: 0.28 across, 0.08 of the pieces), a warhead 20, a 120 mm round 22', () => {
    expect(burst(AUTOCANNON, 'cannon_30').pieces).toBe(2);
    expect(burst(TANK, 't_warhead_round').pieces).toBe(20);
    expect(burst(LAVI, 'gun_120').pieces).toBe(22);
  });
  it('a 40 mm grenade, which the class table maps, is on the light step too: it draws 2 pieces and small dust, not its class row\'s 16', () => {
    const GL = shooter('t_gl', { id: 'gl_40', type: 'he', penetration: 20 });
    const g = burst(GL, 'gl_40');
    expect(g.dustScale.length).toBeGreaterThan(0);
    expect(Math.max(...g.dustScale)).toBeLessThan(0.5);
    expect(g.pieces).toBe(2);
  });
  it("its face dust is that much smaller: the warhead's at full magnitude, the 30 mm round's at 0.28", () => {
    const small = burst(AUTOCANNON, 'cannon_30').dustScale;
    const big = burst(TANK, 't_warhead_round').dustScale;
    expect(small.length).toBeGreaterThan(0);
    expect(small[0]).toBeCloseTo(0.2847, 3); // literal: cbrt(0.03 / 1.3)
    expect(big[0]).toBe(1);
  });
  it("a 30 mm gun's bursts are at least 10 ticks apart at one building (a piece lies 90 s and the pool holds 1,024); a warhead's 4", () => {
    const pieces = (type: UnitTypeJson, id: string, gap: number): number => {
      const { r, p, shooter: s, house } = world(type);
      r.onEvents([fireAt(s, house, id, 5), hit(s, house, 5)]);
      landBolts(r);
      r.onEvents([fireAt(s, house, id, 5 + gap), hit(s, house, 5 + gap)]);
      landBolts(r);
      const n = p.debris!.liveCount;
      r.dispose();
      return n;
    };
    expect(pieces(AUTOCANNON, 'cannon_30', 9)).toBe(2); // the second is held back
    expect(pieces(AUTOCANNON, 'cannon_30', 10)).toBe(4);
    expect(pieces(TANK, 't_warhead_round', 3)).toBe(20);
    expect(pieces(TANK, 't_warhead_round', 4)).toBe(40);
  });

  it('a 30 mm hit the burst clock holds back still puffs at the face, and never holds back a warhead (one clock a step)', () => {
    // One hull with both weapons, so the two rounds share a shooter and a house.
    const both: UnitTypeJson = { ...AUTOCANNON, id: 't_both', weapons: [...AUTOCANNON.weapons!, ...TANK.weapons!] };
    const { r, p, shooter: s, house } = world(both);
    const face = vi.spyOn(p, 'spawnFacePuff');
    r.onEvents([fireAt(s, house, 'cannon_30', 5), hit(s, house, 5)]);
    landBolts(r);
    expect(face.mock.calls).toHaveLength(0);
    r.onEvents([fireAt(s, house, 'cannon_30', 7), hit(s, house, 7)]);
    landBolts(r);
    expect(faceDraws(face)).toHaveLength(1);
    expect(p.debris!.liveCount).toBe(2);
    // The warhead step's own clock: a round one tick after the autocannon's burst, on the SAME house, still throws its 20.
    const before = p.debris!.liveCount;
    r.onEvents([fireAt(s, house, 't_warhead_round', 8), hit(s, house, 8)]);
    landBolts(r);
    expect(p.debris!.liveCount - before).toBe(20);
    r.dispose();
  });

  it("a rifle hit's face puff is behind the fog gate, and only a shooter that fired at the building gets one", () => {
    const hidden = world(RIFLES, { versus: true, viewerSide: 0 });
    const puffH = vi.spyOn(hidden.p, 'spawnFacePuff');
    hidden.r.onEvents([fireAt(hidden.shooter, hidden.house, 'rifles'), hit(hidden.shooter, hidden.house)]);
    expect(faceDraws(puffH)).toHaveLength(0);
    hidden.r.dispose();
    // Another shooter that never fired at the building: its hit keeps the centre puff, however recently a rifle fired.
    const stray = world(RIFLES);
    const other = stray.sim.spawn(0, 1, fx.from(27.5), fx.from(22.5));
    const puffS = vi.spyOn(stray.p, 'spawnFlatFx');
    const faceS = vi.spyOn(stray.p, 'spawnFacePuff');
    stray.r.onEvents([fireAt(stray.shooter, stray.house, 'rifles', 5), hit(other, stray.house, 6)]);
    expect(centroidPuffs(puffS)).toBe(1);
    expect(faceS.mock.calls).toHaveLength(0);
    stray.r.dispose();
  });

  it('a 30 mm chip also flies lower than a warhead\'s (the apex scales with the step, not only the count)', () => {
    const rise = (type: UnitTypeJson, weaponId: string): number => {
      const { r, p, shooter: s, house } = world(type);
      const spawn = vi.spyOn(p.debris!, 'spawn');
      r.onEvents([fireAt(s, house, weaponId), hit(s, house)]);
      landBolts(r);
      const plans = spawn.mock.calls.flatMap((c) => c[0] as unknown as { v0: number[] }[]);
      r.dispose();
      return Math.max(...plans.map((q) => q.v0[1]));
    };
    const warhead = rise(TANK, 't_warhead_round');
    const cannon = rise(AUTOCANNON, 'cannon_30');
    expect(warhead).toBeGreaterThan(0);
    // Launch speed follows the apex, which the step scales by 0.2847; measured 0.339 with it, 0.635 without (the hashed
    // spread differs between 2 pieces and 20, so the bound is loose on purpose).
    expect(cannon / warhead).toBeLessThan(0.5);
  });
});

describe('a falling house always gets its pieces, however full the pool is (GH-3088)', () => {
  it('with every slot live, the collapse places all of its chunks over the oldest pieces; a hit still places none', () => {
    const { r, p, house } = world(RIFLES);
    const pool = p.debris!;
    const cap = pool.quality.pool;
    const plans = (n: number) =>
      Array.from({ length: n }, (_, k) => planDebris(20, 1, 20, k, false, { clods: 0, chunks: 1, throwTiles: 1, apexTiles: 0.5 }, () => 0, { dirRad: 0, spreadRad: 0 }));
    const colors = (n: number) => Array.from({ length: n }, () => new THREE.Color(0.5, 0.5, 0.5));
    // Every slot live, dated sim 0 (a piece lies 90 s); the collapse is at sim 10 s.
    pool.step(16, 0);
    while (pool.spawn(plans(1), colors(1), 0) === 1);
    expect(pool.liveCount).toBeGreaterThanOrEqual(cap);
    pool.step(16, 10_000);
    expect(pool.spawn(plans(5), colors(5), 10_000)).toBe(0);
    const placed = p.spawnCollapseDebris(house, true);
    expect(placed).toBeGreaterThanOrEqual(10);
    expect(pool.liveCount).toBeGreaterThanOrEqual(cap);
    r.dispose();
  });
});

describe('a shell bursting on a wall is a flash and a ball outside it, a pulse of light and a wider dust (GH-3088)', () => {
  /** The fire layers a world's flipbook was asked for, and the dust recipe's size multiplier, over one hit landed. */
  function landed(type: UnitTypeJson, weapon: string): { fire: number; core: number; atX: number[]; light: number; dustMul: number; lives: number[]; r: ThreeRenderer } {
    const { r, p, shooter: s, house } = world(type);
    vi.spyOn(p.flipbook, 'ready', 'get').mockReturnValue(true);
    const recipe = vi.spyOn(p.flipbook, 'spawnRecipe');
    const light = vi.spyOn(p.flashLights, 'spawn');
    const lives: number[] = [];
    r.onEvents([fireAt(s, house, weapon), hit(s, house)]);
    landBolts(r);
    const layers = recipe.mock.calls.flatMap((c) => (c[0] as { type: string; duration_ms: number[] }[]).map((l) => ({ l, x: c[1] as number })));
    const fire = layers.filter((q) => q.l.type === 'fire');
    lives.push(...fire.map((q) => q.l.duration_ms[1]));
    const dust = recipe.mock.calls.find((c) => (c[0] as { type: string }[])[0].type === 'smoke');
    return {
      fire: fire.length, core: fire.filter((q) => q.l.duration_ms[1] <= 60).length, atX: fire.map((q) => q.x), light: light.mock.calls.length,
      dustMul: dust === undefined ? 0 : (dust[7] as number), lives, r,
    };
  }

  it('the 120 mm: a 300 ms fireball and a 50 ms core at the face (x = 22 plus the standoff), one light, dust 1.5 x a plain hit', () => {
    const q = landed(LAVI, 'gun_120');
    expect(q.fire).toBe(2);
    expect(q.core).toBe(1);
    expect(q.lives.slice().sort((a, b) => a - b)).toEqual([50, 300]);
    for (const x of q.atX) expect(x).toBeCloseTo(22.05, 4);
    expect(q.light).toBe(1);
    expect(q.dustMul).toBe(1.5);
    q.r.dispose();
  });

  it('nothing before the shell lands, and no fireball, light or wider dust for a 30 mm or a rifle', () => {
    const early = world(LAVI);
    vi.spyOn(early.p.flipbook, 'ready', 'get').mockReturnValue(true);
    const fire = vi.spyOn(early.p.flipbook, 'spawnRecipe');
    early.r.onEvents([fireAt(early.shooter, early.house, 'gun_120'), hit(early.shooter, early.house)]);
    expect(fire).not.toHaveBeenCalled();
    early.r.dispose();
    for (const [type, weapon] of [[shooter('t_cannon', { id: 'cannon_30', type: 'autocannon', penetration: 120 }), 'cannon_30'], [RIFLES, 'rifles']] as const) {
      const q = landed(type, weapon);
      expect(q.fire).toBe(0);
      expect(q.light).toBe(0);
      expect(q.dustMul).not.toBe(1.5);
      q.r.dispose();
    }
  });
});

describe('a 30 mm hit throws its chips when the round arrives, not with the shot (GH-3088)', () => {
  it('no pieces while the burst is in flight; its 2 chips when it lands', () => {
    const { r, p, shooter: s, house } = world(shooter('t_cannon', { id: 'cannon_30', type: 'autocannon', penetration: 120 }));
    r.onEvents([fireAt(s, house, 'cannon_30'), hit(s, house)]);
    expect(p.debris!.liveCount).toBe(0);
    landBolts(r);
    expect(p.debris!.liveCount).toBe(2);
    r.dispose();
  });
});

describe('a rifle hit puffs when its round arrives, on the frame clock, not with the shot (GH-3088)', () => {
  it('no puff while the streak is in flight; one at the face when it lands; at once with no streak drawn', () => {
    const { r, p, shooter: s, house } = world(RIFLES);
    const face = vi.spyOn(p, 'spawnFacePuff');
    r.onEvents([fireAt(s, house, 'rifles'), hit(s, house)]);
    expect(face.mock.calls).toHaveLength(0);
    landBolts(r);
    expect(faceDraws(face)).toHaveLength(1);
    r.dispose();
    // A catch-up has no streak to wait for: the hit still draws at once.
    const quiet = world(RIFLES);
    const faceQ = vi.spyOn(quiet.p, 'spawnFacePuff');
    quiet.r.onEvents([fireAt(quiet.shooter, quiet.house, 'rifles'), hit(quiet.shooter, quiet.house)]);
    quiet.p.bolts.length = 0;
    quiet.r.onEvents([hit(quiet.shooter, quiet.house, 6)]);
    expect(faceDraws(faceQ).length).toBeGreaterThanOrEqual(1);
    quiet.r.dispose();
  });
});

describe('a missile that hits a building bursts at the hit point on the wall, 300 ms, the tank round the same size or more (GH-3088, the Metal pictures)', () => {
  const KORNET = shooter('t_atgm', { id: 'hellfire', type: 'atgm', splash_tiles: 1.3, penetration: 900 });
  type Layer = { type: string; duration_ms: number[]; offset?: { along_bore?: number } };
  /** The flipbook recipes drawn by one landing, with where they were put. */
  function burst(land: (house: number, s: number) => Record<string, unknown>): { calls: { layers: Layer[]; x: number; y: number; z: number; heading: number }[]; light: unknown[][] } {
    const { r, p, shooter: s, house } = world(KORNET);
    r.useEmitters([buildingHitDust, missileImpact] as unknown as EmitterSpec[], (key) => (key.startsWith('#') ? key : '#C8B494'));
    vi.spyOn(p.flipbook, 'ready', 'get').mockReturnValue(true);
    const recipe = vi.spyOn(p.flipbook, 'spawnRecipe');
    const light = vi.spyOn(p.flashLights, 'spawn');
    p.spawnMissileImpactFx({ x: 21, y: 21, headingTurns: 0.31, power: 1, scale: 1, miss: false, munition: { cls: 'missile_he', splash: 1.3 }, ...land(house, s) });
    const calls = recipe.mock.calls.map((c) => ({ layers: c[0] as Layer[], x: c[1] as number, y: c[2] as number, z: c[3] as number, heading: c[5] as number }));
    r.dispose();
    return { calls, light: light.mock.calls };
  }
  const hitAt = (house: number, s: number): Record<string, unknown> => ({ atStructure: true, structure: house, shooter: s, hitTick: 5, wallBurst: { cls: 'missile_he', splash: 1.3 } });

  it('its fireball is the wall burst at the face (x = 22.05, up the wall, outward), not at the centroid over the roof', () => {
    const q = burst(hitAt);
    expect(q.calls.length).toBeGreaterThan(0);
    for (const c of q.calls) {
      expect(c.x).toBeCloseTo(22.05, 4);
      expect(c.z).toBeCloseTo(20.5, 4);
      expect(c.y).toBeGreaterThan(0.3);
      expect(c.heading).toBeCloseTo(0, 9);
    }
    expect(q.light.length).toBeGreaterThan(0);
    for (const l of q.light) {
      expect(l[0]).toBeCloseTo(22.05, 4);
      expect(l[2]).toBeGreaterThan(0.3);
    }
  });

  it('two fire layers and nothing else: the 300 ms ball and the 50 ms core, 0.08 tile out from the face; no 700 ms ground fireball, no dirt thrown up, no multi-second smoke cloud (the face dust is the hit\'s)', () => {
    const layers = burst(hitAt).calls.flatMap((c) => c.layers);
    expect(layers.map((l) => l.type)).toEqual(['fire', 'fire']);
    expect(layers.map((l) => l.duration_ms[1]).sort((a, b) => a - b)).toEqual([50, 300]);
    for (const l of layers) expect(l.offset?.along_bore).toBe(0.08);
  });

  it('no particle sprite and no mesh burst for a wall hit (they are drawn on the GROUND at the hit: a white ball below the hole, orange spall on the ground); a miss still throws them', () => {
    const count = (land: (h: number, s: number) => Record<string, unknown>, ready: boolean): number => {
      const { r, p, shooter: s, house } = world(KORNET);
      r.useEmitters([buildingHitDust, missileImpact] as unknown as EmitterSpec[], (key) => (key.startsWith('#') ? key : '#C8B494'));
      vi.spyOn(p.flipbook, 'ready', 'get').mockReturnValue(true);
      vi.spyOn(p.explosionBursts, 'ready', 'get').mockReturnValue(ready);
      const sprites = vi.spyOn(p.particleSystem!, 'spawn').mockImplementation(() => {});
      const mesh = vi.spyOn(p.explosionBursts, 'spawn').mockImplementation(() => {});
      p.spawnMissileImpactFx({ x: 21, y: 21, headingTurns: 0.31, power: 1, scale: 1, miss: false, munition: { cls: 'missile_he', splash: 1.3 }, ...land(house, s) });
      r.dispose();
      return sprites.mock.calls.length + mesh.mock.calls.length;
    };
    for (const meshReady of [false, true]) {
      expect(count(hitAt, meshReady)).toBe(0);
      expect(count((h, s) => ({ ...hitAt(h, s), miss: true }), meshReady)).toBeGreaterThan(0);
    }
  });

  /** Every smoke instance one hit draws, over a whole round (fire event, hit, flight): what the face dust and anything else spawned. */
  function smokeOf(type: UnitTypeJson, weapon: string): { count: number; maxScale: number; maxDurationMs: number; areaMs: number; maxDrift: number; maxUp: number } {
    const { sim, r, p, shooter: s, house } = world(type);
    r.useEmitters([buildingHitDust, missileImpact] as unknown as EmitterSpec[], (key) => (key.startsWith('#') ? key : '#C8B494'));
    vi.spyOn(p.flipbook, 'ready', 'get').mockReturnValue(true);
    const recipe = vi.spyOn(p.flipbook, 'spawnRecipe');
    r.onEvents([fireAt(s, house, weapon), hit(s, house)]);
    sim.tickCount = 1000;
    for (let i = 0; i < 600 && (p.missileFx.missiles.length > 0 || p.bolts.length > 0); i++) r.frame(1, 50);
    const out = { count: 0, maxScale: 0, maxDurationMs: 0, areaMs: 0, maxDrift: 0, maxUp: 0 };
    for (const c of recipe.mock.calls) {
      const sizeMul = (c[7] as number | undefined) ?? 1;
      for (const L of c[0] as { type: string; count: number; duration_ms: number[]; scale: { base: number }; velocity: { along_bore?: number[]; up: number[] } }[]) {
        if (L.type !== 'smoke') continue;
        const n = sizeMul === 1 ? L.count : Math.max(1, Math.round(L.count * sizeMul * sizeMul));
        const scale = L.scale.base * sizeMul;
        out.count += n;
        out.maxScale = Math.max(out.maxScale, scale);
        out.maxDurationMs = Math.max(out.maxDurationMs, L.duration_ms[1]);
        out.areaMs += n * scale * scale * L.duration_ms[1];
        out.maxDrift = Math.max(out.maxDrift, L.velocity.along_bore?.[1] ?? 0);
        out.maxUp = Math.max(out.maxUp, L.velocity.up[1]);
      }
    }
    r.dispose();
    return out;
  }

  it('the 120 mm round throws at least as much dust as the Kornet in every measure (count, puff size, life, area x time), and both stay at the wall', () => {
    const tank = smokeOf(LAVI, 'gun_120');
    const kornet = smokeOf(KORNET, 'hellfire');
    expect(kornet.count).toBeGreaterThan(0);
    expect(tank.count).toBeGreaterThanOrEqual(kornet.count);
    expect(tank.maxScale).toBeGreaterThanOrEqual(kornet.maxScale);
    expect(tank.maxDurationMs).toBeGreaterThanOrEqual(kornet.maxDurationMs);
    expect(tank.areaMs).toBeGreaterThanOrEqual(kornet.areaMs);
    // The Kornet had the emitter's own two 3.5 to 5 s clouds, 6 puffs each, on top of the face dust (Metal r4: at 1 s it covered its hole
    // and reached the ground): its dust is the face dust and nothing longer.
    expect(kornet.maxDurationMs).toBeLessThanOrEqual(3200);
    expect(kornet.count).toBeLessThanOrEqual(6);
    // The face dust drifts out and rises half as far as a plain hit's (1.0 and 0.6 tile/s): the burst comes from the hole.
    for (const d of [tank, kornet]) {
      expect(d.maxDrift).toBeCloseTo(0.5, 9);
      expect(d.maxUp).toBeCloseTo(0.3, 9);
    }
  });

  it('the ball, the dust and the pieces start at the wall the mesh DRAWS (where the hole is cut), not on the footprint edge half a tile out: the tank round and the Kornet', () => {
    for (const [type, weapon] of [[LAVI, 'gun_120'], [KORNET, 'hellfire']] as const) {
      const { sim, r, p, shooter: s, house } = world(type);
      r.useEmitters([buildingHitDust, missileImpact] as unknown as EmitterSpec[], (key) => (key.startsWith('#') ? key : '#C8B494'));
      vi.spyOn(p.flipbook, 'ready', 'get').mockReturnValue(true);
      // A wall set back 0.6 tile from the footprint's east edge (x = 22), found by the same ray the hole uses.
      vi.spyOn(p, 'holeRoot').mockReturnValue(new THREE.Object3D());
      vi.spyOn(p, 'surfaceAlong').mockImplementation((...a: unknown[]) => new THREE.Vector3(21.4, (a[1] as THREE.Vector3).y, (a[1] as THREE.Vector3).z));
      vi.spyOn(p, 'cutBuildingHole').mockImplementation(() => {});
      const recipe = vi.spyOn(p.flipbook, 'spawnRecipe');
      r.onEvents([fireAt(s, house, weapon), hit(s, house)]);
      sim.tickCount = 1000;
      for (let i = 0; i < 600 && (p.missileFx.missiles.length > 0 || p.bolts.length > 0); i++) r.frame(1, 50);
      const xs = recipe.mock.calls.map((c) => c[1] as number);
      expect(xs.length).toBeGreaterThanOrEqual(2); // the ball and the dust
      for (const x of xs) expect(x).toBeCloseTo(21.45, 4);
      const slot = p.debris!.slot(0, 0);
      expect(slot.p0[0]).toBeCloseTo(21.45, 3);
      r.dispose();
    }
  });

  it('a miss, or a landing with no resolved hit, is as before: the centroid, the 700 ms fireball', () => {
    for (const land of [(h: number, s: number) => ({ ...hitAt(h, s), miss: true }), () => ({ atStructure: true })]) {
      const q = burst(land);
      for (const c of q.calls) {
        expect(c.x).toBe(21);
        expect(c.z).toBe(21);
      }
      expect(q.calls.flatMap((c) => c.layers).some((l) => l.type === 'fire' && l.duration_ms[1] === 700)).toBe(true);
    }
  });

  it('the tank round is the same ball for as long, and not smaller: its row is at least the missile row', () => {
    const tank = MUNITIONS.classes.tank_gun!;
    const missile = MUNITIONS.classes.missile_he!;
    expect(tank.wall_burst!.life_ms).toBe(300);
    expect(missile.wall_burst!.life_ms).toBe(300);
    expect(tank.nominal_fireball_tiles!).toBeGreaterThanOrEqual(missile.nominal_fireball_tiles!);
    expect(tank.wall_burst!.offset_tiles).toBe(missile.wall_burst!.offset_tiles);
    expect(tank.wall_burst!.dust_mul).toBeGreaterThanOrEqual(missile.wall_burst!.dust_mul);
  });

  for (const weapon of ['hellfire', 'kornet']) {
    it(`end to end (${weapon}${weapon === 'kornet' ? ', not in the class table' : ''}): the hit rides its missile, which bursts once at the face; the hit adds the dust and the pieces, not a second ball`, () => {
      const type = shooter('t_atgm_' + weapon, { id: weapon, type: 'atgm', splash_tiles: 1.3, penetration: 900 });
      const { sim, r, p, shooter: s, house } = world(type);
      r.useEmitters([buildingHitDust, missileImpact] as unknown as EmitterSpec[], (key) => (key.startsWith('#') ? key : '#C8B494'));
      vi.spyOn(p.flipbook, 'ready', 'get').mockReturnValue(true);
      const recipe = vi.spyOn(p.flipbook, 'spawnRecipe');
      r.onEvents([fireAt(s, house, weapon), hit(s, house)]);
      sim.tickCount = 1000; // the sim has finished the tick that resolves the round: the missile may land
      for (let i = 0; i < 600 && p.missileFx.missiles.length > 0; i++) r.frame(1, 50);
      expect(p.missileFx.missiles).toHaveLength(0);
      const calls = recipe.mock.calls.filter((c) => (c[0] as Layer[]).some((l) => l.type === 'fire' && l.duration_ms[1] === 300));
      expect(calls).toHaveLength(1);
      expect(calls[0][1] as number).toBeCloseTo(22.05, 4);
      // None of the ground blast's 600 to 800 ms lobes or 700 ms ball.
      expect(recipe.mock.calls.flatMap((c) => c[0] as Layer[]).some((l) => l.type === 'fire' && l.duration_ms[1] >= 600)).toBe(false);
      expect(p.debris!.liveCount).toBeGreaterThan(0);
      r.dispose();
    });
  }
});

/** Two weapons behind one shooter id, which is all a `structureHit` names. */
const squadOf = (id: string, ...guns: Record<string, unknown>[]): UnitTypeJson => ({
  ...shooter(id, guns[0] ?? RIFLE_GUN),
  weapons: guns.flatMap((g) => shooter(id, g).weapons ?? []),
});
const RIFLE_GUN = { id: 'rifles', type: 'small_arms', penetration: 8 };
/** An RPG and rifles in one squad. */
const MIXED = squadOf('t_mixed', { id: 'rpg7', type: 'rpg', penetration: 300 }, RIFLE_GUN);

// GH-3297: the sim's `fire` says whether the round will hit (`willHit`), and a round that misses a building damages nothing
// (splash reaches units only), so no `structureHit` is ever its own. Recorded, it was claimed by the same shooter's next one.
describe('a round that misses a building is not claimed by the next hit on it (GH-3297)', () => {
  interface Seen { cuts: number; bursts: number; pieces: number; puffs: number; owed: number }
  /** `events`, one `onEvents` a list, every bolt and missile flown out, and what the building got. */
  function seen(type: UnitTypeJson, events: (s: number, house: number) => SimEvent[][]): Seen {
    const { sim, r, p, shooter: s, house } = world(type);
    // Where every hit's hole goes through (this fixture draws no building mesh to cut).
    const cut = vi.spyOn(p, 'cutClassHole');
    const burst = vi.spyOn(p, 'spawnBuildingHitFx');
    const puff = vi.spyOn(p, 'spawnFacePuff');
    for (const list of events(s, house)) r.onEvents(list);
    sim.tickCount = 1000; // the sim has finished every tick that resolves a round: a missile may land
    landBolts(r);
    for (let i = 0; i < 400 && p.missileFx.missiles.length > 0; i++) r.frame(1, 50);
    expect(p.missileFx.missiles).toHaveLength(0);
    const out = { cuts: cut.mock.calls.length, bursts: burst.mock.calls.length, pieces: p.debris!.liveCount, puffs: faceDraws(puff).length, owed: p.pendingStructShots.length };
    r.dispose();
    return out;
  }
  const PUFF_ONLY: Seen = { cuts: 0, bursts: 0, pieces: 0, puffs: 1, owed: 0 };

  // The shipped Lavi: its `gun_120` misses, its `coax_mg` hits eight ticks later.
  it("the Lavi's missed gun_120, then its coax_mg hits: the machine gun's puff, no burst and no hole", () => {
    expect(
      seen(mbtLaviJson as unknown as UnitTypeJson, (s, h) => [
        [fireAt(s, h, 'gun_120', 5, false)],
        [fireAt(s, h, 'coax_mg', 12), hit(s, h, 13)],
      ]),
    ).toEqual(PUFF_ONLY);
  });

  it("a squad's RPG misses, then its rifles hit: the rifles' puff, no burst and no hole", () => {
    expect(
      seen(MIXED, (s, h) => [
        [fireAt(s, h, 'rpg7', 5, false)],
        [fireAt(s, h, 'rifles', 12), hit(s, h, 13)],
      ]),
    ).toEqual(PUFF_ONLY);
  });

  it('a tank round that hits after one that missed is still its own: one burst, one hole', () => {
    const got = seen(mbtLaviJson as unknown as UnitTypeJson, (s, h) => [
      [fireAt(s, h, 'gun_120', 5, false)],
      [fireAt(s, h, 'gun_120', 25), hit(s, h, 26)],
    ]);
    expect([got.cuts, got.bursts, got.owed]).toEqual([1, 1, 0]);
    expect(got.pieces).toBeGreaterThan(0);
  });

  // An indirect round is matched too (it holes the roof), about 33 ticks after its fire at this range.
  it('a mortar bomb that misses cuts no roof when the same squad hits the building with its rifles', () => {
    const squad = squadOf('t_mortar', { id: 'mortar_60', type: 'mortar', penetration: 30 }, RIFLE_GUN);
    const events = (landed: boolean) => (s: number, h: number): SimEvent[][] => [
      [fireAt(s, h, 'mortar_60', 5, landed)],
      [fireAt(s, h, 'rifles', 37), hit(s, h, 38)],
    ];
    // The premise, so the ticks cannot drift into an empty test: a bomb that lands is matched to a hit on tick 38.
    expect(seen(squad, events(true))).toMatchObject({ cuts: 1, owed: 0 });
    expect(seen(squad, events(false))).toEqual(PUFF_ONLY);
  });

  it('a missile that hits late, after one that missed, is still matched (GH-1957)', () => {
    const got = seen(MIXED, (s, h) => [
      [fireAt(s, h, 'rpg7', 38, false)],
      [fireAt(s, h, 'rpg7', 40)],
      [hit(s, h, 75)],
    ]);
    expect([got.cuts, got.owed]).toEqual([1, 0]);
  });
});

// GH-3298: a wall's pieces are sized by the weapon's STEP, not by the splash it has in the game. Before, a Hellfire knocked 8
// pieces off a building and the motorcycle's RPG 10, against the 20 of every other warhead: the two with a game splash value
// were shrunk by it. Every shipped weapon on the warhead step is read off the unit JSON, so a new one cannot slip past.
describe('weapons on the warhead step throw the same masonry off a wall (GH-3298)', () => {
  interface Weapon { id: string; type: string; splash_tiles?: number }
  const UNITS = new URL('../../../../data/units/', import.meta.url);
  /** One entry for each weapon and splash: an id two units share with different reaches (the drones' `warhead`) is two. */
  const roster = new Map<string, Weapon>();
  const key = (w: Weapon): string => (w.splash_tiles === undefined ? w.id : `${w.id} ${w.splash_tiles}`);
  const read = (dir: URL): void => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (ent.isDirectory()) read(new URL(`${ent.name}/`, dir));
      else if (ent.name.endsWith('.json')) for (const w of (JSON.parse(readFileSync(new URL(ent.name, dir), 'utf8')) as { weapons?: Weapon[] }).weapons ?? []) roster.set(key(w), w);
    }
  };
  read(UNITS);
  const warheads = [...roster.values()].filter((w) => (MUNITIONS.structure_hits.weapons as Record<string, string>)[w.id] === 'warhead');
  /** The classes whose direct round throws masonry from the hit face, as authored `type`s (`HIT_FACE_CLASSES`). */
  const atTheFace = warheads.filter((w) => ['apfsds', 'autocannon', 'atgm', 'rpg', 'heat', 'he'].includes(w.type));

  /** The velocity of every piece a hit by `w` throws: how many, how far and which way. */
  function thrown(w: Weapon): string[] {
    const { sim, r, p, shooter: s, house } = world(shooter('t_roster', { id: w.id, type: w.type, penetration: 120, ...(w.splash_tiles !== undefined ? { splash_tiles: w.splash_tiles } : {}) }));
    r.onEvents([fireAt(s, house, w.id), hit(s, house)]);
    sim.tickCount = 1000; // the sim has finished the tick that resolves the round: a missile may land
    landBolts(r);
    for (let i = 0; i < 600 && p.missileFx.missiles.length > 0; i++) r.frame(1, 50);
    expect(p.missileFx.missiles).toHaveLength(0);
    const out: string[] = [];
    for (let shape = 0; shape < 3; shape++) {
      for (let i = 0; i < 32; i++) {
        const slot = p.debris!.slot(shape, i);
        if (slot.t[3] === 0 && slot.p0[0] === 0) continue;
        out.push([slot.v0[0], slot.v0[1], slot.v0[2]].map((v) => v.toFixed(4)).join(' '));
      }
    }
    r.dispose();
    return out.sort();
  }

  it('the rest of the step throws nothing at the face: the indirect rounds (their landing draws its own) and the charges', () => {
    expect([...new Set(warheads.filter((w) => !atTheFace.includes(w)).map((w) => w.id))].sort()).toEqual(['charges', 'dpicm_155', 'grad_122', 'howitzer_155', 'mortar_60', 'mortar_82', 'vest']);
  });

  it('every missile and RPG throws 20; the tank round keeps its own 22-piece breach', () => {
    expect(Object.fromEntries(atTheFace.map((w) => [key(w), thrown(w).length]))).toEqual({
      gun_120: 22, // its class's `breach` row (GH-3088)
      'hellfire 0.8': 20, kornet: 20, manpad: 20, 'rpg 0.9': 20, rpg7: 20, spg9: 20, spike_atgm: 20,
      'warhead 1.2': 20, 'warhead 1.3': 20, zaron_missile: 20,
    });
  });

  it('and as far: the same hit throws the same pieces the same way, whichever of them fired', () => {
    const reference = thrown(roster.get('kornet')!);
    expect(reference).toHaveLength(20);
    for (const w of atTheFace) if (w.id !== 'gun_120' && w.id !== 'bomblet_dive') expect(thrown(w), w.id).toEqual(reference);
  });

  it('a ground burst is still sized by the splash: the motorcycle RPG lands 10 pieces', () => {
    const { r, p } = world(LAVI);
    (p as unknown as { spawnDebris(m: unknown, x: number, y: number): number }).spawnDebris({ cls: 'direct_he', splash: 0.9 }, 10, 10);
    expect(p.debris!.liveCount).toBe(10);
    r.dispose();
  });
});

describe('a swarm drone’s bomblet bursts on a building at the light step (GH-3298)', () => {
  it('no wall burst of a missile’s, the small dust, one burst per 10 ticks: it is a 0.5-tile grenade', () => {
    const swarm = JSON.parse(readFileSync(new URL('../../../../data/units/enemy/drone_swarm.json', import.meta.url), 'utf8')) as { weapons: { id: string; type: string; splash_tiles: number }[] };
    const d = swarm.weapons.find((w) => w.id === 'bomblet_dive')!;
    const { r, p, shooter: s, house } = world(shooter('t_roster', { id: d.id, type: d.type, range_tiles: 30, effective_range_tiles: 20, accuracy: 0.9, penetration: 10, damage: 60, rof_per_min: 6, splash_tiles: d.splash_tiles } as never));
    r.onEvents([fireAt(s, house, d.id)]);
    expect(p.pendingStructShots).toHaveLength(1);
    const shot = p.pendingStructShots[0] as never as { dustMul?: number; wallBurst?: unknown; minTicks?: number; munition: { cls: string; splash: number } };
    expect(shot.wallBurst).toBeUndefined();
    expect(shot.minTicks).toBe(10);
    expect(shot.dustMul).toBeCloseTo(0.2847, 4);
    expect(shot.munition.cls).toBe('direct_he');
    expect(shot.munition.splash).toBeCloseTo(1.3 * 0.2847, 3);
  });
});
