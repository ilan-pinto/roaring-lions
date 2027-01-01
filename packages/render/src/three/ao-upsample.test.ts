/**
 * GH-3437: the depth weight of the AO upsample, run from the shader's own GLSL.
 *
 * `twin()` transpiles the scalar subset `AO_UPSAMPLE_GLSL` is written in, so what is asserted here is the text the composite
 * compiles and not a second copy of the maths. Every depth and tolerance in the two-surface cases is a literal; the camera cases
 * take their depths from the game's own dimetric camera by casting a ray to a plane, never from the code under test.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { AO_UPSAMPLE_GLSL, aoDepthPerUv, aoDepthTolerance, aoDepthWeightOps, aoTapWeightOps, aoUpsampleOps } from './ao-upsample';
import { NUMBER_OPS as O } from './fog-ops';
import { dimetricCamera } from './camera';

interface GlslTwin {
  rlAoDepthWeight(pixelDepth: number, tapDepth: number, tolerance: number): number;
  rlAoTapWeight(
    pixelDepth: number, tapDepth: number, tolerance: number,
    dx: number, dy: number, nx: number, ny: number, nz: number
  ): number;
  rlAoUpsample(
    plain: number, fx: number, fy: number,
    a00: number, a10: number, a01: number, a11: number,
    w00: number, w10: number, w01: number, w11: number
  ): number;
}

function twin(): GlslTwin {
  const body = AO_UPSAMPLE_GLSL
    .replace(/^float (\w+)\(([^)]*)\) \{/gm, (_m, name: string, params: string) => `function ${name}(${params.replace(/\bfloat\s+/g, '')}) {`)
    .replace(/^(\s*)float (\w+) =/gm, '$1let $2 =');
  const make = new Function('abs', 'min', 'max', 'clamp', `${body}\nreturn { rlAoDepthWeight, rlAoTapWeight, rlAoUpsample };`) as (
    ...a: unknown[]
  ) => GlslTwin;
  return make(Math.abs, Math.min, Math.max, (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x)));
}

/** The four taps of one upsample, in the order the shader takes them: (0,0), (1,0), (0,1), (1,1). */
type Taps = [number, number, number, number];

/** What the composite computes for one pixel: weigh each tap by depth, then upsample. `plain` is the hardware bilinear value. */
function upsample(pixelDepth: number, tapDepths: Taps, tapAo: Taps, f: [number, number], tolerance: number, plain: number): number {
  const t = twin();
  const w = tapDepths.map((d) => t.rlAoDepthWeight(pixelDepth, d, tolerance)) as Taps;
  return t.rlAoUpsample(plain, f[0], f[1], ...tapAo, ...w);
}

const bilinear = (ao: Taps, [fx, fy]: [number, number]): number =>
  ao[0] * (1 - fx) * (1 - fy) + ao[1] * fx * (1 - fy) + ao[2] * (1 - fx) * fy + ao[3] * fx * fy;

describe('rlAoDepthWeight', () => {
  const tol = 0.001;
  it('is full within the tolerance, half at one and a half, and nothing from twice on, either side', () => {
    const t = twin();
    for (const sign of [1, -1]) {
      expect(t.rlAoDepthWeight(0.4, 0.4 + sign * 0, tol)).toBe(1);
      expect(t.rlAoDepthWeight(0.4, 0.4 + sign * 0.0009, tol)).toBe(1);
      expect(t.rlAoDepthWeight(0.4, 0.4 + sign * 0.0015, tol)).toBeCloseTo(0.5, 6);
      expect(t.rlAoDepthWeight(0.4, 0.4 + sign * 0.002, tol)).toBeCloseTo(0, 6);
      expect(t.rlAoDepthWeight(0.4, 0.4 + sign * 0.05, tol)).toBe(0);
    }
  });
});

