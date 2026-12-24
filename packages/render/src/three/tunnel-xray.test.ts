import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { VIEW_DIRECTION } from './camera';
import { TunnelXray, XRAY_STEP, type XrayRoute } from './tunnel-xray';
import { XRAY_MAX_ROUTES } from './tunnel-xray-state';

const COLORS = { rim: '#6FE0FF', core: '#14150F', floor: '#A28C6E', hot: '#FFF6D0', figure: '#D93A2B' };

function straight(x0: number, y: number, len: number): XrayRoute {
  const points: [number, number][] = [];
  for (let d = 0; d <= len + 1e-9; d += XRAY_STEP) points.push([x0 + d + 0.5, y + 0.5]);
  return { points, length: len };
}

/** Identify and hold route `r` from t = 0, then step to `until` seconds. */
function hold(x: TunnelXray, routes: readonly number[], occ: readonly (readonly [number, number])[], until = 3): void {
  for (const r of routes) x.discover(r, 0, null);
  for (let t = 0; t <= until + 1e-9; t += 0.05) {
    for (const r of routes) x.clock.setRoute(r, 2, true, t);
    x.update(t, occ);
  }
}

function meshNamed(x: TunnelXray, name: string): THREE.Mesh {
  const m = (x.group.children as THREE.Mesh[]).find((c) => (c.material as THREE.Material).name === name);
  if (m === undefined) throw new Error(`no ${name}`);
  return m;
}

