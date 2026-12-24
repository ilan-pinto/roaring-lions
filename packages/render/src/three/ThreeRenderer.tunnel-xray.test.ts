/**
 * GH-471: the tunnel x-ray, driven by a REAL `Sim` -- a pre_dug route, a
 * `mark_tunnel` carrier and two fighters put inside it -- through the
 * renderer's own event and refresh path. Pins the rules where the defect
 * would be: the sim has the answer and the renderer must ask for it.
 *
 * Harness copied from `ThreeRenderer.route.test.ts`: a faked
 * `WebGLRenderer`; `frame()` is not called (it needs a GL context), so the
 * two x-ray hooks it calls are called directly, in its order.
 */
import { describe, it, expect, vi } from 'vitest';
import { Sim, fx, type SimEvent, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import type { TunnelXray } from './tunnel-xray';
import type { TrailInstanceInput } from './trail-mesh';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {}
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

const MARKER: UnitTypeJson = {
  id: 'tn_marker',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.9 },
  sensors: { optics: 1.0, sight_tiles: 8, signature: 0.6 },
  abilities: ['mark_tunnel'],
  weapons: [],
};
const FIGHTER: UnitTypeJson = { ...MARKER, id: 'tn_fighter', abilities: [] };

interface Privates {
  tunnelXray: TunnelXray;
  xrayRouteState(): void;
  xrayFrame(alpha: number): void;
  buildTrailInput(): TrailInstanceInput;
}

function world(opts: { marker: boolean; fighters: number; viewerSide?: 0 | 1 }) {
  const sim = new Sim({ seed: 7, width: 16, height: 16, capacity: 8 });
  const route = sim.addTunnel({ id: 'tn_a', points: [[2, 2], [8, 2]], dig_tiles_per_s: 1, pre_dug: true });
  const marker = opts.marker ? sim.spawn(sim.addUnitType(MARKER), 0, fx.from(4.5), fx.from(4.5)) : -1;
  const fighterType = sim.addUnitType(FIGHTER);
  for (let i = 0; i < opts.fighters; i++) {
    const id = sim.spawn(fighterType, 1, fx.from(3.5 + i), fx.from(2.5));
    sim.putInTunnel(id, route);
  }
  const renderer = new ThreeRenderer(sim, { ...makeOpts(), viewerSide: opts.viewerSide ?? 0 });
  const priv = renderer as unknown as Privates;
  const seen: SimEvent[] = [];
  const run = (ticks: number): void => {
    for (let t = 0; t < ticks; t++) {
      const events = sim.tick();
      seen.push(...events);
      renderer.snapshot();
      renderer.onEvents(events);
      // `frame()`'s order: the 5 Hz refresh (every tick here), then the frame.
      priv.xrayRouteState();
      priv.xrayFrame(1);
    }
  };
  return { sim, route, marker, renderer, priv, run, seen };
}