describe('rlAoUpsample: a light edge above shaded ground', () => {
  // A thing at depth 0.40 over ground at 0.45. The ground is occluded (0.5), the thing is not (0.95).
  const near = 0.4;
  const far = 0.45;
  const tol = 0.001;

  it('gives a pixel on a thin edge no shade when every tap missed it (the dark dot)', () => {
    for (const fx of [0.125, 0.375, 0.625, 0.875]) {
      for (const fy of [0.125, 0.375, 0.625, 0.875]) {
        const ao: Taps = [0.5, 0.55, 0.5, 0.45];
        expect(upsample(near, [far, far, far, far], ao, [fx, fy], tol, bilinear(ao, [fx, fy]))).toBeGreaterThan(0.999);
      }
    }
  });

  it('takes the thing\'s taps for the thing and the ground\'s for the ground, across one edge', () => {
    // Left column on the thing, right column on the ground.
    const depths: Taps = [near, far, near, far];
    const ao: Taps = [0.95, 0.5, 0.95, 0.5];
    for (const fx of [0.125, 0.875]) {
      const plain = bilinear(ao, [fx, 0.375]);
      expect(upsample(near, depths, ao, [fx, 0.375], tol, plain)).toBeCloseTo(0.95, 2);
      expect(upsample(far, depths, ao, [fx, 0.375], tol, plain)).toBeCloseTo(0.5, 2);
    }
  });

  it('reaches a matching tap even when it is the far corner of the four', () => {
    const ao: Taps = [0.5, 0.5, 0.5, 0.95];
    expect(upsample(near, [far, far, far, near], ao, [0.125, 0.125], tol, bilinear(ao, [0.125, 0.125]))).toBeCloseTo(0.95, 1);
  });

  it('where all four agree it is the hardware value untouched, to the bit', () => {
    // `plain` is deliberately not the bilinear of the taps: only the pass-through can return it.
    expect(upsample(near, [near, near, near, near], [0.2, 0.4, 0.6, 0.8], [0.375, 0.625], tol, 0.123)).toBe(0.123);
  });
});

describe('aoDepthTolerance, on the game camera', () => {
  // 1440 x 900 CSS at DPR 2: the drawing buffer is 2880 x 1800 and the quarter-size AO 720 x 450.
  const VIEW = { width: 1440, height: 900 };
  const LOW = { width: 720, height: 450 };
  const camera = (zoom: number): THREE.OrthographicCamera => dimetricCamera({ x: 24, y: 24, zoom }, VIEW);

  /** The depth-buffer value of the plane `y = height` under a point of the frame (0..1 from the bottom left). */
  function depthAt(cam: THREE.OrthographicCamera, u: number, v: number, height: number): number {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(u * 2 - 1, v * 2 - 1), cam);
    const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -height), new THREE.Vector3());
    if (!hit) throw new Error('the ray missed the plane');
    return (hit.project(cam).z + 1) / 2;
  }

  // The frame sways foliage and moves running gear in its vertex shaders; the AO's G-buffer draws them still. A surface that has
  // moved a twentieth of a tile off its own AO must still match, or zoomed in the shade is taken off every crown.
  it.each([1, 2.5, 6])('at zoom %s keeps a surface the wind moved 0.05 of a tile off where the AO drew it', (zoom) => {
    const tol = aoDepthTolerance(camera(zoom), LOW.height);
    for (const sign of [1, -1]) expect(twin().rlAoDepthWeight(0.4, 0.4 + (sign * 0.05) / 299, tol)).toBe(1);
  });

  it('is two AO texels of the world, in depth units, and never under 0.09 of a tile', () => {
    // Frustum height 900 / (32 * sqrt 2) * 2 * sin 30 = 19.887 world at zoom 1, so 26.516 at 0.75; a low texel there is
    // 26.516 / 450 = 0.05892; two are 0.11785; over far - near = 299 that is 0.000394.
    expect(aoDepthTolerance(camera(0.75), LOW.height)).toBeCloseTo(0.000394, 6);
    // At zoom 2 two texels are 0.04419 world: below the floor, 0.09 world over 299.
    expect(aoDepthTolerance(camera(2), LOW.height)).toBeCloseTo(0.000301, 6);
  });

  it('is zero for a perspective camera, which keeps the plain upsample', () => {
    expect(aoDepthTolerance(new THREE.PerspectiveCamera(), LOW.height)).toBe(0);
  });

  it.each([0.75, 1, 2.5, 6])('at zoom %s keeps all four taps on flat ground, the steepest common surface', (zoom) => {
    const cam = camera(zoom);
    const tol = aoDepthTolerance(cam, LOW.height);
    const t = twin();
    // Full-size pixel (1440, 900) and the four low texel centres around it.
    const pixel = { u: 1440.5 / 2880, v: 900.5 / 1800 };
    const x = pixel.u * LOW.width - 0.5;
    const y = pixel.v * LOW.height - 0.5;
    const here = depthAt(cam, pixel.u, pixel.v, 0);
    for (const i of [0, 1]) {
      for (const j of [0, 1]) {
        const tap = depthAt(cam, (Math.floor(x) + i + 0.5) / LOW.width, (Math.floor(y) + j + 0.5) / LOW.height, 0);
        expect(t.rlAoDepthWeight(here, tap, tol), `tap ${i},${j}`).toBe(1);
      }
    }
  });

  it.each([0.75, 1, 2.5, 6])('at zoom %s rejects ground seen past a gun barrel 0.3 of a tile up', (zoom) => {
    const cam = camera(zoom);
    const tol = aoDepthTolerance(cam, LOW.height);
    const barrel = depthAt(cam, 0.5, 0.5, 0.3);
    const ground = depthAt(cam, 0.5, 0.5, 0);
    expect(twin().rlAoDepthWeight(barrel, ground, tol)).toBe(0);
  });
});

