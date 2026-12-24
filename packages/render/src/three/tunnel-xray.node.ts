/**
 * GH-943 WebGPU P3 (T9): the NODE twin of the tunnel x-ray's four materials (`tunnel-xray.ts`): the bore and shafts (tube), the surface
 * collars, the fighters (figure) and the finder's beam. One factory, four styles chosen by the legacy material's name
 * (`XRAY_STYLE_BY_NAME`), each a `MeshBasicNodeMaterial` of `colorNode` / `opacityNode` / `maskNode`:
 *
 *   tube    the course and its shafts: pushed out to the zoom's width in `positionNode`, then the reveal front, the gaussian edge, the
 *           pale edges in their casing, the stone floor under a shadowed ceiling, the dashes of a remembered route
 *                                                                               (`xrayHalfWidthOps`, `xrayRevealOps`, `xrayTubeOps`)
 *   collar  the well at each end: `step(|s - o|, f)`, the ring, the wall by parallax, breathing on `sin(uTime * 3.4)` at the vent
 *                                                                                                              (`xrayCollarOps`)
 *   figure  the team colour, solid, and its outline shell pushed out in `positionNode`; alpha from the instance's `aAlpha`
 *                                                                                                              (`xrayFigureOps`)
 *   beam    a gradient on `position.y`                                                              (`xrayBeamOps`)
 *
 * All of it is `Ops<T>` maths written ONCE in `tunnel-xray.ts` and handed here as a value (`material-maths.ts`'s `xray` slot).
 *
 * **The route arrays are the clock's own.** `XrayRouteClock` writes `strength`, `origin`, `front`, `flash` and `remembered` (16 floats each) in
 * place every frame; the legacy uniform record holds those very Float32Arrays. The twin builds an indexed uniform array node over
 * each ONE BY REFERENCE (three copies the array into its buffer on every render), indexed by the vertex's `aRoute`. Copying the array at
 * build would freeze the routes at their state when the twin was adopted.
 *
 * **The clock is the sim's.** `uTime` is a number the legacy record holds (`TunnelXray.update` writes it from `presentationSimMs`);
 * the twin re-reads it every render (`onRenderUpdate`), as it does `uPx` (a screen pixel in world units, from the zoom) and `uAmb`, and invents no clock, so a repaint at the same sim time moves nothing. The
 * beam's `uA` is read the same way. The colours (`uRim`, `uCore`, `uFloor`, `uHot`, `uToCam`, `uFig`) are vectors bound by reference.
 *
 * **The state** (the tube's and figure's `GreaterDepth`, stencil `NotEqual`/`Keep`, `depthWrite: false`; the
 * collar's stencil and its and the beam's `depthTest: false`) is the legacy material's, copied by adoption (`copyRenderState`).
 * Unlit and fog-blind: the output is linear, and the output stage tone-maps. `renderOrder` stays on the mesh.
 *
 * Attributes: `aS`, `aRoute`, `aKind` (tube, collar), `aSide`, `aAcross`, `aEnd` (tube), `aP`, `aFlag` (collar), `aAlpha`, `aShell` and
 * the instance matrix (figure), `position.y` (beam).
 *
 * ADDON-FREE. TSL arrives injected; nothing here imports `three/webgpu` or `three/tsl` at runtime.
 *
 * Presentation only. Nothing here is read by the sim.
 */
import type * as THREE from 'three';
import type * as WEBGPU from 'three/webgpu';
import { tslOps, type N, type Tsl } from './fog-pass.node';
import type { Ops } from './fog-ops';
import type { xrayBeamOps, xrayCollarOps, xrayFigureOps, xrayHalfWidthOps, xrayRevealOps, xrayTubeOps } from './tunnel-xray';

export type XrayStyle = 'tube' | 'collar' | 'figure' | 'beam';

/** The legacy material name -> its style: the one place the four are told apart. */
export const XRAY_STYLE_BY_NAME: Readonly<Record<string, XrayStyle>> = Object.freeze({
  'rl-xray-tube': 'tube',
  'rl-xray-collar': 'collar',
  'rl-xray-figure': 'figure',
  'rl-xray-beam': 'beam',
});

/** The shared x-ray maths, INJECTED (`material-maths.ts`'s `xray` slot). */
export interface XrayMaths {
  readonly revealOps: typeof xrayRevealOps;
  readonly halfWidthOps: typeof xrayHalfWidthOps;
  readonly tubeOps: typeof xrayTubeOps;
  readonly collarOps: typeof xrayCollarOps;
  readonly figureOps: typeof xrayFigureOps;
  readonly beamOps: typeof xrayBeamOps;
  readonly figureOutlinePx: number;
}

