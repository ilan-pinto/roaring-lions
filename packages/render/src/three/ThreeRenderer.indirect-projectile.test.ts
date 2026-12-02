/**
 * GH-145: indirect fire draws an arcing projectile, and stops drawing the
 * flat ground-level tracer that contradicted it. GH-149: so does DIRECT
 * fire, from the same module and through the same wiring -- plus the two
 * things that only the wiring can get wrong, the colour pair each batch is
 * handed and the explosion a landing bomb throws.
 *
 * The wiring is the whole risk here. `units/shells.ts` and `units/fx.ts`'s
 * `writeShellInstances` are covered by their own pure suites, which prove
 * the arc is an arc and the geometry is geometry -- neither of them can tell
 * you that a `fire` event ever reaches them. This file does, and it does it
 * through events the SIM ITSELF produced: a real mortar team and a real
 * rifle squad, spawned in a real `Sim`, ticked until they shoot, and the
 * resulting `SimEvent[]` handed to `ThreeRenderer.onEvents` unmodified. A
 * hand-built `fire` literal would prove nothing about `weaponId` matching a
 * real weapon on a real unit type, which is the exact lookup `onFire` does
 * to classify the shot.
 *
 * `vi.mock('three')`'s `WebGLRenderer` stand-in is `ThreeRenderer.test.ts`'s
 * verbatim, for the same reason: everything the constructor builds except
 * that one object is plain JS-side `THREE.*` construction that needs no GPU.
 */
