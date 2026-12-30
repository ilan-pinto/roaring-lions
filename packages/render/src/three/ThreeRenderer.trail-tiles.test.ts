/**
 * GH-3329: a redraw of the spoil marks asks the sim for no route under any tile once the routes' tiles are listed, and the list is made again
 * for another battlefield and for a route the sim gets later. Driven by a real `Sim` through the renderer's own input and mesh.
 *
 * Harness copied from `ThreeRenderer.tunnel-xray.test.ts`: a faked `WebGLRenderer`, and `frame()`'s own refresh line called directly.
 */
import { describe, it, expect, vi } from 'vitest';
import { Sim, TRAIL_MAX, fx, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import type { TrailInstanceInput, TrailMesh } from './trail-mesh';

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
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree', haze: '#E0B87A',
};
const OPTS: RendererOptions = {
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
const SCOUT: UnitTypeJson = {
  id: 'tt_scout', hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } }, mobility: { speed_tiles_s: 0.9 },
  sensors: { optics: 1.0, sight_tiles: 12, signature: 0.6 }, abilities: ['mark_tunnel'], weapons: [],
};

/** A battlefield whose one route runs along row `y` from x 2 to 8, seven tiles, all of it spoil and in sight. */
function battlefield(y: number) {
  const sim = new Sim({ seed: 7, width: 16, height: 16, capacity: 8 });
  sim.addTunnel({ id: 'tt_a', points: [[2, y], [8, y]], dig_tiles_per_s: 1, pre_dug: true });
  sim.spawn(sim.addUnitType(SCOUT), 0, fx.from(5.5), fx.from(7.5));
  sim.trail.fill(TRAIL_MAX);
  for (let i = 0; i < 5; i++) sim.tick(); // the scout identifies the route
  const lookups = vi.spyOn(sim, 'tunnelUnderTile');
  const priv = new ThreeRenderer(sim, OPTS) as unknown as { trailMesh: TrailMesh; buildTrailInput(): TrailInstanceInput };
  /** `frame()`'s own refresh of the marks: how many times it asked the sim whether a route runs under a tile. */
  const redraw = (): number => {
    lookups.mockClear();
    priv.trailMesh.update(priv.buildTrailInput());
    return lookups.mock.calls.length;
  };
  const at = (i: number): number[] => {
    const m = priv.trailMesh.mesh.instanceMatrix.array;
    return [m[i * 16 + 12], m[i * 16 + 14]];
  };
  return { sim, redraw, at, count: () => priv.trailMesh.mesh.count };
}

describe('the spoil marks look only where a route runs (GH-3329)', () => {
  it('asks about each tile once, at the first redraw, and never again', () => {
    const w = battlefield(5);
    expect(w.redraw()).toBe(16 * 16);
    expect(w.count()).toBe(7);
    for (let i = 0; i < 3; i++) expect(w.redraw()).toBe(0);
    expect(w.count()).toBe(7);
  });

  it('a route that collapses keeps its marks, and needs no new list', () => {
    const w = battlefield(5);
    w.redraw();
    w.sim.tnAlive[0] = 0;
    expect(w.redraw()).toBe(0);
    expect(w.count()).toBe(7);
  });

  it('another battlefield lists its own routes', () => {
    const a = battlefield(5);
    a.redraw();
    const b = battlefield(9);
    expect(b.redraw()).toBe(16 * 16);
    expect(a.at(0)).toEqual([2, 5]);
    expect(b.at(0)).toEqual([2, 9]);
    a.redraw();
    expect(a.at(0)).toEqual([2, 5]);
  });

  it('a route the sim is given later is listed at the next redraw', () => {
    const w = battlefield(5);
    w.redraw();
    w.sim.addTunnel({ id: 'tt_b', points: [[3, 9], [6, 9]], dig_tiles_per_s: 1, pre_dug: true });
    for (let i = 0; i < 5; i++) w.sim.tick();
    expect(w.redraw()).toBe(2 * 16 * 16);
    expect(w.count()).toBe(7 + 4);
    expect(w.redraw()).toBe(0);
  });
});
