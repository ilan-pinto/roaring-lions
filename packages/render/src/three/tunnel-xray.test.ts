import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { VIEW_DIRECTION } from './camera';
import { TunnelXray, XRAY_DUST, XRAY_LIGHT, XRAY_PEBBLES, XRAY_RELIEF, XRAY_STEP, type XrayRoute } from './tunnel-xray';
import { figureAlongRoute, figureStir, XRAY_MAX_ROUTES } from './tunnel-xray-state';

const COLORS = { rim: '#F2E8D5', core: '#14150F', soil: '#584535', deep: '#2D241B', spoil: '#725944', dust: '#C29455', hot: '#FFF6D0', figure: '#D93A2B' };
const EACH = 1 + XRAY_PEBBLES + XRAY_DUST;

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

const cam = VIEW_DIRECTION.clone().normalize();
/** Every triangle's normal, unnormalised. */
function normals(g: THREE.BufferGeometry, m = new THREE.Matrix4()): THREE.Vector3[] {
  const p = g.getAttribute('position');
  const idx = g.getIndex() as THREE.BufferAttribute;
  const at = (i: number): THREE.Vector3 => new THREE.Vector3().fromBufferAttribute(p, idx.getX(i)).applyMatrix4(m);
  return Array.from({ length: idx.count / 3 }, (_, t) => {
    const a = at(t * 3);
    return at(t * 3 + 1).sub(a).cross(at(t * 3 + 2).sub(a));
  });
}