/** The TSL surface this twin uses beyond `Tsl` (structural, cast once at the factory: see `fog-pass.node.ts`'s `N`). */
export interface XrayTsl extends Tsl {
  attribute(name: string, type: string): N;
  readonly normalWorldGeometry: N;
  readonly positionLocal: N;
  readonly normalLocal: N;
}

export interface XrayTwinDeps {
  readonly W: typeof WEBGPU;
  readonly TSL: XrayTsl;
  readonly maths: XrayMaths;
}

/** The slice of a legacy x-ray material's `uniforms` record. Every style reads only its own fields. */
export interface XrayUniformRecord {
  readonly uRim?: { value: THREE.Vector3 };
  readonly uCore?: { value: THREE.Vector3 };
  readonly uHot?: { value: THREE.Vector3 };
  readonly uFloor?: { value: THREE.Vector3 };
  readonly uFig?: { value: THREE.Vector3 };
  readonly uToCam?: { value: THREE.Vector3 };
  readonly uTime?: { value: number };
  readonly uA?: { value: number };
  readonly uPx?: { value: number };
  readonly uAmb?: { value: number };
  readonly uStrength?: { value: Float32Array };
  readonly uOrigin?: { value: Float32Array };
  readonly uFront?: { value: Float32Array };
  readonly uFlash?: { value: Float32Array };
  readonly uMem?: { value: Float32Array };
}

/** What a test may read back: the nodes the style bound (absent ones are undefined). */
export interface XrayTwinBound {
  readonly style: XrayStyle;
  readonly uRim?: N;
  readonly uCore?: N;
  readonly uHot?: N;
  readonly uFig?: N;
  readonly uToCam?: N;
  readonly uTime?: N;
  readonly uA?: N;
  readonly uStrength?: N;
  readonly uOrigin?: N;
  readonly uFront?: N;
  readonly uFlash?: N;
  readonly uMem?: N;
  readonly uFloor?: N;
  readonly uPx?: N;
  readonly uAmb?: N;
}

export const NODE_XRAY_MATERIAL_PREFIX = 'rl-node-material-xray-';
/** `XrayTwinBound` rides on `userData` so the vitest can reach the nodes it must `update()`. */
export const XRAY_BOUND_KEY = 'rlXrayBound';

/** An indexed element read: `array.element(i)` with a NODE index (the typed `N.element` takes a number). */
type Indexed = { element(i: N): N };

/** The slice of the legacy material the factory reads: its uniform record (the legacy material owns it). */
export interface XrayLegacy {
  readonly uniforms: object;
}

