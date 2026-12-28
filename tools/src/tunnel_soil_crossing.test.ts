// GH-3299: the soil over two found tunnels that cross reads as one dug patch, not a dark stain, and no route corner has a
// gap or a fold. Everything here is measured on the BUILT soil: the mesh `TunnelXray.build` makes for each shipped map's
// routes and the texture it baked, rasterised in plan view and shaded with the shader's own maths.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Sim, fx } from '@lions/sim';
import { NUMBER_OPS as N } from '../../packages/render/src/three/fog-ops';
import { TunnelXray, XRAY_COLOR_KEYS, XRAY_SOIL_SLOTS, XRAY_STEP, xraySoilOps, xraySoilShareOps, xraySoilWeightOps, type XrayRoute } from '../../packages/render/src/three/tunnel-xray';

const MAPS = join(__dirname, '..', '..', 'data', 'maps');
interface MapJson {
  width: number;
  height: number;
  tunnels?: { id: string; mouth: [number, number]; waypoints?: [number, number][]; vent: [number, number] }[];
}
const maps = readdirSync(MAPS)
  .map((f) => [f.replace('.json', ''), JSON.parse(readFileSync(join(MAPS, f), 'utf8')) as MapJson] as const)
  .filter(([, m]) => (m.tunnels?.length ?? 0) > 0);

/** The routes as the renderer hands them over (`ThreeRenderer.xrayEnsureBuilt`). */
function routesOf(m: MapJson): XrayRoute[] {
  const sim = new Sim({ seed: 1, width: m.width, height: m.height, capacity: 4 });
  return (m.tunnels ?? []).map((t) => {
    const r = sim.addTunnel({ id: t.id, points: [t.mouth, ...(t.waypoints ?? []), t.vent], dig_tiles_per_s: 1, pre_dug: true });
    const length = fx.toNumber(sim.tnLength[r]);
    const n = Math.max(2, Math.ceil(length / XRAY_STEP) + 1);
    const points = Array.from({ length: n }, (_, i): [number, number] => {
      const p = sim.tunnelPointAt(r, fx.from(Math.min(length, i * XRAY_STEP)));
      return [fx.toNumber(p[0]) + 0.5, fx.toNumber(p[1]) + 0.5];
    });
    return { length, points };
  });
}

/** Samples a tile, each way. */
const PER = 16;
const COLORS = Object.fromEntries(Object.keys(XRAY_COLOR_KEYS).map((k) => [k, '#808080'])) as Record<keyof typeof XRAY_COLOR_KEYS, string>;

interface Frag {
  readonly route: number;
  /** Each soil attribute at this sample. */
  readonly at: (name: string) => number[];
}

/** The built soil of one map: every front-facing fragment at every sample, in the order the triangles draw. */
function soilOf(m: MapJson) {
  const xray = new TunnelXray(COLORS);
  xray.build(routesOf(m), () => 0);
  const inner = xray as unknown as {
    soil: { geometry: { getAttribute(n: string): { itemSize: number; getComponent(i: number, c: number): number; getX(i: number): number; getZ(i: number): number }; index: { count: number; getX(i: number): number } } };
    soilTex: { image: { data: Uint8Array; width: number; height: number } };
    routes: { xy: Float32Array; length: number }[];
  };
  const g = inner.soil.geometry;
  const pos = g.getAttribute('position');
  const W = m.width * PER;
  const H = m.height * PER;
  const frags = new Map<number, Frag[]>();
  for (let t = 0; t < g.index.count; t += 3) {
    const v = [g.index.getX(t), g.index.getX(t + 1), g.index.getX(t + 2)];
    const x = v.map((i) => pos.getX(i) * PER - 0.5);
    const z = v.map((i) => pos.getZ(i) * PER - 0.5);
    // Twice the area, positive for a face that looks up. The soil culls the others.
    const up = (z[1] - z[0]) * (x[2] - x[0]) - (x[1] - x[0]) * (z[2] - z[0]);
    if (up <= 1e-9) continue;
    const route = g.getAttribute('aRoute').getX(v[0]);
    for (let j = Math.max(0, Math.ceil(Math.min(...z))); j <= Math.min(H - 1, Math.floor(Math.max(...z))); j++) {
      for (let i = Math.max(0, Math.ceil(Math.min(...x))); i <= Math.min(W - 1, Math.floor(Math.max(...x))); i++) {
        // A sample off the lattice by a hair, so none sits on an edge two triangles share.
        const px = i + 0.0013;
        const pz = j + 0.0007;
        const w = [0, 1, 2].map((k) => {
          const a = (k + 1) % 3;
          const b = (k + 2) % 3;
          return ((z[b] - z[a]) * (px - x[a]) - (x[b] - x[a]) * (pz - z[a])) / up;
        });
        if (w.some((q) => q < 0)) continue;
        const at = (name: string): number[] => {
          const attr = g.getAttribute(name);
          return Array.from({ length: attr.itemSize }, (_, c) => w.reduce((sum, q, k) => sum + q * attr.getComponent(v[k], c), 0));
        };
        const key = j * W + i;
        const list = frags.get(key);
        if (list) list.push({ route, at });
        else frags.set(key, [{ route, at }]);
      }
    }
  }
  const { data, width, height } = inner.soilTex.image;
  /** The texture as the sampler reads it at the finest level: bilinear, light then crack. */
  const sample = (u: number, v: number): [number, number] => {
    const fxx = Math.min(width - 1, Math.max(0, u * width - 0.5));
    const fy = Math.min(height - 1, Math.max(0, v * height - 0.5));
    const i = Math.floor(fxx);
    const j = Math.floor(fy);
    const a = fxx - i;
    const b = fy - j;
    const read = (c: number): number => {
      const p = (ii: number, jj: number): number => data[(Math.min(height - 1, jj) * width + Math.min(width - 1, ii)) * 2 + c] / 255;
      return (p(i, j) * (1 - a) + p(i + 1, j) * a) * (1 - b) + (p(i, j + 1) * (1 - a) + p(i + 1, j + 1) * a) * b;
    };
    return [read(0), read(1)];
  };
  return { frags, sample, routes: inner.routes, W, H };
}