describe('TunnelXray', () => {
  it('a map with no tunnel draws nothing', () => {
    const x = new TunnelXray(COLORS);
    x.build([], () => 0);
    x.update(1, []);
    expect(x.drawCalls).toBe(0);
    x.dispose();
  });

  it('draws one figure per fighter inside an identified route, and none for an unidentified one', () => {
    const x = new TunnelXray(COLORS);
    x.build([straight(0, 0, 10), straight(0, 4, 10)], () => 0);
    const occ: [number, number][] = [
      [0, 11],
      [0, 12],
      [0, 13],
      [1, 20],
      [1, 21],
    ];
    // Route 0 identified and held; route 1 never identified.
    for (let t = 0; t <= 3; t += 0.05) {
      if (t === 0) x.discover(0, 0, null);
      x.clock.setRoute(0, 2, true, t);
      x.clock.setRoute(1, 1, false, t);
      x.update(t, occ);
    }
    expect(x.figures.count).toBe(3);
    expect(x.figures.visible).toBe(true);
    x.dispose();
  });

  it('submits nothing while no route is identified', () => {
    const x = new TunnelXray(COLORS);
    x.build([straight(0, 0, 10)], () => 0);
    for (let t = 0; t <= 3; t += 0.05) {
      x.clock.setRoute(0, 1, false, t);
      x.update(t, [[0, 7]]);
    }
    expect(x.figures.count).toBe(0);
    expect(x.drawCalls).toBe(0);
    x.dispose();
  });

  it('never submits more than four draws, whatever the routes and fighters', () => {
    const x = new TunnelXray(COLORS);
    const routes = Array.from({ length: XRAY_MAX_ROUTES }, (_, r) => straight(0, r * 2, 12));
    x.build(routes, () => 0);
    const occ: [number, number][] = [];
    for (let i = 0; i < 200; i++) occ.push([i % XRAY_MAX_ROUTES, i]);
    const all = routes.map((_, r) => r);
    // Mid-beat: the beam is showing.
    for (const r of all) x.discover(r, 0, null);
    x.discover(0, 0, { x: 3, y: -2, liftY: 2 });
    for (let t = 0; t <= 2; t += 0.05) {
      for (const r of all) x.clock.setRoute(r, 2, true, t);
      x.update(t, occ);
    }
    expect(x.figures.count).toBeGreaterThan(0);
    expect(x.drawCalls).toBeLessThanOrEqual(4);
    x.dispose();
  });

  it('a route nobody watches stops showing who is inside within 2.5 s, and still shows itself', () => {
    const x = new TunnelXray(COLORS);
    x.build([straight(0, 0, 10)], () => 0);
    hold(x, [0], [[0, 5], [0, 6]]);
    expect(x.figures.count).toBe(2);
    for (let t = 3.05; t <= 5.5; t += 0.05) {
      x.clock.setRoute(0, 2, false, t);
      x.update(t, [[0, 5], [0, 6]]);
    }
    expect(x.figures.count).toBe(0);
    // The course and its wells, still there.
    expect(x.drawCalls).toBe(2);
    x.dispose();
  });

  it('the wells keep what the caller says of them, each its own four corners, and a rebuild asks again', () => {
    const x = new TunnelXray(COLORS);
    x.build([straight(0, 0, 10), straight(0, 4, 10)], (px) => px * 0.1);
    const flags = (): number[] => {
      const f = meshNamed(x, 'rl-xray-collar').geometry.getAttribute('aFlag');
      return [0, 1, 2, 3].map((e) => [0, 1, 2, 3].map((i) => f.getX(e * 4 + i) * 2 + f.getY(e * 4 + i))).map((v) => (new Set(v).size === 1 ? v[0] : NaN));
    };
    // covered * 2 + open: a mouth starts as an open hole, a vent as a ring alone.
    expect(flags()).toEqual([1, 0, 1, 0]);
    x.setEnd(1, 1, false, true);
    x.setEnd(0, 0, true, true);
    expect(flags()).toEqual([3, 0, 1, 1]);
    x.setEnd(7, 0, true, true);
    expect(flags()).toEqual([3, 0, 1, 1]);
    const [ax, ay, az] = x.endAt(1, 1) as readonly [number, number, number];
    expect([ax, az]).toEqual([10.5, 4.5]);
    expect(ay).toBeCloseTo(1.05, 9);
    expect(x.endAt(2, 0)).toBeNull();
    x.dispose();
  });

  it('the course faces the camera in every triangle and never crosses itself, even where it turns straight down the screen', () => {
    // Along +x, then the diagonal that runs straight down the screen, then +z.
    const points: [number, number][] = [];
    for (let i = 0; i <= 16; i++) points.push([10 + i * 0.25, 10]);
    for (let i = 1; i <= 16; i++) points.push([14 + i * 0.18, 10 + i * 0.18]);
    for (let i = 1; i <= 16; i++) points.push([16.88, 12.88 + i * 0.25]);
    const x = new TunnelXray(COLORS);
    x.build([{ points, length: (points.length - 1) * 0.25 }], () => 0);
    const g = meshNamed(x, 'rl-xray-tube').geometry;
    const p = g.getAttribute('position');
    const side = g.getAttribute('aSide');
    const across = g.getAttribute('aAcross');
    const cam = VIEW_DIRECTION.clone().normalize();
    // As the vertex stage pushes them, at a width of 0.05.
    const at = (i: number): THREE.Vector3 => new THREE.Vector3().fromBufferAttribute(p, i).addScaledVector(new THREE.Vector3().fromBufferAttribute(side, i), across.getX(i) * 0.05);
    const idx = g.getIndex() as THREE.BufferAttribute;
    expect(idx.count).toBeGreaterThan(250);
    for (let t = 0; t < idx.count; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => at(idx.getX(t + k)));
      expect(b.sub(a).cross(c.sub(a)).dot(cam), `triangle ${t / 3}`).toBeGreaterThan(0);
    }
    // Sideways ON THE SCREEN: no vertex moves toward or away from the camera.
    for (let i = 0; i < side.count; i++) expect(Math.abs(new THREE.Vector3().fromBufferAttribute(side, i).dot(cam))).toBeLessThan(1e-6);
    // One hand for the ceiling's shadow, all along: never flat, never jumping over.
    for (let i = 0; i < side.count; i++) expect(across.getY(i) / across.getX(i), `vertex ${i}`).toBe(across.getY(0) / across.getX(0));
    x.dispose();
  });

  it('the ceiling\'s shadow lies on the edge that is higher on the screen, whichever way the route was dug', () => {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, -0.7], [-0.7, 0.7]] as const) {
      const x = new TunnelXray(COLORS);
      x.build([{ points: Array.from({ length: 21 }, (_, i): [number, number] => [20 + dx * i * 0.25, 20 + dz * i * 0.25]), length: 5 }], () => 0);
      const g = meshNamed(x, 'rl-xray-tube').geometry;
      // Vertex 20 is in the middle of the course (the shafts come after its 46).
      const rise = g.getAttribute('aSide').getY(20) * g.getAttribute('aAcross').getX(20);
      expect(Math.sign(g.getAttribute('aAcross').getY(20)), `${dx},${dz}`).toBe(Math.sign(rise));
      x.dispose();
    }
  });

  it('a hard corner is rounded so the strip does not lap over itself; the two ends stay where they were dug', () => {
    // Slantwise down the screen, then straight down it: 63 degrees as the camera sees it. (A right angle that doubles back down
    // the screen, 127 degrees, still laps on its inside by a few pixels; culling hides the folded half.)
    const points: [number, number][] = [];
    for (let i = 0; i <= 20; i++) points.push([10 + i * 0.25, 10]);
    for (let i = 1; i <= 20; i++) points.push([15 + i * 0.1768, 10 + i * 0.1768]);
    const x = new TunnelXray(COLORS);
    x.build([{ points, length: 10 }], () => 0);
    const g = meshNamed(x, 'rl-xray-tube').geometry;
    const [p, side, across] = ['position', 'aSide', 'aAcross'].map((k) => g.getAttribute(k));
    const cam = VIEW_DIRECTION.clone().normalize();
    // The course at zoom 1: 0.28 tile and its casing.
    const at = (i: number): THREE.Vector3 => new THREE.Vector3().fromBufferAttribute(p, i).addScaledVector(new THREE.Vector3().fromBufferAttribute(side, i), across.getX(i) * 0.324);
    const idx = g.getIndex() as THREE.BufferAttribute;
    for (let t = 0; t < idx.count; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => at(idx.getX(t + k)));
      expect(b.sub(a).cross(c.sub(a)).dot(cam), `triangle ${t / 3}`).toBeGreaterThan(0);
    }
    expect([0, 1].map((e) => x.endAt(0, e as 0 | 1)).map((v) => v && [v[0], v[2]])).toEqual([[10, 10], [18.536, 13.536]].map((v) => v.map(Math.fround)));
    x.dispose();
  });

  it('a figure\'s outline is its own geometry turned inside out, first in the same draw', () => {
    const x = new TunnelXray(COLORS);
    const g = x.figures.geometry;
    const p = g.getAttribute('position');
    const shell = g.getAttribute('aShell');
    const half = p.count / 2;
    expect([shell.getX(0), shell.getX(half - 1), shell.getX(half), shell.getX(p.count - 1)]).toEqual([1, 1, 0, 0]);
    const n = (i: number): THREE.Vector3 => {
      const [a, b, c] = [i, i + 1, i + 2].map((k) => new THREE.Vector3().fromBufferAttribute(p, k));
      return b.sub(a).cross(c.sub(a));
    };
    for (let i = 0; i < half; i += 3) expect(n(i).add(n(i + half)).length(), `triangle ${i / 3}`).toBeLessThan(1e-9);
    x.dispose();
  });

  it('the debug layer hides all of it, and it stays hidden across a frame', () => {
    const x = new TunnelXray(COLORS);
    x.build([straight(0, 0, 10)], () => 0);
    hold(x, [0], [[0, 5]]);
    expect(x.drawCalls).toBeGreaterThan(0);
    expect(x.setDebugHidden(true)).toBe(4);
    x.update(3.05, [[0, 5]]);
    expect(x.drawCalls).toBe(0);
    x.setDebugHidden(false);
    x.update(3.1, [[0, 5]]);
    expect(x.drawCalls).toBeGreaterThan(0);
    x.dispose();
  });
});