import { describe, it, expect, vi } from 'vitest';
import { Sim, fx, type SimEvent, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import type { TracerModel } from './units/tracers';
import { BURST_PROFILES, SHELL_PROFILES, type ShellModel } from './units/shells';
import type { MissileModel } from './units/missiles';
import { hexToLinear } from './terrain/shared';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {
      // Real `WebGLRenderer#setClearColor` reads `outputColorSpace`
      // synchronously; this stand-in only needs to accept the call.
    }
    // `ThreeRenderer.dispose` loses the context last (`context-release.ts`).
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    dispose(): void {
      // Nothing to release: this stand-in holds no GPU context.
    }
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

const TONES: TerrainTones = {
  open: '#C8B494', cover: ['#8F9464', '#6E7449', '#4E5433'],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#8E9491', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'stone',
    groveFamily: 'desert_tree',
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

/** `mortar_team`'s own `mortar_60`, trimmed to the fields the sim reads. */
const MORTAR: UnitTypeJson = {
  id: 't_mortar',
  role: 'artillery',
  hull: { hp: 350, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.65 },
  sensors: { optics: 0.9, sight_tiles: 20 },
  weapons: [
    {
      id: 'mortar_60', type: 'mortar', range_tiles: 18, effective_range_tiles: 14,
      accuracy: 0.5, penetration: 30, damage: 180, splash_tiles: 1.8,
      suppression: 90, rof_per_min: 60, min_range_tiles: 4,
    },
  ],
};

/** `rocket_battery`'s own `grad_122`, same treatment. */
const GRAD: UnitTypeJson = {
  id: 't_grad',
  role: 'artillery',
  hull: { hp: 300, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.2 },
  sensors: { optics: 0.9, sight_tiles: 20 },
  weapons: [
    {
      id: 'grad_122', type: 'rocket', range_tiles: 20, effective_range_tiles: 15,
      accuracy: 0.4, penetration: 40, damage: 240, splash_tiles: 3,
      suppression: 110, rof_per_min: 60, min_range_tiles: 4,
    },
  ],
};

const RIFLES: UnitTypeJson = {
  id: 't_rifles',
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.6 },
  sensors: { optics: 1, sight_tiles: 20 },
  weapons: [
    {
      id: 'rifles', type: 'small_arms', range_tiles: 9, effective_range_tiles: 7,
      accuracy: 0.6, penetration: 8, damage: 15, suppression: 50, rof_per_min: 300,
    },
  ],
};

/** `mbt_lavi`'s own `gun_120` -- GH-149's headline case. */
const TANK: UnitTypeJson = {
  id: 't_tank',
  role: 'armor',
  hull: { hp: 3000, armor: { front: 700, side: 300, rear: 120 } },
  mobility: { speed_tiles_s: 2.4 },
  sensors: { optics: 1.2, sight_tiles: 20 },
  weapons: [
    {
      id: 'gun_120', type: 'apfsds', range_tiles: 12, effective_range_tiles: 10,
      accuracy: 0.78, penetration: 700, damage: 900, suppression: 70, rof_per_min: 9,
    },
  ],
};

/** `heli_peten`'s own `hellfire` -- the other half of "the tank and the
 *  helicopter", and the only `missile` in these fixtures. */
const HELI: UnitTypeJson = {
  id: 't_heli',
  role: 'air',
  hull: { hp: 900, armor: { front: 40, side: 30, rear: 30 } },
  mobility: { speed_tiles_s: 6 },
  sensors: { optics: 1.4, sight_tiles: 20 },
  weapons: [
    {
      id: 'hellfire', type: 'atgm', range_tiles: 10.5, effective_range_tiles: 9,
      accuracy: 0.8, penetration: 800, damage: 750, suppression: 80, rof_per_min: 6,
    },
  ],
};

const TARGET: UnitTypeJson = {
  id: 't_target',
  role: 'infantry',
  // Enough HP that nothing under test kills it before it has been shot at.
  hull: { hp: 100000, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0 },
  sensors: { optics: 1, sight_tiles: 1 },
  weapons: [],
};

interface Privates {
  tracers: TracerModel[];
  shells: ShellModel[];
  bolts: ShellModel[];
  missileFx: { missiles: MissileModel[] };
  shellBatch: { mesh: { geometry: { attributes: { aColor: { array: Float32Array } } } } };
  boltBatch: { mesh: { geometry: { attributes: { aColor: { array: Float32Array } } } } };
}

/**
 * Builds the renderer and hands it the tick's events the way `main.ts` does
 * -- `snapshot()` first, then `onEvents(events)` (`main.ts:1521-1522`).
 * `snapshot()` is what fills `curX`/`curY`, the interpolated positions
 * `onFire` aims both a tracer and a shell from; skipping it leaves every
 * unit at the origin, which is not a state the real loop can produce.
 */
function rendererAfter(sim: Sim, events: SimEvent[]): ThreeRenderer {
  const renderer = new ThreeRenderer(sim, makeOpts());
  renderer.snapshot();
  renderer.onEvents(events);
  return renderer;
}

function privates(r: ThreeRenderer): Privates {
  // Same reach-into-privates convention `ThreeRenderer.test.ts` uses for
  // `shroud` (`fogMesh` until 2026-09-14, when fog became a post pass):
  // there is no public accessor, and adding one purely for a test
  // would widen `Renderer`'s surface for no runtime reason.
  return r as unknown as Privates;
}

/**
 * Spawns `shooter` beside a target and ticks until the shooter fires,
 * returning the real events of the tick it fired on. Ranges are chosen
 * inside every weapon under test (7 tiles clears the mortar's own 4-tile
 * minimum and sits inside the rifle's 9-tile reach).
 */
function firstFireEvents(shooterJson: UnitTypeJson): { sim: Sim; events: SimEvent[] } {
  const sim = new Sim({ seed: 7, width: 32, height: 32, capacity: 8 });
  const shooterType = sim.addUnitType(shooterJson);
  const targetType = sim.addUnitType(TARGET);
  const shooter = sim.spawn(shooterType, 0, fx.from(4), fx.from(4));
  sim.spawn(targetType, 1, fx.from(11), fx.from(4));
  for (let t = 0; t < 400; t++) {
    const events = sim.tick();
    if (events.some((e) => e.kind === 'fire' && e.shooter === shooter)) return { sim, events };
  }
  throw new Error(`${shooterJson.id} never fired`);
}

describe('indirect fire draws an arcing projectile', () => {
  it('a real mortar fire event from a real Sim spawns a shell, and NO flat tracer', () => {
    const { sim, events } = firstFireEvents(MORTAR);
    const renderer = rendererAfter(sim, events);
    const p = privates(renderer);
    expect(p.shells).toHaveLength(1);
    expect(p.shells[0].kind).toBe('mortar');
    // The flat ground-level ribbon is the thing the arc REPLACES. Leaving it
    // in would draw a straight line along the ground under a bomb that is
    // visibly not travelling along it.
    expect(p.tracers).toHaveLength(0);
    renderer.dispose();
  });

  it('a rocket battery arcs too, flatter and quicker than the mortar over the same ground', () => {
    const mortarRun = firstFireEvents(MORTAR);
    const gradRun = firstFireEvents(GRAD);
    const mortarRenderer = rendererAfter(mortarRun.sim, mortarRun.events);
    const gradRenderer = rendererAfter(gradRun.sim, gradRun.events);
    const bomb = privates(mortarRenderer).shells[0];
    const rocket = privates(gradRenderer).shells[0];
    expect(rocket.kind).toBe('rocket');
    expect(rocket.apexPx).toBeLessThan(bomb.apexPx);
    expect(rocket.duration).toBeLessThan(bomb.duration);
    mortarRenderer.dispose();
    gradRenderer.dispose();
  });

  it('a rifle fires a burst of travelling streaks -- no full-span tracer, and no arcing shell', () => {
    const { sim, events } = firstFireEvents(RIFLES);
    const renderer = rendererAfter(sim, events);
    const p = privates(renderer);
    const fires = events.filter((e) => e.kind === 'fire').length;
    expect(p.tracers).toHaveLength(0);
    expect(p.shells).toHaveLength(0);
    expect(p.bolts.length).toBe(fires * BURST_PROFILES.rifle.rounds);
    expect(p.bolts.every((b) => b.kind === 'rifle')).toBe(true);
    renderer.dispose();
  });

  it('the shell is aimed at the target, not left at the origin', () => {
    const { sim, events } = firstFireEvents(MORTAR);
    const renderer = rendererAfter(sim, events);
    const shell = privates(renderer).shells[0];
    const fire = events.find((e): e is Extract<SimEvent, { kind: 'fire' }> => e.kind === 'fire');
    if (!fire) throw new Error('no fire event');
    // The renderer aims at its own interpolated position for the target
    // entity -- the same source the tracer has always used. Both units were
    // spawned on integer tiles and neither moves, so that is the spawn tile.
    expect(shell.tx).toBeCloseTo(fx.toNumber(sim.state.posX[fire.target]), 5);
    expect(shell.ty).toBeCloseTo(fx.toNumber(sim.state.posY[fire.target]), 5);
    // The tube is 7 tiles away, so the round has a real distance to cover.
    expect(Math.hypot(shell.tx - shell.sx, shell.ty - shell.sy)).toBeGreaterThan(5);
    renderer.dispose();
  });

  it('shells age off on real frame seconds -- never on sim ticks', () => {
    const { sim, events } = firstFireEvents(MORTAR);
    const renderer = rendererAfter(sim, events);
    const p = privates(renderer);
    const duration = p.shells[0].duration;
    const updateFx = (r: ThreeRenderer, dtMs: number): void =>
      (r as unknown as { updateFx(ms: number): void }).updateFx(dtMs);
    updateFx(renderer, 1000 / 60);
    expect(p.shells).toHaveLength(1);
    expect(p.shells[0].t).toBeGreaterThan(0);
    // Ticking the SIM does not age it -- only frames do.
    const tAfterOneFrame = p.shells[0].t;
    for (let i = 0; i < 40; i++) sim.tick();
    expect(p.shells[0].t).toBe(tAfterOneFrame);
    // And it lands once its own flight time has actually elapsed.
    for (let i = 0; i < Math.ceil(duration * 60) + 2; i++) updateFx(renderer, 1000 / 60);
    expect(p.shells).toHaveLength(0);
    renderer.dispose();
  });
});

/**
 * GH-149. Everything below is about the WIRING, not the geometry -- the arc
 * maths is `shells.test.ts`'s and the quad maths is `fx.test.ts`'s, and
 * neither can tell you that a tank's `fire` event ever reaches them, that
 * the right batch gets the right colour pair, or that a landing bomb throws
 * anything. Real unit types, a real `Sim`, real `SimEvent`s, as above.
 */
describe('direct fire draws a travelling round', () => {
  const updateFx = (r: ThreeRenderer, dtMs: number): void =>
    (r as unknown as { updateFx(ms: number): void }).updateFx(dtMs);

  it("a tank's main gun spawns a bolt, and NOT the flat full-span tracer it used to", () => {
    const { sim, events } = firstFireEvents(TANK);
    const renderer = rendererAfter(sim, events);
    const p = privates(renderer);
    expect(p.bolts).toHaveLength(1);
    expect(p.bolts[0].kind).toBe('bolt');
    // The static full-span line is the thing this REPLACES: photographed at
    // HEAD, it spanned the whole gap on frame 0 and had not moved by frame
    // 7. Drawing both would show the round travelling along a line that
    // already claims it arrived.
    expect(p.tracers).toHaveLength(0);
    expect(p.shells).toHaveLength(0);
    renderer.dispose();
  });

  it("a helicopter's Hellfire leaves the bolt batch for MissileFx -- and flies longer than the tank's round", () => {
    const tankRun = firstFireEvents(TANK);
    const heliRun = firstFireEvents(HELI);
    const tankRenderer = rendererAfter(tankRun.sim, tankRun.events);
    const heliRenderer = rendererAfter(heliRun.sim, heliRun.events);
    const bolt = privates(tankRenderer).bolts[0];
    const hp = privates(heliRenderer);
    expect(hp.bolts).toHaveLength(0);
    expect(hp.tracers).toHaveLength(0);
    expect(hp.missileFx.missiles).toHaveLength(1);
    const missile = hp.missileFx.missiles[0];
    expect(missile.variant).toBe('guided');
    expect(missile.duration).toBeGreaterThan(bolt.duration * 4);
    tankRenderer.dispose();
    heliRenderer.dispose();
  });

  it('a bolt travels: its streak is somewhere different on frame 6 than on frame 1', () => {
    const { sim, events } = firstFireEvents(TANK);
    const renderer = rendererAfter(sim, events);
    const p = privates(renderer);
    updateFx(renderer, 1000 / 60);
    const headAfter1 = p.bolts[0].t / p.bolts[0].duration;
    for (let i = 0; i < 5; i++) updateFx(renderer, 1000 / 60);
    const headAfter6 = p.bolts[0].t / p.bolts[0].duration;
    // The whole point of GH-149. A tracer's endpoints never move at all.
    expect(headAfter6).toBeGreaterThan(headAfter1 + 0.2);
    expect(headAfter6).toBeLessThan(1);
    renderer.dispose();
  });

  it('the two batches are handed DIFFERENT colour pairs -- fire for the bomb, tracer green for the bolt', () => {
    const readColor = (buf: Float32Array): [number, number, number] => [buf[0], buf[1], buf[2]];
    const mortarRun = firstFireEvents(MORTAR);
    const mortarRenderer = rendererAfter(mortarRun.sim, mortarRun.events);
    updateFx(mortarRenderer, 1000 / 60);
    const bombRgb = readColor(privates(mortarRenderer).shellBatch.mesh.geometry.attributes.aColor.array);

    const tankRun = firstFireEvents(TANK);
    const tankRenderer = rendererAfter(tankRun.sim, tankRun.events);
    updateFx(tankRenderer, 1000 / 60);
    const boltRgb = readColor(privates(tankRenderer).boltBatch.mesh.geometry.attributes.aColor.array);

    // makeOpts: shellColors[0] = '#FFB43C' (vfx.fire), tracerColors[0] =
    // '#F2E8D5'. The bomb must be the FORMER -- it was drawn from
    // tracerColors before GH-149, which is the bug being fixed. Both
    // expectations are LINEAR (`hexToLinear`, not the raw sRGB hex bytes)
    // since Task 12: `aColor` is an instanced attribute with no
    // colour-space transform of its own, so `cachedHexToLinear`
    // (`units/fx.ts`) is what actually lands in this buffer, and the
    // composer's `OutputPass` encodes the frame to sRGB once, on the way
    // out.
    const [fireR, fireG, fireB] = hexToLinear('#FFB43C');
    const [, tracerG, tracerB] = hexToLinear('#F2E8D5');
    expect(bombRgb[0]).toBeCloseTo(fireR, 3);
    expect(bombRgb[1]).toBeCloseTo(fireG, 3);
    expect(bombRgb[2]).toBeCloseTo(fireB, 3);
    expect(boltRgb[1]).toBeCloseTo(tracerG, 3);
    expect(boltRgb[2]).toBeCloseTo(tracerB, 3);
    mortarRenderer.dispose();
    tankRenderer.dispose();
  });

  it('a landing bomb throws ONE shell_impact burst, on the frame it lands and not before', () => {
    const { sim, events } = firstFireEvents(MORTAR);
    const renderer = rendererAfter(sim, events);
    const p = privates(renderer);
    const calls: unknown[][] = [];
    const withPrivate = renderer as unknown as {
      spawnCollapseFx(id: string, x: number, y: number, power?: number, yaw?: number): boolean;
    };
    withPrivate.spawnCollapseFx = (...args: unknown[]): boolean => {
      calls.push(args);
      return true;
    };
    const shell = p.shells[0];
    const frames = Math.ceil(shell.duration * 60);
    for (let i = 0; i < frames - 2; i++) updateFx(renderer, 1000 / 60);
    expect(calls).toHaveLength(0);
    for (let i = 0; i < 6; i++) updateFx(renderer, 1000 / 60);
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe('shell_impact');
    // Where it LANDS, which is the aim point, not the tube.
    expect(calls[0][1]).toBeCloseTo(shell.tx, 5);
    expect(calls[0][2]).toBeCloseTo(shell.ty, 5);
    expect(calls[0][3]).toBe(SHELL_PROFILES.mortar.impactPower);
    renderer.dispose();
  });

  it('a landing BOLT throws nothing of its own -- only what the sim reported: here a miss (GH-1930, the tank round lands as its class)', () => {
    const { sim, events } = firstFireEvents(TANK);
    const renderer = rendererAfter(sim, events);
    const calls: unknown[][] = [];
    (renderer as unknown as { spawnCollapseFx(...a: unknown[]): boolean }).spawnCollapseFx = (
      ...args: unknown[]
    ): boolean => {
      calls.push(args);
      return true;
    };
    for (let i = 0; i < 60; i++) updateFx(renderer, 1000 / 60);
    expect(privates(renderer).bolts).toHaveLength(0);
    // This seed's first shot misses: the sim reports one `nearMiss`, and GH-1930 lands the tank round there as its
    // `tank_gun` class (the shell emitter stands in while the flipbook has no atlases). A bolt adds nothing else: a hit
    // throws nothing at the ground (`routeArmourStrike` carries it to the hull).
    const misses = events.filter((e) => e.kind === 'nearMiss').length;
    expect(misses).toBe(1);
    expect(calls).toHaveLength(misses);
    renderer.dispose();
  });
});