type Soil = ReturnType<typeof soilOf>;

/** What one strip's own soil multiplies the ground by here, every route wholly found. */
function own(s: Soil, f: Frag): number {
  const [u, v] = f.at('aMap');
  const [light, crack] = s.sample(u, v);
  return xraySoilOps(N, light, crack, 1, 0, 1).rgb;
}

/** What the shader hands the blend for this fragment, with the routes in `found` found and every other one not. */
function drawn(s: Soil, f: Frag, found: (route: number) => boolean = () => true): number {
  const map = f.at('aMap');
  const pair = f.at('aPair');
  const other = f.at('aOther');
  let others = 0;
  for (let k = 0; k < XRAY_SOIL_SLOTS; k++) {
    const route = Math.round(pair[k]);
    if (route >= 0) others += xraySoilWeightOps(N, other[k * 2 + 1], other[k * 2], pair[2 + k], found(route) ? 1 : 0);
  }
  return xraySoilShareOps(N, own(s, f), xraySoilWeightOps(N, map[2], f.at('aS')[0], map[3], 1), others);
}

/** At every sample two routes or more cover: what the ground ends up multiplied by, against the darkest single tunnel there. */
function crossings(s: Soil) {
  let samples = 0;
  let worst = 0;
  let darker = 0;
  let lighter = 0;
  for (const list of s.frags.values()) {
    if (new Set(list.map((f) => f.route)).size < 2) continue;
    samples++;
    const result = list.reduce((p, f) => p * drawn(s, f), 1);
    const darkest = Math.min(...list.map((f) => own(s, f)));
    const under = darkest - result;
    if (under > 0.01) darker++;
    lighter = Math.max(lighter, result - Math.max(...list.map((f) => own(s, f))));
    worst = Math.max(worst, under);
  }
  return { samples, darker, worst, lighter };
}

const built = new Map(maps.map(([id, m]) => [id, soilOf(m)]));

describe('the soil where two tunnels cross (GH-3299)', () => {
  it('there are crossings to measure: Qasr Liwan V among them', () => {
    expect(maps.length).toBeGreaterThanOrEqual(12);
    expect(crossings(built.get('qasr_liwan_5')!).samples / (PER * PER)).toBeGreaterThan(5);
  });

  it.each(maps.map(([id]) => id))('%s: nowhere darker than the darkest single tunnel there', (id) => {
    const c = crossings(built.get(id)!);
    expect({ darker: c.darker, worst: Number(c.worst.toFixed(3)) }).toEqual({ darker: 0, worst: expect.any(Number) });
    expect(c.worst).toBeLessThan(0.02);
  });

  // A strip that took a share with a partner not drawn there would leave the ground too light.
  it.each(maps.map(([id]) => id))('%s: nowhere lighter than the lightest single tunnel there', (id) => {
    expect(crossings(built.get(id)!).lighter).toBeLessThan(0.02);
  });
});

describe('the dip carries on through a crossing (GH-3299)', () => {
  // One dug patch, not one strip cut out of the other: where a sample is on one route's middle and only near another's rim,
  // the ground is that route's own soil, near enough.
  it('along a route\'s middle, another strip\'s rim barely shows', () => {
    const s = built.get('qasr_liwan_5')!;
    let samples = 0;
    let worst = 0;
    for (const list of s.frags.values()) {
      const middle = list.find((f) => Math.abs(f.at('aMap')[2]) < 0.2);
      if (!middle || list.length < 2 || !list.every((f) => f === middle || Math.abs(f.at('aMap')[2]) > 0.8)) continue;
      samples++;
      const result = list.reduce((p, f) => p * drawn(s, f), 1);
      worst = Math.max(worst, Math.abs(result - own(s, middle)));
    }
    expect(samples).toBeGreaterThan(50);
    expect(worst).toBeLessThan(0.1);
  });
});