export function createNodeXrayMaterial(deps: XrayTwinDeps, legacy: XrayLegacy, style: XrayStyle): WEBGPU.MeshBasicNodeMaterial {
  const { W, TSL, maths } = deps;
  const o = tslOps(TSL) as Ops<N>;
  const rec = legacy.uniforms as unknown as XrayUniformRecord;
  const need = <K extends keyof XrayUniformRecord>(key: K): NonNullable<XrayUniformRecord[K]> => {
    const r = rec[key];
    if (r === undefined) throw new Error(`node x-ray twin (${style}): the legacy material has no ${key} uniform`);
    return r as NonNullable<XrayUniformRecord[K]>;
  };
  // Vectors by reference: the legacy material owns them.
  const vec = (key: 'uRim' | 'uCore' | 'uFloor' | 'uHot' | 'uFig' | 'uToCam'): N => TSL.uniform(need(key).value);
  // Numbers are re-read every render: `TunnelXray.update` replaces `.value` once a frame, on the sim clock.
  const num = (key: 'uTime' | 'uA' | 'uPx' | 'uAmb'): N => {
    const r = need(key);
    const n = TSL.uniform(r.value);
    n.onRenderUpdate(() => {
      n.value = r.value;
    });
    return n;
  };
  // The clock's own Float32Array, by reference: three copies it into the buffer on every render.
  const arr = (key: 'uStrength' | 'uOrigin' | 'uFront' | 'uFlash' | 'uMem'): N => TSL.uniformArray(need(key).value, 'float');
  const m = new W.MeshBasicNodeMaterial();
  m.name = `${NODE_XRAY_MATERIAL_PREFIX}${style}`;
  const bound: { -readonly [K in keyof XrayTwinBound]: XrayTwinBound[K] } = { style };
  let out: { rgb: N; a: N; keep: N };
  // A fragment of the grazing term: 1 - |n . toCam|, with the world normal (instanced meshes carry their matrix into it).
  const grazing = (toCam: N): N => o.sub(o.lit(1), o.abs(TSL.dot(TSL.normalWorldGeometry, toCam)));

  if (style === 'tube' || style === 'collar') {
    const uStrength = arr('uStrength');
    const uOrigin = arr('uOrigin');
    const uFront = arr('uFront');
    const uFlash = arr('uFlash');
    const uMem = arr('uMem');
    const uRim = vec('uRim');
    const uCore = vec('uCore');
    const uFloor = vec('uFloor');
    const uHot = vec('uHot');
    const uPx = num('uPx');
    const uAmb = num('uAmb');
    Object.assign(bound, { uStrength, uOrigin, uFront, uFlash, uMem, uRim, uCore, uFloor, uHot, uPx, uAmb });
    const s = TSL.attribute('aS', 'float');
    const kind = TSL.attribute('aKind', 'float');
    // `routeState`: the route index is the vertex's `aRoute`, rounded, as the legacy loop's `int(route + 0.5)`.
    const r = TSL.int(TSL.attribute('aRoute', 'float').add(0.5));
    const at = (a: N): N => (a as unknown as Indexed).element(r);
    const st = at(uStrength);
    const mem = at(uMem);
    const front = at(uFront);
    const flash = at(uFlash);
    const rv = maths.revealOps(o, s, at(uOrigin), front, flash);
    const paint = { st, mem, flash, kind, px: uPx, amb: uAmb, rim: uRim, core: uCore, floor: uFloor, hot: uHot };
    if (style === 'tube') {
      const across = TSL.attribute('aAcross', 'vec2');
      const end = TSL.attribute('aEnd', 'vec2');
      out = maths.tubeOps(o, { ...paint, revealed: rv.revealed, edge: rv.edge, s, across: across.x, upper: across.y, end0: end.x, end1: end.y });
      m.positionNode = TSL.positionLocal.add(TSL.attribute('aSide', 'vec3').mul(across.x.mul(maths.halfWidthOps(o, uPx)))) as never;
    } else {
      const uTime = num('uTime');
      const uToCam = vec('uToCam');
      Object.assign(bound, { uTime, uToCam });
      const p = TSL.attribute('aP', 'vec2');
      const flag = TSL.attribute('aFlag', 'vec2');
      out = maths.collarOps(o, {
        ...paint, d: rv.d, front, time: uTime, x: p.x, z: p.y, covered: flag.x, open: flag.y, camX: uToCam.x, camY: uToCam.y, camZ: uToCam.z,
      });
    }
  } else if (style === 'figure') {
    const uFig = vec('uFig');
    const uCore = vec('uCore');
    const uToCam = vec('uToCam');
    const uPx = num('uPx');
    Object.assign(bound, { uFig, uCore, uToCam, uPx });
    const shell = TSL.attribute('aShell', 'float');
    out = maths.figureOps(o, grazing(uToCam), uFig, uCore, shell, TSL.attribute('aAlpha', 'float'));
    // three applies the instance matrix to `positionLocal` and `normalLocal` BEFORE a `positionNode`, and the group stands at the
    // origin, so both are world here: the legacy shader's own push.
    const n = TSL.normalLocal;
    const flat = n.sub(uToCam.mul(TSL.dot(n, uToCam)));
    m.positionNode = TSL.positionLocal.add(flat.div(o.max(TSL.length(flat), o.lit(1e-4))).mul(shell.mul(uPx.mul(maths.figureOutlinePx)))) as never;
  } else {
    const uRim = vec('uRim');
    const uHot = vec('uHot');
    const uA = num('uA');
    Object.assign(bound, { uRim, uHot, uA });
    out = maths.beamOps(o, TSL.positionLocal.y, uHot, uRim, uA);
  }
  m.colorNode = out.rgb as never;
  m.opacityNode = out.a as never;
  // A faint fragment is discarded, as the legacy shader's `discard`.
  // (The beam never discards.)
  if (style !== 'beam') m.maskNode = out.keep.greaterThan(0.5) as never;
  m.fog = false;
  m.toneMapped = false;
  m.userData[XRAY_BOUND_KEY] = bound as XrayTwinBound;
  return m;
}