describe('TunnelXray', () => {
  it('a map with no tunnel draws nothing', () => {
    const x = new TunnelXray(COLORS);
    x.build([], () => 0);
    x.update(1, []);
    expect(x.drawCalls).toBe(0);
    x.dispose();
  });

  it('draws one dot per fighter inside an identified route, with his pebbles and dust, and none for an unidentified one', () => {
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
    expect(x.dots.count).toBe(3);
    expect(x.life.count).toBe(3 * EACH);
    expect(x.life.visible).toBe(true);
    x.dispose();
  });

  it('submits nothing while no route is identified', () => {
    const x = new TunnelXray(COLORS);
    x.build([straight(0, 0, 10)], () => 0);
    for (let t = 0; t <= 3; t += 0.05) {
      x.clock.setRoute(0, 1, false, t);
      x.update(t, [[0, 7]]);
    }
    expect(x.dots.count).toBe(0);
    expect(x.drawCalls).toBe(0);
    x.dispose();
  });

  it('never submits more than four draws, whatever the routes and fighters: the dots behind a roof wait out the beam', () => {
    const x = new TunnelXray(COLORS);
    const routes = Array.from({ length: XRAY_MAX_ROUTES }, (_, r) => straight(0, r * 2, 12));
    x.build(routes, () => 0);
    const occ: [number, number][] = [];
    for (let i = 0; i < 200; i++) occ.push([i % XRAY_MAX_ROUTES, i]);
    const all = routes.map((_, r) => r);
    for (const r of all) x.discover(r, 0, null);
    x.clock.beamStartS = 0;
    const seen: number[] = [];
    let beams = 0;
    for (let t = 0; t <= 2; t += 0.05) {
      for (const r of all) x.clock.setRoute(r, 2, true, t);
      x.update(t, occ);
      seen.push(x.drawCalls);
      if (x.beam.visible && x.life.visible) {
        beams++;
        expect(x.dots.visible).toBe(false);
      }
    }
    // The beam and the fighters were up together, or this proves nothing.
    expect(beams).toBeGreaterThan(5);
    expect(Math.max(...seen)).toBe(4);
    expect(x.dots.visible).toBe(true);
    x.dispose();
  });

  it('a route nobody watches stops showing who is inside within 2.5 s, and still shows itself', () => {
    const x = new TunnelXray(COLORS);
    x.build([straight(0, 0, 10)], () => 0);
    hold(x, [0], [[0, 5], [0, 6]]);
    expect(x.dots.count).toBe(2);
    for (let t = 3.05; t <= 5.5; t += 0.05) {
      x.clock.setRoute(0, 2, false, t);
      x.update(t, [[0, 5], [0, 6]]);
    }
    expect([x.dots.count, x.life.count]).toEqual([0, 0]);
    // The soil and the marks, still there.
    expect(x.drawCalls).toBe(2);
    x.dispose();
  });

  it('a dot follows its fighter; what jumped stays where he was when the ground stirred; in rain there is no dust', () => {
    const at = (x: TunnelXray, i: number): THREE.Vector3 => {
      const m = new THREE.Matrix4();
      x.life.getMatrixAt(i, m);
      return new THREE.Vector3().setFromMatrixPosition(m);
    };
    const x = new TunnelXray(COLORS);
    x.build([straight(0, 0, 10)], () => 0);
    hold(x, [0], [[0, 5]], 9);
    const t = 9;
    // Along +x from (0.5, 0.5): arc length is x - 0.5, and the dip's middle wanders at most a fifth of a tile.
    expect(at(x, 0).x).toBeCloseTo(0.5 + figureAlongRoute(5, 0, 10, t).s, 4);
    expect(Math.abs(at(x, 0).z - 0.5)).toBeLessThan(0.14);
    const began = 0.5 + figureAlongRoute(5, 0, 10, figureStir(5, t).sinceS).s;
    for (let i = 1; i <= XRAY_PEBBLES; i++) {
      expect(Math.hypot(at(x, i).x - began, at(x, i).z - 0.5), `pebble ${i}`).toBeLessThan(0.65);
      expect(at(x, i).y).toBeGreaterThan(0);
    }
    const kinds = x.life.geometry.getAttribute('aLife');
    expect(Array.from({ length: EACH }, (_, i) => kinds.getX(i))).toEqual([0, ...Array(XRAY_PEBBLES).fill(1), ...Array(XRAY_DUST).fill(2)]);
    const wet = new TunnelXray(COLORS, { light: XRAY_LIGHT.day, relief: XRAY_RELIEF.day, wet: true });
    wet.build([straight(0, 0, 10)], () => 0);
    hold(wet, [0], [[0, 5]]);
    expect(wet.life.count).toBe(1 + XRAY_PEBBLES);
    x.dispose();
    wet.dispose();
  });

  it('a dot lies on the slope it is on and faces up; a pebble faces the eye', () => {
    const x = new TunnelXray(COLORS);
    x.build([straight(0, 0, 10)], (px, pz) => px * 0.3 - pz * 0.2);
    hold(x, [0], [[0, 5]]);
    const m = new THREE.Matrix4();
    x.life.getMatrixAt(0, m);
    const flat = new THREE.Vector3(-0.3, 1, 0.2).normalize();
    for (const n of normals(x.life.geometry, m)) expect(n.normalize().dot(flat)).toBeCloseTo(1, 5);
    x.life.getMatrixAt(1, m);
    for (const n of normals(x.life.geometry, m)) expect(n.normalize().dot(cam)).toBeCloseTo(1, 5);
    x.dispose();
  });

  it('the soil and the marks lie on the drawn ground and face up; a clod faces the eye', () => {
    const ground = (px: number, pz: number): number => px * 0.1 + Math.sin(pz);
    const x = new TunnelXray(COLORS);
    x.build([straight(0, 0, 10), straight(0, 4, 6)], ground);
    const soil = meshNamed(x, 'rl-xray-soil').geometry;
    const p = soil.getAttribute('position');
    for (let i = 0; i < p.count; i++) expect(p.getY(i) - ground(p.getX(i), p.getZ(i))).toBeCloseTo(0.03, 5);
    for (const n of normals(soil)) expect(n.y).toBeGreaterThan(0);
    const marks = meshNamed(x, 'rl-xray-marks').geometry;
    const kind = marks.getAttribute('aKind');
    const idx = marks.getIndex() as THREE.BufferAttribute;
    let clods = 0;
    normals(marks).forEach((n, t) => {
      if (kind.getX(idx.getX(t * 3)) < 1.5) expect(n.y, `triangle ${t}`).toBeGreaterThan(0);
      else {
        clods++;
        expect(n.dot(cam), `clod triangle ${t}`).toBeGreaterThan(0);
      }
    });
    expect(clods).toBeGreaterThan(400);
    x.dispose();
  });

  it('the heap is laid down farthest first, and stands on the far side of its shaft, so it never hides the hole', () => {
    for (const route of [straight(4, 4, 6), { points: straight(4, 4, 6).points.map(([a, b]): [number, number] => [b, a]), length: 6 }]) {
      const x = new TunnelXray(COLORS);
      x.build([route], () => 0);
      const g = meshNamed(x, 'rl-xray-marks').geometry;
      const p = g.getAttribute('position');
      const kind = g.getAttribute('aKind');
      const s = g.getAttribute('aS');
      const depth = [0, 1].map((e) => Array.from({ length: p.count }, (_, i) => i).filter((i) => kind.getX(i) === 2 && (e === 0) === (s.getX(i) === 0)).map((i) => new THREE.Vector3().fromBufferAttribute(p, i).dot(cam)));
      for (const d of depth) {
        const third = Math.floor(d.length / 3);
        const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;
        expect(mean(d.slice(0, third))).toBeLessThan(mean(d.slice(-third)));
      }
      const mouth = new THREE.Vector3(route.points[0][0], 0, route.points[0][1]).dot(cam);
      expect(depth[0].reduce((a, b) => a + b, 0) / depth[0].length).toBeLessThan(mouth);
      x.dispose();
    }
  });

  it('a vent is neither shaft nor spoil until it is dug through, and opening one leaves the other routes alone', () => {
    const x = new TunnelXray(COLORS);
    x.build([straight(0, 0, 10), straight(0, 4, 10)], () => 0);
    const open = (): number[] => {
      const g = meshNamed(x, 'rl-xray-marks').geometry;
      const [e, k, s, r] = ['aEnd', 'aKind', 'aS', 'aRoute'].map((n) => g.getAttribute(n));
      return [0, 1].flatMap((route) => [0, 10].map((at) => {
        const v = new Set(Array.from({ length: e.count }, (_, i) => i).filter((i) => k.getX(i) > 0 && r.getX(i) === route && s.getX(i) === at).map((i) => e.getX(i)));
        return v.size === 1 ? [...v][0] : NaN;
      }));
    };
    expect(open()).toEqual([1, 0, 1, 0]);
    x.setVentOpen(1, true);
    expect(open()).toEqual([1, 0, 1, 1]);
    x.setVentOpen(1, false);
    x.setVentOpen(0, true);
    x.setVentOpen(9, true);
    expect(open()).toEqual([1, 1, 1, 0]);
    x.dispose();
  });

  it('every route reads its own rows of one texture, neutral between them, and a rebuild keeps the texture object', () => {
    const x = new TunnelXray(COLORS);
    const texOf = (): THREE.DataTexture => (meshNamed(x, 'rl-xray-soil').material as THREE.ShaderMaterial).uniforms.uMap.value;
    x.build([straight(0, 0, 10), straight(0, 4, 5)], () => 0);
    const tex = texOf();
    const { width: w, height: h, data } = tex.image as { width: number; height: number; data: Uint8Array };
    const g = meshNamed(x, 'rl-xray-soil').geometry;
    const [map, route] = [g.getAttribute('aMap'), g.getAttribute('aRoute')];
    const rows = [0, 1].map((r) => {
      const v = Array.from({ length: map.count }, (_, i) => i).filter((i) => route.getX(i) === r).map((i) => map.getY(i) * h);
      return [Math.min(...v), Math.max(...v)];
    });
    expect(rows[1][0] - rows[0][1]).toBeGreaterThanOrEqual(7.9);
    // 5 + 1.5 tiles of a texture as wide as 10 + 1.5.
    const u = Array.from({ length: map.count }, (_, i) => i).filter((i) => route.getX(i) === 1).map((i) => map.getX(i));
    expect(Math.max(...u)).toBeCloseTo(6.5 / 11.5, 2);
    for (let j = Math.ceil(rows[0][1]); j < Math.floor(rows[1][0]); j++) for (let i = 0; i < w; i++) expect([data[(j * w + i) * 2], data[(j * w + i) * 2 + 1]]).toEqual([128, 0]);
    // The dip is in there: a good part of route 0's rows is darker than the ground.
    let dark = 0;
    for (let j = Math.ceil(rows[0][0]); j < rows[0][1] - 1; j++) for (let i = 0; i < w; i++) if (data[(j * w + i) * 2] < 90) dark++;
    expect(dark).toBeGreaterThan(w * 3);
    let cracked = 0;
    for (let i = 1; i < data.length; i += 2) if (data[i] > 128) cracked++;
    expect(cracked).toBeGreaterThan(w);
    const version = tex.version;
    x.build([straight(0, 0, 12)], () => 0);
    expect(texOf()).toBe(tex);
    expect(tex.version).toBeGreaterThan(version);
    expect((tex.image as { width: number }).width).toBeGreaterThan(w);
    x.dispose();
  });

  it('the ground changing under the same routes lays the meshes anew and does not bake again', () => {
    const x = new TunnelXray(COLORS);
    const tex = (): THREE.DataTexture => (meshNamed(x, 'rl-xray-soil').material as THREE.ShaderMaterial).uniforms.uMap.value;
    x.build([straight(0, 0, 10)], () => 0);
    const { version } = tex();
    const map = Array.from(meshNamed(x, 'rl-xray-soil').geometry.getAttribute('aMap').array);
    x.build([straight(0, 0, 10)], () => 2);
    expect(tex().version).toBe(version);
    expect(meshNamed(x, 'rl-xray-soil').geometry.getAttribute('position').getY(0)).toBeCloseTo(2.03, 5);
    expect(Array.from(meshNamed(x, 'rl-xray-soil').geometry.getAttribute('aMap').array)).toEqual(map);
    // Other routes, even as many and as long, are other soil.
    x.build([straight(0, 3, 10)], () => 2);
    expect(tex().version).toBeGreaterThan(version);
    x.dispose();
  });

  it('the debug layer hides all of it, and it stays hidden across a frame', () => {
    const x = new TunnelXray(COLORS);
    x.build([straight(0, 0, 10)], () => 0);
    hold(x, [0], [[0, 5]]);
    expect(x.drawCalls).toBe(4);
    expect(x.setDebugHidden(true)).toBe(5);
    x.update(3.05, [[0, 5]]);
    expect(x.drawCalls).toBe(0);
    x.setDebugHidden(false);
    x.update(3.1, [[0, 5]]);
    expect(x.drawCalls).toBe(4);
    x.dispose();
  });
});
