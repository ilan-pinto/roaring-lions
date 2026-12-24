/**
 * GH-7 S5: how an explosive device reads and goes off, through the real `ThreeRenderer` (the `vi.mock('three')` stand-in
 * `ThreeRenderer.munition-blast.test.ts` uses: everything but the WebGL context). Oracles are literals: the roadside charge's
 * trigger radius 0.75 and splash 1.6 (`data/devices.json`), the buried_charge class's `scorch_s` 0.4 (`data/vfx/munitions.json`),
 * and the overlay's 64x32 tile at ISO_K = sqrt(1/2).
 */
import { describe, expect, it, vi } from 'vitest';
import { Sim, fx, type SimEvent, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import type { DecalStamp } from './decal-pool';
import type { EmitterSpec } from '../vfx/emitters';
import type { RingSpec } from './munitions';
import type { OverlayBatch } from './units/overlays';
import demolitionBlast from '../../../../data/vfx/demolition_blast.json';
import buriedBlast from '../../../../data/vfx/buried_charge_blast.json';
import buriedFlank from '../../../../data/vfx/buried_charge_flank.json';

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

/** Team colours: side 0's and side 1's are told apart by value, so a ring's colour names its side. */
const OWN = '#C8B494';
const HOSTILE = '#6E7449';

function makeOpts(): RendererOptions {
  return {
    background: '#14150F',
    teamColors: [OWN, HOSTILE, '#8E9491'],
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

const CHARGE = {
  id: 'roadside_charge', trigger_radius_tiles: 0.75, splash_tiles: 1.6, damage: 420, penetration: 120, suppression: 90, signature: 0.15,
};

const TEAM: UnitTypeJson = {
  id: 't_eod',
  role: 'infantry',
  hull: { hp: 100, armor: { front: 0, side: 0, rear: 0 } },
  mobility: { speed_tiles_s: 0.85 },
  sensors: { optics: 1, sight_tiles: 6 },
  abilities: ['defuse'],
  defuse_time_s: 10,
};

interface Priv {
  overlayBatch: OverlayBatch;
  updateOverlays(alpha: number): void;
  blastRings: { liveRings(): { x: number; z: number; spec: RingSpec }[] };
  stampGroundDecal(s: DecalStamp): boolean;
  flashLights: { spawn(...args: unknown[]): void };
  spawnCollapseFx(...args: unknown[]): void;
  flipbook: { ready: boolean; spawnRecipe(...args: unknown[]): number };
  stampCrater(...args: unknown[]): void;
  versus: boolean;
  isVisible(x: number, y: number): boolean;
  shakeState: { live: readonly unknown[] };
  cssWidth: number;
  cssHeight: number;
}

function world(): { sim: Sim; r: ThreeRenderer; p: Priv; device: number; team: number } {
  const sim = new Sim({ seed: 3, width: 40, height: 40, capacity: 8 });
  sim.addDeviceType(CHARGE);
  const t = sim.addUnitType(TEAM);
  const team = sim.spawn(t, 0, fx.from(5.5), fx.from(5.5));
  const device = sim.addDevice('roadside_charge', 20, 20, 1);
  const r = new ThreeRenderer(sim, makeOpts());
  r.useEmitters([demolitionBlast, buriedBlast, buriedFlank] as unknown as EmitterSpec[], (key) => (key.startsWith('#') ? key : '#FFB43C'));
  const p = r as unknown as Priv;
  p.cssWidth = 1400;
  p.cssHeight = 900;
  r.snapshot();
  r.snapshot();
  return { sim, r, p, device, team };
}

/** The trigger ring the overlay drew at the device, at 0.75 tiles: 0.75 x 64 x sqrt(1/2) by 0.75 x 32 x sqrt(1/2). */
function triggerRings(calls: readonly (readonly unknown[])[]): (readonly unknown[])[] {
  return calls.filter((c) => Math.abs((c[1] as number) - 33.941125) < 1e-4 && Math.abs((c[2] as number) - 16.970563) < 1e-4);
}

describe('a device the side knows of is marked; one it does not know of is not (GH-7 S5)', () => {
  it('an unsuspected device draws no ring and no mark', () => {
    const { r, p } = world();
    const ring = vi.spyOn(p.overlayBatch, 'ellipseRing');
    const tri = vi.spyOn(p.overlayBatch, 'triangle');
    p.updateOverlays(1);
    expect(triggerRings(ring.mock.calls)).toHaveLength(0);
    // The team is ours and unselected: nothing else in this world pushes a triangle.
    expect(tri).not.toHaveBeenCalled();
    r.dispose();
  });

  it('a found device draws its trigger ring at 0.75 tiles in the owner side colour, and its filled diamond', () => {
    const { sim, r, p, device } = world();
    sim.revealDevice(device, 0);
    const ring = vi.spyOn(p.overlayBatch, 'ellipseRing');
    const tri = vi.spyOn(p.overlayBatch, 'triangle');
    p.updateOverlays(1);
    const rings = triggerRings(ring.mock.calls);
    // The envelope's convention: a 3 px dark underlay, then a 1.5 px stroke at 0.55 in the owner's colour -- not the solid
    // 2 px team ring a hostile unit wears.
    expect(rings).toHaveLength(2);
    expect([rings[0][3], rings[0][5]]).toEqual([3, 0.85]);
    expect([rings[1][3], rings[1][4], rings[1][5]]).toEqual([1.5, HOSTILE, 0.55]);
    // The ring stands on the device's tile centre (20.5, 20.5).
    const anchor = rings[0][0] as readonly number[];
    expect(anchor[0]).toBeCloseTo(20.5, 6);
    expect(anchor[2]).toBeCloseTo(20.5, 6);
    // A halo diamond and the mark over it: two triangles each.
    expect(tri).toHaveBeenCalledTimes(4);
    expect(tri.mock.calls[3][2]).toBe(HOSTILE);
    // It lies on the road at the device, where a right-click picks it, not lifted as a unit's mark is.
    const mark = tri.mock.calls[3][0] as readonly number[];
    expect(mark).toEqual([...anchor]);
    r.dispose();
  });

  it('a suspected device draws a flat hollow diamond on the road, 24 px by 12 px, and no ring', () => {
    const { sim, r, p, device } = world();
    vi.spyOn(sim, 'deviceContactLevel').mockImplementation((_side: number, d: number) => (d === device ? 1 : 0));
    const ring = vi.spyOn(p.overlayBatch, 'ellipseRing');
    const tri = vi.spyOn(p.overlayBatch, 'triangle');
    p.updateOverlays(1);
    expect(triggerRings(ring.mock.calls)).toHaveLength(0);
    expect(tri).toHaveBeenCalledTimes(16); // the halo's eight, then the mark's
    const reach = (calls: typeof tri.mock.calls) => {
      const pts = calls.flatMap((c) => c[1] as unknown as [number, number][]);
      return [Math.max(...pts.map(([x]) => x)), Math.max(...pts.map(([, y]) => y))];
    };
    expect(reach(tri.mock.calls.slice(0, 8))).toEqual([15, 7.5]);
    expect(reach(tri.mock.calls.slice(8))).toEqual([12, 6]);
    expect(tri.mock.calls[15][2]).toBe(HOSTILE);
    const at = tri.mock.calls[15][0] as readonly number[];
    expect([at[0], at[2]]).toEqual([20.5, 20.5]);
    r.dispose();
  });

  it('a spent device draws nothing, even once found', () => {
    const { sim, r, p, device } = world();
    sim.revealDevice(device, 0);
    // One of ours standing on it: the first tick sets it off (the sim's own trigger, not a debug hook).
    sim.spawn(sim.unitTypes.findIndex((u) => u.id === 't_eod'), 0, fx.from(20.5), fx.from(20.5));
    sim.tick();
    expect(sim.deviceAlive(device)).toBe(false);
    r.snapshot();
    const ring = vi.spyOn(p.overlayBatch, 'ellipseRing');
    p.updateOverlays(1);
    expect(triggerRings(ring.mock.calls)).toHaveLength(0);
    r.dispose();
  });
});

describe('a team working a device wears the progress ring (GH-7 S5)', () => {
  it('while it works, the device keeps its diamond and its trigger ring: it is live until the defuse is done', () => {
    const { sim, r, p, team, device } = world();
    sim.revealDevice(device, 0);
    vi.spyOn(sim, 'defuseTarget').mockImplementation((i: number) => (i === team ? device : -1));
    (sim.defuseTicks as Int32Array)[team] = 100;
    const ring = vi.spyOn(p.overlayBatch, 'ellipseRing');
    const tri = vi.spyOn(p.overlayBatch, 'triangle');
    p.updateOverlays(1);
    expect(triggerRings(ring.mock.calls)).toHaveLength(2);
    expect(tri).toHaveBeenCalledTimes(4);
    r.dispose();
  });

  it('half the clock gone draws the fill at half the 20 x 10 px track', () => {
    const { sim, r, p, team, device } = world();
    vi.spyOn(sim, 'defuseTarget').mockImplementation((i: number) => (i === team ? device : -1));
    // TEAM's 10 s is 200 ticks; 100 worked.
    (sim.defuseTicks as Int32Array)[team] = 100;
    const ring = vi.spyOn(p.overlayBatch, 'ellipseRing');
    p.updateOverlays(1);
    const fills = ring.mock.calls.filter((c) => c[1] === 10 && c[2] === 5 && c[3] === 3);
    expect(fills).toHaveLength(1);
    expect(ring.mock.calls.filter((c) => c[1] === 20 && c[2] === 10 && c[3] === 2)).toHaveLength(1);
    r.dispose();
  });

  it('a team walking to the device (no clock yet) draws no ring', () => {
    const { sim, r, p, team, device } = world();
    vi.spyOn(sim, 'defuseTarget').mockImplementation((i: number) => (i === team ? device : -1));
    const ring = vi.spyOn(p.overlayBatch, 'ellipseRing');
    p.updateOverlays(1);
    expect(ring.mock.calls.filter((c) => c[1] === 20 && c[2] === 10)).toHaveLength(0);
    r.dispose();
  });
});

describe('a device going off draws its class blast at its own splash (GH-7 S5)', () => {
  const event = (x: number, y: number): SimEvent =>
    ({ kind: 'deviceDetonated', tick: 1, device: 0, typeId: 'roadside_charge', x: fx.from(x), y: fx.from(y), trigger: -1 }) as SimEvent;

  it('the buried_charge ring at splash 1.6, at the device, and a 0.64-tile scorch (0.4 x 1.6) through the ground-decal entry', () => {
    const { r, p } = world();
    const stamps = vi.spyOn(p, 'stampGroundDecal');
    const light = vi.spyOn(p.flashLights, 'spawn');
    const emitter = vi.spyOn(p, 'spawnCollapseFx');
    // Off the diagonal, so x and y cannot be swapped unseen.
    r.onEvents([event(20.5, 12.5)]);
    const rings = p.blastRings.liveRings();
    expect(rings).toHaveLength(1);
    expect(rings[0].spec.splash).toBeCloseTo(1.6, 6);
    expect(rings[0].x).toBeCloseTo(20.5, 6);
    expect(rings[0].z).toBeCloseTo(12.5, 6);
    const scorch = stamps.mock.calls.find(([s]) => s.kind === 'scorch')?.[0];
    expect(scorch?.halfLength).toBeCloseTo(0.64, 6);
    // The buried_charge row's light (0.7 over 2.0 x the 1.6-tile splash = 3.2 tiles, 120 ms: GH-2887 halves it, the flame is the soil-hidden part) and a round crater: no line of
    // flight. The row authors a 2 px shake with no falloff, which `munitionShake` reads as none -- as it does for every
    // demolition blast.
    const spec = light.mock.calls[0]?.[3] as { intensity: number; radius_tiles: number; decay_ms: number } | undefined;
    expect([spec?.intensity, spec?.radius_tiles, spec?.decay_ms]).toEqual([0.7, 3.2, 120]);
    expect(p.shakeState.live).toEqual([]);
    const crater = stamps.mock.calls.find(([s]) => s.kind === 'crater')?.[0];
    expect(crater).toBeDefined();
    // Straight down: the stretch is its 1 plus the shape's own jitter, never the up-to-1.75 of a grazing hit.
    expect((crater?.halfLength ?? 0) / (crater?.halfWidth ?? 1)).toBeLessThan(1.25);
    expect(crater?.x).toBeCloseTo(20.5, 6);
    expect(crater?.z).toBeCloseTo(12.5, 6);
    // The blast itself is the buried charge's own emitter (GH-2887), at the device, and not the masonry charge's white fireball.
    expect(emitter.mock.calls.map((c) => c.slice(0, 3))).toEqual([['buried_charge_blast', 20.5, 12.5]]);
    r.dispose();
  });

  it('versus: a blast the enemy set off where the seat cannot see is not thrown; one in sight is', () => {
    const { r, p } = world();
    p.versus = true;
    const emitter = vi.spyOn(p, 'spawnCollapseFx');
    vi.spyOn(p, 'isVisible').mockReturnValue(false);
    r.onEvents([event(20.5, 12.5)]);
    expect(emitter).not.toHaveBeenCalled();
    expect(p.blastRings.liveRings()).toHaveLength(0);
    vi.spyOn(p, 'isVisible').mockReturnValue(true);
    r.onEvents([event(20.5, 12.5)]);
    expect(emitter).toHaveBeenCalledTimes(1);
    r.dispose();
  });

  it('a type the catalogue does not have still blasts, with no ring and no scorch (validate:data refuses one)', () => {
    const { r, p } = world();
    const stamps = vi.spyOn(p, 'stampGroundDecal');
    const emitter = vi.spyOn(p, 'spawnCollapseFx');
    r.onEvents([{ ...(event(20.5, 20.5) as object), typeId: 'nonesuch' } as SimEvent]);
    expect(emitter.mock.calls.map((c) => c[0])).toEqual(['demolition_blast']);
    expect(p.blastRings.liveRings()).toHaveLength(0);
    expect(stamps.mock.calls.filter(([s]) => s.kind === 'scorch')).toHaveLength(0);
    r.dispose();
  });
});

// GH-2887: a buried charge under a VEHICLE throws its blast from the hull's two flanks, with no flame at the centre and a quarter of the light.
describe('a buried charge going off under a vehicle (GH-2887)', () => {
  const TANK: UnitTypeJson = {
    id: 't_tank',
    role: 'tank',
    hull: { hp: 900, armor: { front: 60, side: 40, rear: 20 } },
    mobility: { speed_tiles_s: 0.8 },
    sensors: { optics: 1, sight_tiles: 6 },
  };
  const detonated = (x: number, y: number, trigger: number): SimEvent =>
    ({ kind: 'deviceDetonated', tick: 1, device: 0, typeId: 'roadside_charge', x: fx.from(x), y: fx.from(y), trigger }) as SimEvent;

  function withTank(): ReturnType<typeof world> & { tank: number } {
    const w = world();
    const tank = w.sim.spawn(w.sim.addUnitType(TANK), 0, fx.from(20.5), fx.from(12.5));
    w.r.snapshot();
    return { ...w, tank };
  }

  it('the blast is two flank emitters, a half-width and 0.40 tile (the roof change) either side of the hull, and none at its centre', () => {
    const { r, p, tank } = withTank();
    const emitter = vi.spyOn(p, 'spawnCollapseFx');
    r.onEvents([detonated(20.5, 12.5, tank)]);
    const calls = emitter.mock.calls.map((c) => [c[0], c[1] as number, c[2] as number]);
    // The tank faces east (0 turns), so its sides are north and south: 0.9 (the default half-width) + 0.40.
    expect(calls).toHaveLength(2);
    expect(calls.map((c) => c[0])).toEqual(['buried_charge_flank', 'buried_charge_flank']);
    const ys = calls.map((c) => c[2] as number).sort((a, b) => a - b);
    expect(ys[0]).toBeCloseTo(12.5 - 1.3, 6);
    expect(ys[1]).toBeCloseTo(12.5 + 1.3, 6);
    for (const c of calls) expect(c[1]).toBeCloseTo(20.5, 6);
    // GH-2887: each flank hands the flipbook ITS OUTWARD NORMAL as the bore (the 9th argument), so the dust's `along_bore` drift leaves the hull:
    // the south-side point (y + 1.3) looks toward +y (pi/2), the north-side point toward -y.
    const bores = emitter.mock.calls.map((c) => [c[2] as number, c[8] as number]).sort((a, b) => a[0] - b[0]);
    expect(bores[0][1]).toBeCloseTo(-Math.PI / 2, 6);
    expect(bores[1][1]).toBeCloseTo(Math.PI / 2, 6);
    r.dispose();
  });

  it('the flipbook gets the flank\'s outward normal as its bore: the dust\'s drift leaves the hull (the call reaches the interpreter, not only spawnCollapseFx)', () => {
    const { r, p, tank } = withTank();
    Object.defineProperty(p.flipbook, 'ready', { get: () => true });
    const recipe = vi.spyOn(p.flipbook, 'spawnRecipe').mockReturnValue(0);
    r.onEvents([detonated(20.5, 12.5, tank)]);
    // Each flank's recipe is its own call; the bore (dirRad, the 6th argument) is its outward normal, +/- pi/2 for a tank facing east.
    const bores = recipe.mock.calls.filter((c) => (c[0] as { type: string }[]).some((l) => l.type === 'smoke')).map((c) => c[5] as number).sort((a, b) => a - b);
    expect(bores).toHaveLength(2);
    expect(bores[0]).toBeCloseTo(-Math.PI / 2, 6);
    expect(bores[1]).toBeCloseTo(Math.PI / 2, 6);
    r.dispose();
  });

  it('the light is a quarter as bright and dust-toned, so the deck does not light up; the crater and its jets are told the flanks', () => {
    const { r, p, tank } = withTank();
    const light = vi.spyOn(p.flashLights, 'spawn');
    const crater = vi.spyOn(p, 'stampCrater');
    r.onEvents([detonated(20.5, 12.5, tank)]);
    const spec = light.mock.calls[0]?.[3] as { intensity: number; color: string; radius_tiles: number; decay_ms: number } | undefined;
    expect(spec?.intensity).toBeCloseTo(0.7 * 0.25, 9);
    expect(spec?.color).toBe('dust.2');
    expect([spec?.radius_tiles, spec?.decay_ms]).toEqual([3.2, 120]); // the same reach and decay: only the brightness changes
    const flanks = crater.mock.calls[0]?.[1] as { x: number; y: number }[] | null;
    expect(flanks).toHaveLength(2);
    r.dispose();
  });

  it('a foot unit on the charge, or nobody, gets the open-ground blast: one emitter at the centre, full light, no flanks', () => {
    const { r, p, team } = withTank();
    for (const trigger of [team, -1]) {
      const emitter = vi.spyOn(p, 'spawnCollapseFx');
      const light = vi.spyOn(p.flashLights, 'spawn');
      const crater = vi.spyOn(p, 'stampCrater');
      emitter.mockClear();
      light.mockClear();
      crater.mockClear();
      r.onEvents([detonated(20.5, 12.5, trigger)]);
      expect(emitter.mock.calls.map((c) => [c[0], c[1], c[2]])).toEqual([['buried_charge_blast', 20.5, 12.5]]);
      expect((light.mock.calls[0]?.[3] as { intensity: number }).intensity).toBeCloseTo(0.7, 9);
      expect(crater.mock.calls[0]?.[1] ?? null).toBeNull();
    }
    r.dispose();
  });
});