// One surface much steeper than the ground (a tree facet or a hull side seen nearly edge-on): its own depth runs faster across the
// four taps than the tolerance, and a weight that reads depth alone paints a grid of unshaded pixels over it.
describe('a face seen nearly edge-on keeps all four taps of its own surface', () => {
  const VIEW = { width: 1440, height: 900 };
  const LOW = { width: 720, height: 450 };
  /** View-space normals: the face turned `degrees` away from the camera, sideways and upward, both ways. */
  const faces = (degrees: number): THREE.Vector3[] => {
    const s = Math.sin((degrees * Math.PI) / 180);
    const c = Math.cos((degrees * Math.PI) / 180);
    return [new THREE.Vector3(s, 0, c), new THREE.Vector3(-s, 0, c), new THREE.Vector3(0, s, c), new THREE.Vector3(0, -s, c)];
  };

  it.each([1, 2.5, 6])('at zoom %s', (zoom) => {
    const cam = dimetricCamera({ x: 24, y: 24, zoom }, VIEW);
    cam.updateMatrixWorld();
    const tol = aoDepthTolerance(cam, LOW.height);
    const t = twin();
    const ray = new THREE.Raycaster();
    for (const view of faces(82)) {
      const normal = view.clone().transformDirection(cam.matrixWorld);
      const at = (u: number, v: number): number => {
        ray.setFromCamera(new THREE.Vector2(u * 2 - 1, v * 2 - 1), cam);
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, new THREE.Vector3(24, 0, 24));
        const hit = ray.ray.intersectPlane(plane, new THREE.Vector3());
        if (!hit) throw new Error('the ray missed the face');
        return (hit.project(cam).z + 1) / 2;
      };
      const pixel = { u: 1440.5 / 2880, v: 900.5 / 1800 };
      const x = Math.floor(pixel.u * LOW.width - 0.5);
      const y = Math.floor(pixel.v * LOW.height - 0.5);
      for (const i of [0, 1]) {
        for (const j of [0, 1]) {
          const tap = { u: (x + i + 0.5) / LOW.width, v: (y + j + 0.5) / LOW.height };
          const per = aoDepthPerUv(cam, new THREE.Vector2());
          const weight = t.rlAoTapWeight(
            at(pixel.u, pixel.v), at(tap.u, tap.v), tol,
            (pixel.u - tap.u) * per.x, (pixel.v - tap.v) * per.y, view.x, view.y, view.z
          );
          expect(weight, `${view.x},${view.y} tap ${i},${j}`).toBe(1);
        }
      }
    }
  });
});