describe('tunnel x-ray (GH-471)', () => {
  it('identified: the route is drawn, with one figure per fighter inside', () => {
    const { sim, route, priv, run } = world({ marker: true, fighters: 2 });
    run(60);
    expect(sim.tunnelContactLevel(0, route)).toBe(2);
    expect(priv.tunnelXray.clock.strength[route]).toBeGreaterThan(0.9);
    expect(priv.tunnelXray.figures.count).toBe(2);
    expect(priv.tunnelXray.drawCalls).toBeGreaterThanOrEqual(3);
  });

  it('unidentified: nothing is drawn, fighters or not', () => {
    const { sim, route, priv, run } = world({ marker: false, fighters: 2 });
    run(60);
    expect(sim.tunnelContactLevel(0, route)).toBe(0);
    expect(priv.tunnelXray.figures.count).toBe(0);
    expect(priv.tunnelXray.drawCalls).toBe(0);
  });

  it('lapsed: fades on the sim clock while the sim still knows it, and goes out when it forgets', () => {
    const { sim, route, marker, priv, run } = world({ marker: true, fighters: 1 });
    run(60);
    const held = priv.tunnelXray.clock.strength[route];
    sim.debugKill(marker);
    run(160); // 8 s with nobody watching
    expect(sim.tunnelContactLevel(0, route)).toBe(2);
    const lapsed = priv.tunnelXray.clock.strength[route];
    expect(lapsed).toBeLessThan(held - 0.15);
    expect(lapsed).toBeGreaterThan(0);
    run(260); // past the ~16 s the sim takes to forget
    expect(sim.tunnelContactLevel(0, route)).toBe(0);
    expect(priv.tunnelXray.clock.strength[route]).toBe(0);
    expect(priv.tunnelXray.figures.count).toBe(0);
  });

  it('GH-681: a buried unit shows only to the side that identified its route -- never to the other seat', () => {
    // Side 0's carrier has identified the route; side 1's fighters are inside
    // it. The side-1 client (the seat whose units they are, here standing in
    // for any viewer that has not identified the route) draws no x-ray at all,
    // because the bore and every figure ride the VIEWER's own contact level.
    const { sim, route, priv, run } = world({ marker: true, fighters: 2, viewerSide: 1 });
    run(60);
    expect(sim.tunnelContactLevel(0, route)).toBe(2);
    expect(sim.tunnelContactLevel(1, route)).toBe(0);
    expect(priv.tunnelXray.figures.count).toBe(0);
    expect(priv.tunnelXray.drawCalls).toBe(0);
  });

  it('plays the discovery beam from the carrier that found it', () => {
    const { priv, run, seen, marker } = world({ marker: true, fighters: 0 });
    run(1);
    expect(seen).toContainEqual(expect.objectContaining({ kind: 'tunnelContact', side: 0, level: 'identified', observer: marker }));
    expect(priv.tunnelXray.beam.visible).toBe(true);
  });

  it('retires the trail\'s identified-line rung: an identified route asks the trail for spoil only', () => {
    const { route, priv, run } = world({ marker: true, fighters: 0 });
    run(5);
    expect(priv.buildTrailInput().routeLevel(route)).toBe(1);
  });

  it('GH-3098: an end with a building between it and the camera draws as a ring; razed, it is a well again; the vent opens when the sim says so', () => {
    const { sim, route, priv, run } = world({ marker: true, fighters: 0 });
    // One tile nearer the camera than the mouth (2, 2), on both axes; nothing near the vent (8, 2).
    const house = sim.addStructure(sim.addStructureType({ id: 'hut', hp_per_tile: 80, height_px: 60, color: 'dust.1' }), [3 * 16 + 3]);
    run(5);
    const flags = (): number[] => {
      const wells = priv.tunnelXray.group.children.find((m) => (m as { geometry?: { getAttribute(n: string): unknown } }).geometry?.getAttribute('aFlag') !== undefined);
      const f = (wells as unknown as { geometry: { getAttribute(n: string): { array: Float32Array } } }).geometry.getAttribute('aFlag').array;
      return [f[0], f[1], f[8], f[9]];
    };
    // Mouth covered and open; vent uncovered, and a hole exactly when the sim's is.
    expect(sim.tnVentOpen[route]).toBe(1);
    expect(flags()).toEqual([1, 1, 0, 1]);
    sim.tnVentOpen[route] = 0;
    run(1);
    expect(flags()).toEqual([1, 1, 0, 0]);
    sim.structures.alive[house] = 0;
    run(1);
    expect(flags().slice(0, 2)).toEqual([0, 1]);
  });

  it('GH-3098: a garden wall in the same place hides nothing', () => {
    const { sim, priv, run } = world({ marker: true, fighters: 0 });
    const covered = vi.spyOn(priv.tunnelXray, 'setEnd');
    // Two tiles nearer on both axes: the sight line is over a tile up when it gets there.
    sim.addStructure(sim.addStructureType({ id: 'low', hp_per_tile: 80, height_px: 14, color: 'dust.1' }), [4 * 16 + 4]);
    run(5);
    expect(covered.mock.calls.filter(([, end]) => end === 0).map(([, , c]) => c)).not.toContain(true);
    expect(covered).toHaveBeenCalled();
    sim.addStructure(sim.addStructureType({ id: 'tall', hp_per_tile: 80, height_px: 90, color: 'dust.1' }), [5 * 16 + 5]);
    covered.mockClear();
    run(5);
    expect(covered.mock.calls.filter(([, end]) => end === 0).map(([, , c]) => c)).toContain(true);
  });

  it('GH-3098: the camera\'s zoom sets the width of every line', () => {
    const { renderer, priv, run } = world({ marker: true, fighters: 0 });
    const px = (): number => (priv.tunnelXray.figures.material as unknown as { uniforms: { uPx: { value: number } } }).uniforms.uPx.value;
    renderer.camera.zoom = 1;
    run(1);
    const one = px();
    renderer.camera.zoom = 2.5;
    run(1);
    expect(one / px()).toBeCloseTo(2.5, 9);
  });

  it('GH-943 P3 (T9): the bore and collars are queued for node adoption when they are built, once per build, and only then', () => {
    const { renderer, priv, run } = world({ marker: true, fighters: 0 });
    const queue = vi.spyOn(renderer, 'queueNodeAdoption');
    const group = priv.tunnelXray.group;
    run(1);
    const queued = (): number => queue.mock.calls.filter(([root]) => root === group).length;
    expect(queued()).toBe(1);
    // Nothing rebuilt on the next frames: nothing queued again.
    run(5);
    expect(queued()).toBe(1);
  });
});
