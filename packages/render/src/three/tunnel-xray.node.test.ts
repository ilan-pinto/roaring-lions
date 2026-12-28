/**
 * @vitest-environment jsdom
 *
 * GH-943 P3 (T9) gates for `tunnel-xray.node.ts`: the tunnel x-ray's node twin (soil, marks, life, dots, beam), and the `Ops<T>` maths it
 * shares with the legacy file. The graphs are compiled to GLSL by three's own `GLSLNodeBuilder` (no GPU) on the REAL x-ray meshes; the
 * pipeline state is read from three's own `WebGPUPipelineUtils` with a recording device. Each spec names its one-line falsification,
 * run by hand and listed in the commit message.
 *
 *  - G1 the reveal, the soil, the marks and the life on numbers, at literals. Falsify: any one constant in the `Ops` bodies.
 *  - G2 the five route arrays are the clock's own. Falsify: copy the arrays at build (`Float32Array.from`).
 *  - G3 the sim clock. Falsify: `uA` bound once, without its re-read.
 *  - G4 the pipelines carry the depth function, the stencil and the soil's multiply. Falsify: drop `depthFunc` or `blendSrc` from `RENDER_STATE_KEYS`.
 *  - R12 every other input, and the writers: `TunnelXray.update` writes the LEGACY record the twin reads.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
// @ts-expect-error -- three ships no declarations for its WebGPU backend's src/ utilities; the one method used is typed below.
import WebGPUPipelineUtilsUntyped from 'three/src/renderers/webgpu/utils/WebGPUPipelineUtils.js';
import { NUMBER_OPS } from './fog-ops';
import { MATERIAL_MATHS } from './material-maths';
import { adoptMaterials, createTwinCache, legacyTwinSlot, NULL_P3_SLOTS } from './node-material-adoption';
import { censusUnported, PORTED_MATERIAL_KEYS } from './backend/unported';
import { compileMesh } from './batch-twin-compile.test-support';
import { SILHOUETTE_STENCIL_REF } from './units/silhouette';
import { legacyMaterialOf } from './twin-identity';
import { TunnelXray, XRAY_STEP, xrayBeamOps, xrayBehindOps, xrayDotOps, xrayLifeOps, xrayMarksOps, xrayRevealOps, xraySoilOps } from './tunnel-xray';
import { createNodeXrayMaterial, XRAY_BOUND_KEY, XRAY_STYLE_BY_NAME, type XrayStyle, type XrayTwinBound } from './tunnel-xray.node';

const N = NUMBER_OPS;
const COLORS = { rim: '#F2E8D5', core: '#14150F', soil: '#584535', deep: '#2D241B', spoil: '#725944', dust: '#C29455', hot: '#FFF6D0', figure: '#D93A2B' };
const STYLES = ['soil', 'marks', 'life', 'dots', 'beam'] as const;

// ---------------------------------------------------------------------------------------------------------------------------------
// G1: the maths on numbers. LITERALS written from the GLSL text, never imported from the code under test.

const smooth = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

describe('G1: the reveal, the soil, the marks and the life, on numbers at literals', () => {
  it('reveal: the front fades over +-0.4 tiles around the sweep distance, from either side of the origin', () => {
    // s = 5 from origin 3 is d = 2; the front at 2 is mid-fade (smoothstep t = 0.5 -> 0.5), at 1.6 it has not reached, at 2.4 it has.
    expect(xrayRevealOps(N, 5, 3, 2, 0).revealed).toBeCloseTo(0.5, 12);
    expect(xrayRevealOps(N, 5, 3, 1.6, 0).revealed).toBeCloseTo(0, 12);
    expect(xrayRevealOps(N, 5, 3, 2.4, 0).revealed).toBeCloseTo(1, 12);
    // |s - o|: s below the origin by the same distance reads the same.
    expect(xrayRevealOps(N, 1, 3, 2, 0).revealed).toBeCloseTo(0.5, 12);
    expect(xrayRevealOps(N, 1, 3, 2, 0).d).toBe(2);
    // The GLSL's own `smoothstep(f + 0.4, f - 0.4, d)` evaluated by the definition (reversed edges: t = (d - e0) / (e1 - e0)).
    for (const [f, d] of [[3, 2.7], [3, 3.2], [1, 0.8], [5, 5.39]] as const) {
      expect(xrayRevealOps(N, d, 0, f, 0).revealed, `f ${f} d ${d}`).toBeCloseTo(smooth(f + 0.4, f - 0.4, d), 12);
    }
  });

  it('reveal: the gaussian edge is exp(-((f - d) * 2.2)^2) times the flash, 1 on the front and falling off either side', () => {
    expect(xrayRevealOps(N, 2, 0, 2, 0.5).edge).toBeCloseTo(0.5, 12);
    expect(xrayRevealOps(N, 2, 0, 1.6, 1).edge).toBeCloseTo(Math.exp(-(((1.6 - 2) * 2.2) ** 2)), 12);
    // A signed square: behind the front (f < d) and ahead of it (f > d) read the same.
    expect(xrayRevealOps(N, 2, 0, 2.4, 1).edge).toBeCloseTo(xrayRevealOps(N, 2, 0, 1.6, 1).edge, 12);
    // A fully swept route (front 1e6): fully revealed, no edge.
    expect(xrayRevealOps(N, 7, 0, 1e6, 1).revealed).toBe(1);
    expect(xrayRevealOps(N, 7, 0, 1e6, 1).edge).toBe(0);
  });

  it('soil: untouched ground comes back as exactly 1, a dip as its own light, and a crack as 0.22 of it', () => {
    // As the texture holds them: 128 of 255 is no change, 64 is half the light.
    expect(xraySoilOps(N, 128 / 255, 0, 1, 0, 1).rgb).toBeCloseTo(1, 12);
    expect(xraySoilOps(N, 64 / 255, 0, 1, 0, 1).rgb).toBeCloseTo(0.5, 12);
    expect(xraySoilOps(N, 128 / 255, 1, 1, 0, 1).rgb).toBeCloseTo(0.22, 12);
    expect(xraySoilOps(N, 0, 1, 1, 0, 1).rgb).toBeCloseTo(0.06, 12);
    expect(xraySoilOps(N, 1, 0, 1, 0, 1).rgb).toBeCloseTo(1.45, 12);
  });

  it('soil: a memory keeps 0.7 of the dip and half of each crack; the fade alone does not lift it, the sim dropping it does', () => {
    expect(xraySoilOps(N, 64 / 255, 0, 1, 1, 1).rgb).toBeCloseTo(1 - 0.5 * 0.7, 12);
    expect(xraySoilOps(N, 128 / 255, 1, 1, 1, 1).rgb).toBeCloseTo(1 - 0.78 * 0.5, 12);
    expect(xraySoilOps(N, 64 / 255, 0, 0.45, 0, 1).rgb).toBeCloseTo(0.5, 12);
    expect(xraySoilOps(N, 64 / 255, 0, 0.15, 0, 1).rgb).toBeCloseTo(0.75, 12);
    expect(xraySoilOps(N, 64 / 255, 0, 0, 0, 1).keep).toBe(0);
    expect(xraySoilOps(N, 64 / 255, 0, 1, 0, 0).keep).toBe(0);
    expect(xraySoilOps(N, 64 / 255, 0, 1, 0, 0.5).rgb).toBeCloseTo(0.75, 12);
  });

  // The camera at 45 degrees round and 30 up, as the game's (`camera.ts`).
  const MARK = {
    st: 1, d: 0, front: 1e4, edge: 0, kind: 1, x: 0, z: 0, open: 1, turn: 0, px: 0.001, amb: 1,
    camX: 0.6123724356957945, camY: 0.5, camZ: 0.6123724356957945, core: 1, soil: 100, deep: 20, spoil: 200, hot: 1000,
  };

  it('marks, the sweep: hot along the middle of the soil, only where the front is', () => {
    const sweep = { ...MARK, kind: 0, edge: 1 };
    expect(xrayMarksOps(N, sweep).a).toBeCloseTo(0.9, 12);
    expect(xrayMarksOps(N, sweep).rgb).toBeCloseTo(2400, 9);
    expect(xrayMarksOps(N, { ...sweep, x: 0.32 }).a).toBeCloseTo(0.9 * Math.exp(-1), 12);
    expect(xrayMarksOps(N, { ...sweep, edge: 0 }).keep).toBe(0);
  });

  it('marks, a shaft: dark in the middle by the depth the eye\'s own ray meets the wall at, a collar of earth round it', () => {
    // From the middle the ray meets the wall sqrt(0.17) / sin 60 along it, half that down, of 0.8 to full dark.
    const t = Math.sqrt(0.17) / 0.8660254037844386;
    const dep = (0.5 * t) / 0.8;
    const wall = (110 * (1 - dep) + 0.4 * dep) * (0.85 + Math.sin(dep * 9) * 0.15);
    const middle = xrayMarksOps(N, MARK);
    expect(middle.rgb).toBeCloseTo(wall, 9);
    expect(middle.a).toBeCloseTo(0.98, 12);
    // Past the lip, on +x: hr = 0.4 at turn 0. The collar is earth, and gone 0.26 out.
    const collar = xrayMarksOps(N, { ...MARK, x: 0.5 });
    expect(collar.rgb).toBeCloseTo((100 * 0.75 + 20 * 0.25) * 0.9, 9);
    expect(collar.a).toBeCloseTo(0.85 * (1 - smooth(0.4, 0.66, 0.5)), 9);
    expect(xrayMarksOps(N, { ...MARK, x: 0.72 }).keep).toBe(0);
    expect(xrayMarksOps(N, { ...MARK, amb: 0.4 }).rgb).toBeCloseTo(wall * 0.4, 9);
  });

  it('marks, a vent not dug through: trodden earth and no hole, and no spoil', () => {
    const shut = xrayMarksOps(N, { ...MARK, open: 0 });
    expect(shut.rgb).toBeCloseTo((100 * 0.75 + 20 * 0.25) * 0.9, 9);
    expect(shut.a).toBeCloseTo(0.85, 12);
    expect(xrayMarksOps(N, { ...MARK, kind: 2, open: 0, x: 1 }).keep).toBe(0);
  });

  it('marks, a clod: one of two earths, in the light it was made with; all of it goes when the sim drops the route', () => {
    const clod = { ...MARK, kind: 2, x: 0.8, z: 0 };
    expect(xrayMarksOps(N, clod).rgb).toBeCloseTo(160, 9);
    expect(xrayMarksOps(N, { ...clod, z: 0.7, amb: 0.5 }).rgb).toBeCloseTo((200 * 0.3 + 100 * 0.7) * 0.8 * 0.5, 9);
    expect(xrayMarksOps(N, clod).a).toBe(1);
    expect(xrayMarksOps(N, { ...clod, st: 0.45 }).a).toBe(1);
    for (const kind of [1, 2]) {
      expect(xrayMarksOps(N, { ...clod, kind, st: 0 }).keep, `kind ${kind}`).toBe(0);
      expect(xrayMarksOps(N, { ...clod, kind, d: 3, front: 2 }).keep, `kind ${kind}`).toBe(0);
    }
  });

  it('dot: a hot middle in a soft halo, in the hostile colour', () => {
    expect(xrayDotOps(N, 0, 0, 10)).toEqual({ rgb: 11.5, a: 0.92 });
    const out = xrayDotOps(N, 0.34, 0, 10);
    expect(out.rgb).toBeCloseTo(7.5, 12);
    expect(out.a).toBeCloseTo(0.6 * Math.exp(-1), 12);
  });

  const LIFE = { kind: 0, alpha: 1, lift: 0, x: 0, y: 0, amb: 1, fig: 10, core: 1, spoil: 100, dust: 50 };

  it('life, a dot: red at rest; when the soil lifts, the side away from the light goes dark and the side toward it does not', () => {
    expect(xrayLifeOps(N, LIFE).rgb).toBeCloseTo(11.5, 9);
    expect(xrayLifeOps(N, LIFE).a).toBeCloseTo(0.92, 12);
    // The square is 0.62 tile either way and its y runs toward -z. Away from the light is +x, -z.
    const away = { ...LIFE, x: 0.4, y: 0.4 };
    const toward = { ...LIFE, x: -0.4, y: -0.4 };
    expect(xrayLifeOps(N, away).a).toBeCloseTo(xrayLifeOps(N, toward).a, 12);
    const r = 0.4 * 0.62 * Math.SQRT2;
    const red = 0.6 * Math.exp(-((r / 0.34) ** 2));
    const dark = Math.exp(-((r / 0.28) ** 2)) * 0.55 * (1 - red);
    const lifted = xrayLifeOps(N, { ...away, lift: 1 });
    expect(lifted.a).toBeCloseTo(red + dark, 9);
    expect(lifted.rgb).toBeCloseTo((7.5 * red + 0.5 * dark) / (red + dark), 9);
    expect(xrayLifeOps(N, { ...toward, lift: 1 })).toEqual(xrayLifeOps(N, toward));
  });

  it('life, a pebble and a puff: a ball lit from the upper left, and dust that thins to its rim; both take the instance\'s alpha', () => {
    const pebble = { ...LIFE, kind: 1 };
    expect(xrayLifeOps(N, pebble).rgb).toBeCloseTo(100 * (0.45 + 0.5 * 0.9), 9);
    expect(xrayLifeOps(N, { ...pebble, x: -0.5, y: 0.5 }).rgb).toBeGreaterThan(xrayLifeOps(N, { ...pebble, x: 0.5, y: -0.5 }).rgb);
    expect(xrayLifeOps(N, { ...pebble, x: 1 }).keep).toBe(0);
    const puff = { ...LIFE, kind: 2, alpha: 0.2 };
    expect(xrayLifeOps(N, puff).a).toBeCloseTo(0.2, 12);
    expect(xrayLifeOps(N, { ...puff, x: 0.5 }).a).toBeCloseTo(0.2 * 0.5 ** 1.4, 12);
    expect(xrayLifeOps(N, { ...puff, amb: 0.4 }).rgb).toBeCloseTo(50 * (1 - 0.7 * 0.6), 9);
    expect(xrayLifeOps(N, { ...puff, x: 0.8, y: 0.8 }).keep).toBe(0);
    for (const kind of [0, 1, 2]) expect(xrayLifeOps(N, { ...LIFE, kind, alpha: 0 }).keep).toBe(0);
  });

  it('behind a roof: the same dot at 0.6', () => {
    expect(xrayBehindOps(N, 0, 0, 1, 10).a).toBeCloseTo(0.92 * 0.6, 12);
    expect(xrayBehindOps(N, 0, 0, 0.5, 10).a).toBeCloseTo(0.92 * 0.3, 12);
    expect(xrayBehindOps(N, 0.34 / 0.62, 0, 1, 10).a).toBeCloseTo(0.36 * Math.exp(-1), 12);
    expect(xrayBehindOps(N, 1, 1, 1, 10).keep).toBe(0);
  });

  it('beam: a gradient on position.y from hot (y 0) to rim (y 1), alpha uA * (0.35 + 0.65 y)', () => {
    expect(xrayBeamOps(N, 0, 100, 10, 0.8).rgb).toBe(100);
    expect(xrayBeamOps(N, 1, 100, 10, 0.8).rgb).toBe(10);
    expect(xrayBeamOps(N, 0, 100, 10, 0.8).a).toBeCloseTo(0.8 * 0.35, 12);
    expect(xrayBeamOps(N, 1, 100, 10, 0.8).a).toBeCloseTo(0.8, 12);
    expect(xrayBeamOps(N, 0.5, 100, 10, 1).rgb).toBeCloseTo(55, 12);
  });

  it('the legacy fragment text still carries the constants the maths reads (the two cannot drift)', async () => {
    const { meshes } = await adopted();
    const text = (k: XrayStyle): string => meshes[k].legacy.fragmentShader;
    const pins: Record<XrayStyle, string[]> = {
      soil: [
        'clamp(st / 0.3, 0.0, 1.0) * smoothstep(f + 0.4, f - 0.4, abs(s - o))', 'shownAt(vRoute, vS)', 'shown < 0.003', '1.0 + (baked.r * 1.9921875 - 1.0) * (1.0 - mem * 0.3)',
        'dip * (1.0 - baked.g * 0.78 * (1.0 - mem * 0.5))', 'mix(1.0, clamp(cracked, 0.06, 1.45), shown)',
        // GH-3299: the share where routes cross.
        '1.0 - smoothstep(0.955, 1.0, abs(u01))', 'smoothstep(-0.75, -0.7, min(s, len - s))', 'exp(-4.0 * u01 * u01) * shown * step(0.003, shown)',
        'weight(vOther.y, vOther.x, vPair.z, shownAt(vPair.x, vOther.x))', 'weight(vOther.w, vOther.z, vPair.w, shownAt(vPair.y, vOther.z))',
        'weight(vMap.z, vS, vMap.w, shown) + 0.000001', 'pow(own, mine / (mine + others))',
      ],
      marks: [
        'clamp(st / 0.3, 0.0, 1.0) * step(d, f)', 'vKind < 0.5', 'exp(-pow((f - d) * 2.2, 2.0)) * fl', 'edge * 0.9 * exp(-pow(vP.x / 0.32, 2.0))', 'uHot * (1.0 + 1.4 * edge)', 'vKind < 1.5',
        '0.4 + sin(an * 3.0 + turn) * 0.035 + sin(an * 7.0 + turn * 2.3) * 0.02', 'uPx * 1.265 + 0.001', '(1.0 - smoothstep(hr - px, hr + px, m)) * vEnd.x', '-uToCam.xz', 'm * m - 0.17',
        '(sqrt(max(qb * qb - qa * qc, 0.0)) - qb) / qa', 'clamp(uToCam.y * t / 0.8, 0.0, 1.0)', 'mix(uSoil * 1.1, uCore * 0.4, dep) * (0.85 + sin(an * 11.0 + dep * 9.0) * 0.15)',
        '1.0 - smoothstep(hr, hr + 0.26, m + sin(an * 5.0 + turn) * 0.04 + sin(an * 11.0) * 0.025)', 'mix(mix(uSoil, uDeep, 0.25) * 0.9, wall, hole) * uAmb',
        'max(collar * 0.85, hole * 0.98) * up', 'mix(uSpoil, uSoil, vP.y) * vP.x * uAmb', 'vEnd.x * up', 'a < 0.01',
      ],
      life: [
        '1.0 - smoothstep(0.02, 0.24, r)', 'exp(-pow(r / 0.34, 2.0))', 'uFig * mix(0.75, 1.15, core), max(core * 0.92, halo * 0.6)', 'vQ * vec2(0.62, -0.62)',
        'clamp((p.x - p.y) * 0.7071 * 7.0, 0.0, 1.0) * exp(-pow(length(p) / 0.28, 2.0)) * vLife.z * 0.55', 'red.a + shade * (1.0 - red.a)', 'mix(uCore * 0.5, red.rgb, red.a / max(a, 0.001))',
        'clamp(vQ.x * -0.5 + vQ.y * 0.6 + sqrt(max(1.0 - r * r, 0.0)) * 0.5, 0.0, 1.0)', 'uSpoil * (0.45 + face * 0.9) * uAmb', '1.0 - smoothstep(0.8, 1.0, r)',
        'uDust * mix(1.0, uAmb, 0.7)', 'pow(max(1.0 - r, 0.0), 1.4)', 'a *= vLife.y', 'a < 0.005',
      ],
      dots: ['vQ * vec2(0.62, -0.62)', 'red.a * vAlpha * 0.6', 'a < 0.005', '1.0 - smoothstep(0.02, 0.24, r)'],
      beam: ['mix(uHot, uRim, vY)', 'uA * (0.35 + 0.65 * vY)'],
    };
    for (const k of STYLES) for (const piece of pins[k]) expect(text(k), `${k}: ${piece}`).toContain(piece);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The harness: the REAL x-ray, its meshes adopted by the REAL factory.

function route(len: number): { points: [number, number][]; length: number } {
  const points: [number, number][] = [];
  for (let d = 0; d <= len + 1e-9; d += XRAY_STEP) points.push([d + 0.5, 0.5]);
  return { points, length: len };
}

async function kitOf(): Promise<Parameters<typeof adoptMaterials>[1]> {
  const W = await import('three/webgpu');
  const TSL = await import('three/tsl');
  return {
    ...NULL_P3_SLOTS,
    ground: null,
    foliage: null,
    ring: null,
    xray: (l: THREE.ShaderMaterial) => createNodeXrayMaterial({ W, TSL: TSL as never, maths: MATERIAL_MATHS.xray }, l, XRAY_STYLE_BY_NAME[l.name]),
  };
}

type Pair = { legacy: THREE.ShaderMaterial; mesh: THREE.Mesh };

async function adopted() {
  const xray = new TunnelXray(COLORS);
  xray.build([route(10)], () => 0);
  const kids = xray.group.children as THREE.Mesh[];
  const meshes = Object.fromEntries(
    STYLES.map((k) => {
      const mesh = kids.find((m) => (m.material as THREE.Material).name === `rl-xray-${k}`) as THREE.Mesh;
      return [k, { mesh, legacy: mesh.material as THREE.ShaderMaterial }];
    })
  ) as Record<XrayStyle, Pair>;
  expect(adoptMaterials(xray.group, await kitOf(), createTwinCache())).toBe(5);
  const twin = (k: XrayStyle): THREE.Material => meshes[k].mesh.material as THREE.Material;
  const bound = (k: XrayStyle): XrayTwinBound => twin(k).userData[XRAY_BOUND_KEY] as XrayTwinBound;
  return { xray, meshes, twin, bound };
}

type Updatable = { update(): void; value: unknown; array?: unknown };
const tick = (n: unknown): void => (n as Updatable).update();

// ---------------------------------------------------------------------------------------------------------------------------------
// G2: the route arrays are the clock's own.

describe('G2: the route arrays are bound by reference to XrayRouteClock', () => {
  const READS = { soil: ['uStrength', 'uOrigin', 'uFront', 'uMem'], marks: ['uStrength', 'uOrigin', 'uFront', 'uFlash'] } as const;

  it('each array node reads the clock\'s own Float32Array, and a write for route 3 reaches the buffer after one update', async () => {
    const { xray, meshes, bound } = await adopted();
    const c = xray.clock;
    const own = { uStrength: c.strength, uOrigin: c.origin, uFront: c.front, uFlash: c.flash, uMem: c.remembered };
    for (const style of ['soil', 'marks'] as const) {
      // The graph must be built before the buffer exists.
      await compileMesh(meshes[style].mesh);
      READS[style].forEach((key, i) => {
        const node = bound(style)[key] as unknown as Updatable;
        expect(node.array, `${style} ${key} is a copy, not the clock's array`).toBe(own[key]);
        for (const v of [0.25 + i, 0.9]) {
          own[key][3] = v;
          tick(node);
          // A float array is packed one element to a vec4 slot: route 3 is at 12.
          expect((node.value as Float32Array)[12], `${style} ${key}[3]`).toBeCloseTo(v, 6);
        }
      });
    }
  });

  it('the program indexes them by the vertex\'s route: buffer[int(aRoute + 0.5)]', async () => {
    const { meshes } = await adopted();
    for (const style of ['soil', 'marks'] as const) {
      const { glsl, vertex } = await compileMesh(meshes[style].mesh);
      const route = /(nodeVarying\d+) = aRoute;/.exec(vertex);
      expect(route, 'aRoute never reaches a varying').not.toBeNull();
      const r = (route as RegExpExecArray)[1];
      const reads = new Set([...glsl.matchAll(new RegExp(`(buffer\\d+)\\[ int\\( \\( ${r} \\+ 0\\.5 \\) \\) \\]\\.x`, 'g'))].map((m) => m[1]));
      expect(reads.size, style).toBe(4);
      expect([...glsl.matchAll(/vec4 buffer\d+\[16\];/g)]).toHaveLength(4);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// G3: the sim clock, the zoom.

describe('G3: numbers follow the legacy record; no frame clock reaches a graph', () => {
  it('no program carries a frame-clock term', async () => {
    const { meshes } = await adopted();
    for (const k of STYLES) {
      const { glsl, vertex } = await compileMesh(meshes[k].mesh);
      expect(glsl + vertex, k).not.toMatch(/\btime\b|\bdeltaTime\b|\bframeId\b/);
    }
  });

  it('the beam alpha uA follows the legacy record', async () => {
    const { xray, bound } = await adopted();
    xray.discover(0, 0, { x: 3, y: 2, liftY: 2 });
    xray.clock.setRoute(0, 2, true, 0);
    const a = bound('beam').uA as unknown as Updatable;
    for (const t of [0.3, 1.1]) {
      xray.update(t, []);
      tick(a);
      expect(a.value).toBeCloseTo(xray.clock.beamAlpha(t), 9);
      expect(a.value as number).toBeGreaterThan(0.05);
    }
  });

  it('the zoom reaches the shaft\'s edge: uPx is 1 / 45.25 of a tile at zoom 1', async () => {
    const { xray, bound } = await adopted();
    for (const [zoom, want] of [[1, 0.0220971], [2.5, 0.0088388], [0.35, 0.0631345]] as const) {
      xray.update(1, [], zoom);
      const n = bound('marks').uPx as unknown as Updatable;
      tick(n);
      expect(n.value as number, `at ${zoom}`).toBeCloseTo(want, 6);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// G4: the WebGPU pipeline descriptor, built by three's own `WebGPUPipelineUtils` against a recording device.

interface DepthStencil {
  depthCompare?: string;
  depthWriteEnabled?: boolean;
  stencilFront?: { compare?: string; failOp?: string; depthFailOp?: string; passOp?: string };
  stencilReadMask?: number;
}

function pipelineOf(material: THREE.Material, mesh: THREE.Mesh): { depthStencil: DepthStencil; cullMode: string; frontFace: string; blend: unknown } {
  let captured: { depthStencil: DepthStencil; cullMode: string; frontFace: string; blend: unknown } | null = null;
  const backend = {
    device: {
      createPipelineLayout: () => ({}),
      pushErrorScope: () => {},
      popErrorScope: () => Promise.resolve(null),
      createRenderPipeline: (d: { depthStencil: DepthStencil; primitive: { cullMode: string; frontFace: string }; fragment: { targets: Array<{ blend?: unknown }> } }) => {
        captured = {
          depthStencil: structuredClone(d.depthStencil),
          cullMode: d.primitive.cullMode,
          frontFace: d.primitive.frontFace,
          blend: structuredClone(d.fragment.targets[0].blend),
        };
        return {};
      },
    },
    get: () => ({ module: {} }),
    utils: {
      getSampleCountRenderContext: () => 1,
      getCurrentColorFormat: () => 'rgba16float',
      getCurrentDepthStencilFormat: () => 'depth24plus-stencil8',
      getPrimitiveTopology: () => 'triangle-list',
    },
    attributeUtils: { createShaderVertexBuffers: () => [] },
    parameters: { reversedDepthBuffer: false },
    compatibilityMode: false,
  };
  const renderObject = {
    object: mesh,
    material,
    geometry: mesh.geometry,
    pipeline: { vertexProgram: {}, fragmentProgram: {} },
    getBindings: () => [],
    // The node scene pass: depth and stencil (`post-chain.node.ts`, depth24plus-stencil8).
    context: { textures: null, depth: true, stencil: true, mrt: null },
  };
  const Utils = WebGPUPipelineUtilsUntyped as new (b: unknown) => { createRenderPipeline(ro: unknown, promises: null): void };
  new Utils(backend).createRenderPipeline(renderObject, null);
  if (captured === null) throw new Error('no pipeline was created');
  return captured;
}

describe('G4: the node pipelines carry the x-ray\'s mechanism', () => {
  it('soil, marks and life lie on the ground; the dots draw only behind something; none writes depth, and none paints over a unit', async () => {
    const { meshes, twin } = await adopted();
    for (const k of ['soil', 'marks', 'life', 'dots'] as const) {
      expect(twin(k).name).toBe(`rl-node-material-xray-${k}`);
      expect(twin(k)).not.toBe(meshes[k].legacy);
      const p = pipelineOf(twin(k), meshes[k].mesh);
      expect(p.depthStencil.depthCompare, `${k} depth`).toBe(k === 'dots' ? 'greater' : 'less-equal');
      expect(p.depthStencil.depthWriteEnabled, `${k} depth write`).toBe(false);
      expect(p.depthStencil.stencilFront, `${k} stencil`).toEqual({ compare: 'not-equal', failOp: 'keep', depthFailOp: 'keep', passOp: 'keep' });
      expect(p.depthStencil.stencilReadMask, `${k} stencil mask`).toBe(0xff);
      expect(twin(k).stencilRef, `${k} stencil ref`).toBe(SILHOUETTE_STENCIL_REF);
      expect(p.frontFace, k).toBe('ccw');
      // Pulled toward the eye, so the ground they lie on never wins; the life over the marks over the soil.
      expect(twin(k).polygonOffset, k).toBe(k !== 'dots');
    }
    const pull = (['soil', 'marks', 'life'] as const).map((k) => twin(k).polygonOffsetUnits);
    expect(pull).toEqual([-8, -12, -14]);
  });

  it('the soil multiplies the ground and leaves the target\'s alpha; the others blend over it', async () => {
    const { meshes, twin } = await adopted();
    expect(pipelineOf(twin('soil'), meshes.soil.mesh).blend).toEqual({
      color: { srcFactor: 'dst', dstFactor: 'zero', operation: 'add' },
      alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
    });
    for (const k of ['marks', 'life', 'dots', 'beam'] as const) {
      expect((pipelineOf(twin(k), meshes[k].mesh).blend as { color: { dstFactor: string } }).color.dstFactor, k).toBe('one-minus-src-alpha');
    }
  });

  it('the beam is over everything', async () => {
    const { meshes, twin } = await adopted();
    const b = pipelineOf(twin('beam'), meshes.beam.mesh);
    expect(b.depthStencil.depthCompare).toBe('always');
    expect(b.depthStencil.depthWriteEnabled).toBe(false);
    expect(b.depthStencil.stencilFront?.compare ?? 'always').toBe('always');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// R12: every other input, one gate each; the writers; the seam.

describe('R12: each attribute, uniform and legacy field is wired', () => {
  const ATTRS: Record<XrayStyle, string[]> = { soil: ['aS', 'aRoute', 'aMap', 'aPair', 'aOther'], marks: ['aS', 'aRoute', 'aKind', 'aP', 'aEnd'], life: ['aLife'], dots: ['aAlpha'], beam: [] };
  const UNIFORMS: Record<XrayStyle, (keyof XrayTwinBound)[]> = {
    soil: [], marks: ['uCore', 'uSoil', 'uDeep', 'uSpoil', 'uHot', 'uToCam', 'uPx', 'uAmb'], life: ['uFig', 'uCore', 'uSpoil', 'uDust', 'uAmb'], dots: ['uFig'], beam: ['uRim', 'uHot', 'uA'],
  };

  it('every attribute reaches a varying, every uniform is read, and all but the beam can discard', async () => {
    const { meshes, bound } = await adopted();
    for (const k of STYLES) {
      const { vertex, glsl, used } = await compileMesh(meshes[k].mesh);
      for (const a of ATTRS[k]) expect(vertex, `${k}: ${a} never reaches a varying`).toMatch(new RegExp(`nodeVarying\\d+ = ${a};`));
      const nodes = UNIFORMS[k].map((u) => bound(k)[u]);
      UNIFORMS[k].forEach((u, i) => expect(used.has(nodes[i] as never), `${k}: ${u} is bound but the graph never reads it`).toBe(true));
      expect(new Set(nodes).size).toBe(nodes.length);
      expect(glsl.includes('discard;'), k).toBe(k !== 'beam');
    }
  });

  it('the vectors are the legacy ones BY REFERENCE, and the soil\'s texture is the one object `build` repaints', async () => {
    const { xray, meshes, bound } = await adopted();
    for (const k of ['marks', 'life', 'dots', 'beam'] as const) {
      for (const u of UNIFORMS[k]) {
        const l = meshes[k].legacy.uniforms[u].value;
        if (l instanceof THREE.Vector3) expect((bound(k)[u] as unknown as Updatable).value, `${k} ${u}`).toBe(l);
      }
    }
    const map = bound('soil').uMap as unknown as Updatable;
    const tex = meshes.soil.legacy.uniforms.uMap.value as THREE.Texture;
    expect(map.value).toBe(tex);
    const version = tex.version;
    xray.build([route(14)], () => 0);
    expect(map.value).toBe(tex);
    expect(tex.version).toBeGreaterThan(version);
  });

  it('soil: light is the texture\'s first channel and cracks its second, at aMap', async () => {
    const { meshes } = await adopted();
    const { glsl, vertex } = await compileMesh(meshes.soil.mesh);
    const uv = (/(nodeVarying\d+) = aMap;/.exec(vertex) as RegExpExecArray)[1];
    const read = /(nodeVar\d+) = texture\( nodeUniform\d+, nodeVar\d+ \)\.xy;/.exec(glsl);
    expect(read, 'the texture is not read').not.toBeNull();
    expect(glsl).toContain(`vec3( vec2( ${uv}.x, ${uv}.y ), 1.0 ) ).xy;`);
    const v = (read as RegExpExecArray)[1];
    expect(glsl).toContain(`${v}.x * 1.9921875`);
    expect(glsl).toContain(`${v}.y * 0.78`);
  });

  // GH-3299: the soil's texture is mipmapped, and a read inside a branch has no derivatives to pick the level by.
  it('soil: the one branch is the discard, so the texture is read outside any', async () => {
    const { meshes } = await adopted();
    const { glsl } = await compileMesh(meshes.soil.mesh);
    const main = glsl.slice(glsl.indexOf('void main()'));
    const reads = main.split('\n').filter((line) => line.includes('texture( '));
    expect(reads).toHaveLength(1);
    expect(reads[0]).toMatch(/^\tnodeVar\d+ = texture\( /);
  });

  it('life and dots: the instance places the square, and its own corners reach the fragment', async () => {
    const { meshes } = await adopted();
    for (const k of ['life', 'dots'] as const) {
      const { vertex, glsl } = await compileMesh(meshes[k].mesh);
      expect(vertex, k).toMatch(/positionLocal = \( (nodeVar\d+|buffer\d+\[ uint\( gl_InstanceID \) \]) \* vec4\( positionLocal, 1\.0 \) \)\.xyz;/);
      const q = /(\w+) = position;/.exec(vertex);
      expect(q, `${k}: the corners never reach a varying`).not.toBeNull();
      expect(glsl, k).toMatch(/\.x \* 0\.62/);
      expect(glsl, k).toMatch(/\.y \* -0\.62|\.y \* \( - 0\.62 \)/);
    }
  });

  it('beam: hot at the finder (y 0), pale at the route (y 1)', async () => {
    const { meshes, bound } = await adopted();
    const { glsl, names } = await compileMesh(meshes.beam.mesh);
    const b = bound('beam');
    expect(glsl).toMatch(new RegExp(`mix\\( ${names.get(b.uHot as never)}, ${names.get(b.uRim as never)}, \\w+\\.y \\)`));
  });

  it('the factory refuses a legacy material that lacks the uniform its style reads, and names the style', async () => {
    const W = await import('three/webgpu');
    const TSL = await import('three/tsl');
    const deps = { W, TSL: TSL as never, maths: MATERIAL_MATHS.xray };
    for (const k of STYLES) expect(() => createNodeXrayMaterial(deps, new THREE.ShaderMaterial({ uniforms: {} }), k), k).toThrow(new RegExp(k));
  });
});

describe('the writers act on the LEGACY record the twin reads, and on the mesh', () => {
  it('after adoption mesh.material is the twin, and legacyMaterialOf(mesh) is the record TunnelXray.update writes', async () => {
    const { xray, meshes, twin } = await adopted();
    for (const k of STYLES) {
      expect(twin(k)).not.toBe(meshes[k].legacy);
      expect(legacyMaterialOf(meshes[k].mesh as THREE.Mesh & { material: THREE.ShaderMaterial })).toBe(meshes[k].legacy);
    }
    xray.update(3.25, [], 2);
    expect(meshes.marks.legacy.uniforms.uPx.value).toBeCloseTo(0.01104854, 7);
  });

  it('the visibility writers act on the MESHES: hidden by the debug layer and shown by update, with the twin\'s own flag left alone', async () => {
    const { xray, meshes, twin } = await adopted();
    xray.discover(0, 0, null);
    for (let t = 0; t <= 2; t += 0.1) {
      xray.clock.setRoute(0, 2, true, t);
      xray.update(t, [[0, 5]]);
    }
    const lit = ['soil', 'marks', 'life', 'dots'] as const;
    for (const k of lit) expect(meshes[k].mesh.visible, `${k} shown`).toBe(true);
    expect(xray.setDebugHidden(true)).toBe(5);
    xray.update(2.1, [[0, 5]]);
    for (const k of STYLES) {
      expect(meshes[k].mesh.visible, `${k} hidden by the layer`).toBe(false);
      // The writer never touched the material: the twin stays visible for the mirror to carry, and the legacy record too.
      expect(twin(k).visible, `${k} twin`).toBe(true);
      expect(meshes[k].legacy.visible, `${k} legacy`).toBe(true);
    }
    xray.setDebugHidden(false);
    xray.update(2.2, [[0, 5]]);
    for (const k of lit) expect(meshes[k].mesh.visible, `${k} shown again`).toBe(true);
  });
});

describe('the seam: names, slots, census', () => {
  it('the five legacy materials are named rl-xray-*, on the xray slot, and listed as ported', () => {
    const xray = new TunnelXray(COLORS);
    xray.build([route(10)], () => 0);
    const mats = (xray.group.children as THREE.Mesh[]).map((m) => m.material as THREE.ShaderMaterial);
    expect(mats.map((m) => m.name).sort()).toEqual(STYLES.map((k) => `rl-xray-${k}`).sort());
    for (const m of mats) {
      expect(legacyTwinSlot(m), m.name).toBe('xray');
      expect(PORTED_MATERIAL_KEYS.has(m.name), m.name).toBe(true);
      expect(XRAY_STYLE_BY_NAME[m.name], m.name).toBeDefined();
    }
  });

  it('an adopted x-ray leaves the node census nothing to hide; an unadopted one names all five', async () => {
    const plain = new TunnelXray(COLORS);
    plain.build([route(10)], () => 0);
    const scene = new THREE.Scene();
    scene.add(plain.group);
    expect(censusUnported(scene).map((h) => h.key).sort()).toEqual(STYLES.map((k) => `rl-xray-${k}`).sort());
    expect(censusUnported(scene, { portedKeys: PORTED_MATERIAL_KEYS })).toEqual([]);
    const s2 = new THREE.Scene();
    s2.add((await adopted()).xray.group);
    expect(censusUnported(s2)).toEqual([]);
  });

  it('a rebuilt route set adopts onto the same twin: the legacy material is reused, so the twin cache hits', async () => {
    const xray = new TunnelXray(COLORS);
    const kit = await kitOf();
    const cache = createTwinCache();
    const soilOf = (): THREE.Mesh => (xray.group.children as THREE.Mesh[]).find((m) => m.geometry.getAttribute('aMap') !== undefined) as THREE.Mesh;
    xray.build([route(10)], () => 0);
    adoptMaterials(xray.group, kit, cache);
    const first = soilOf();
    const twin = first.material;
    xray.build([route(10), route(6)], () => 0);
    const second = soilOf();
    expect(second).not.toBe(first);
    // The new mesh holds the legacy material until adoption, then the very same twin.
    expect((second.material as THREE.Material).name).toBe('rl-xray-soil');
    adoptMaterials(xray.group, kit, cache);
    expect(second.material).toBe(twin);
  });
});