describe('the surface test still refuses what stands clear of the tap\'s surface', () => {
  const VIEW = { width: 1440, height: 900 };
  it.each([0.75, 1, 2.5, 6])('at zoom %s, a barrel 0.3 of a tile over ground, every offset of the four taps', (zoom) => {
    const cam = dimetricCamera({ x: 24, y: 24, zoom }, VIEW);
    cam.updateMatrixWorld();
    const tol = aoDepthTolerance(cam, 450);
    const per = aoDepthPerUv(cam, new THREE.Vector2());
    const up = new THREE.Vector3(0, 1, 0).transformDirection(cam.matrixWorldInverse);
    const ray = new THREE.Raycaster();
    const depthAt = (u: number, v: number, height: number): number => {
      ray.setFromCamera(new THREE.Vector2(u * 2 - 1, v * 2 - 1), cam);
      const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -height), new THREE.Vector3());
      if (!hit) throw new Error('the ray missed the plane');
      return (hit.project(cam).z + 1) / 2;
    };
    for (const du of [-1, -0.5, 0, 0.5, 1]) {
      for (const dv of [-1, -0.5, 0, 0.5, 1]) {
        const tap = { u: 0.5 + du / 720, v: 0.5 + dv / 450 };
        const weight = twin().rlAoTapWeight(
          depthAt(0.5, 0.5, 0.3), depthAt(tap.u, tap.v, 0), tol,
          (0.5 - tap.u) * per.x, (0.5 - tap.v) * per.y, up.x, up.y, up.z
        );
        expect(weight, `offset ${du},${dv}`).toBe(0);
      }
    }
  });

  it('has no depth per UV for a perspective camera', () => {
    expect(aoDepthPerUv(new THREE.PerspectiveCamera(), new THREE.Vector2(1, 1)).toArray()).toEqual([0, 0]);
  });
});


// The node twin builds its composite from these (`post-chain.node.ts`), so they are held to the shader's own text.
describe('the Ops copy of the upsample maths (the node twin)', () => {
  const tol = 0.001;
  it('weighs a depth, a surface and the four taps as written', () => {
    expect(aoDepthWeightOps(O, 0.4, 0.4009, tol)).toBe(1);
    expect(aoDepthWeightOps(O, 0.4, 0.4015, tol)).toBeCloseTo(0.5, 6);
    expect(aoDepthWeightOps(O, 0.4, 0.45, tol)).toBe(0);
    // A face running 0.003 of depth between the tap and the pixel, seen nearly edge-on: the pixel is on its plane.
    expect(aoTapWeightOps(O, 0.403, 0.4, tol, 0.0031, 0, 0.7, 0, 0.7233)).toBe(1);
    expect(aoTapWeightOps(O, 0.4, 0.45, tol, 0, 0, 0, 0, 1)).toBe(0);
    // All four taps match: the plain read, untouched. None match: no shade.
    expect(aoUpsampleOps(O, 0.7, 0.25, 0.75, [0.1, 0.2, 0.3, 0.4], [1, 1, 1, 1])).toBe(0.7);
    expect(aoUpsampleOps(O, 0.7, 0.25, 0.75, [0.1, 0.2, 0.3, 0.4], [0, 0, 0, 0])).toBe(1);
    // One tap matches: its value.
    expect(aoUpsampleOps(O, 0.7, 0.5, 0.5, [0.1, 0.2, 0.3, 0.4], [0, 1, 0, 0])).toBeCloseTo(0.2, 2);
  });

  it('agrees with the GLSL text over a grid of depths, offsets, normals and weights', () => {
    const g = twin();
    let checked = 0;
    for (const dp of [0.4, 0.4008, 0.4015, 0.403, 0.45]) {
      for (const [dx, dy] of [[0, 0], [0.0031, 0], [0, -0.0022], [0.001, 0.0015]]) {
        for (const [nx, ny, nz] of [[0, 0, 1], [0.7, 0, 0.7233], [0, -0.99, 0.14], [0.5, 0.5, 0.7071]]) {
          const want = g.rlAoTapWeight(dp, 0.4, tol, dx, dy, nx, ny, nz);
          expect(aoTapWeightOps(O, dp, 0.4, tol, dx, dy, nx, ny, nz)).toBeCloseTo(want, 12);
          checked++;
        }
      }
    }
    for (const w of [[1, 1, 1, 1], [0, 1, 0.5, 1], [0, 0, 0, 0], [0.2, 0.9, 0.4, 0.05]] as Taps[]) {
      for (const fx of [0.125, 0.375, 0.875]) {
        for (const fy of [0.125, 0.625]) {
          const ao: Taps = [0.95, 0.5, 0.7, 0.3];
          expect(aoUpsampleOps(O, 0.62, fx, fy, ao, w)).toBeCloseTo(g.rlAoUpsample(0.62, fx, fy, ...ao, ...w), 12);
          checked++;
        }
      }
    }
    expect(checked).toBe(104);
  });
});