describe('what a crossing tells a player (GH-3299)', () => {
  it.each(maps.map(([id]) => id))('%s: a tunnel that is not found changes nothing about one that is', (id) => {
    const s = built.get(id)!;
    let worst = 0;
    for (const list of s.frags.values()) {
      if (new Set(list.map((f) => f.route)).size < 2) continue;
      for (const f of list) worst = Math.max(worst, Math.abs(drawn(s, f, (r) => r === f.route) - own(s, f)));
    }
    expect(worst).toBe(0);
  });

  it.each(maps.map(([id]) => id))('%s: no route crosses more others than a strip can share with', (id) => {
    const s = built.get(id)!;
    const partners = s.routes.map(() => new Set<number>());
    for (const list of s.frags.values()) for (const a of list) for (const b of list) if (a.route !== b.route) partners[a.route].add(b.route);
    expect(Math.max(...partners.map((p) => p.size))).toBeLessThanOrEqual(XRAY_SOIL_SLOTS);
  });
});

describe('a rebuild (GH-3299)', () => {
  // The crossings are kept from one build to the next, over fallen ground: never from one set of routes to another.
  it('works the crossings out again when the routes change', () => {
    const data = (x: TunnelXray, name: string): number[] => {
      const soil = (x as unknown as { soil: { geometry: { getAttribute(n: string): { array: ArrayLike<number> } } } }).soil;
      return Array.from(soil.geometry.getAttribute(name).array);
    };
    const routes = (id: string): XrayRoute[] => routesOf(maps.find(([m]) => m === id)![1]);
    const reused = new TunnelXray(COLORS);
    const fresh = new TunnelXray(COLORS);
    reused.build(routes('deir_amun'), () => 0);
    reused.build(routes('qasr_liwan_5'), () => 0);
    fresh.build(routes('qasr_liwan_5'), () => 0);
    for (const name of ['aPair', 'aOther']) expect(data(reused, name), name).toEqual(data(fresh, name));
  });
});

describe('the soil round a corner (GH-3299)', () => {
  it.each(maps.map(([id]) => id))('%s: no strip folds over itself', (id) => {
    let folded = 0;
    for (const list of built.get(id)!.frags.values()) if (new Set(list.map((f) => f.route)).size < list.length) folded++;
    expect(folded).toBe(0);
  });

  it.each(maps.map(([id]) => id))('%s: no gap within a tile of any route, corners and all', (id) => {
    const s = built.get(id)!;
    const missing: string[] = [];
    s.routes.forEach((rt, r) => {
      const n = rt.xy.length / 2;
      /** Sample -> [distance to the drawn centre line, 1 when the nearest point is past an end]. */
      const near = new Map<number, [number, number]>();
      for (let k = 0; k < n - 1; k++) {
        const ax = rt.xy[k * 2];
        const az = rt.xy[k * 2 + 1];
        const dx = rt.xy[k * 2 + 2] - ax;
        const dz = rt.xy[k * 2 + 3] - az;
        const len = dx * dx + dz * dz;
        if (len === 0) continue;
        for (let j = Math.floor((Math.min(az, az + dz) - 1) * PER); j <= Math.ceil((Math.max(az, az + dz) + 1) * PER); j++) {
          for (let i = Math.floor((Math.min(ax, ax + dx) - 1) * PER); i <= Math.ceil((Math.max(ax, ax + dx) + 1) * PER); i++) {
            if (i < 0 || j < 0 || i >= s.W || j >= s.H) continue;
            const px = (i + 0.5) / PER;
            const pz = (j + 0.5) / PER;
            const t0 = ((px - ax) * dx + (pz - az) * dz) / len;
            const t = Math.min(1, Math.max(0, t0));
            const d = Math.hypot(px - ax - t * dx, pz - az - t * dz);
            const past = (k === 0 && t0 < 0) || (k === n - 2 && t0 > 1) ? 1 : 0;
            const key = j * s.W + i;
            const had = near.get(key);
            if (had === undefined || d < had[0]) near.set(key, [d, past]);
          }
        }
      }
      for (const [key, [d, past]] of near) {
        if (d > 1 || past === 1) continue;
        if (!(s.frags.get(key) ?? []).some((f) => f.route === r)) missing.push(`route ${r} at ${((key % s.W) / PER).toFixed(1)},${(Math.floor(key / s.W) / PER).toFixed(1)}`);
      }
    });
    expect(missing.slice(0, 5)).toEqual([]);
  });
});
