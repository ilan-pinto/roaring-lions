/**
 * GH-943 WebGPU P3 (T9), GH-3098: the NODE twin of the tunnel x-ray's five materials (`tunnel-xray.ts`). One factory, five styles
 * chosen by the legacy material's name (`XRAY_STYLE_BY_NAME`), each a `MeshBasicNodeMaterial` of `colorNode` / `opacityNode` /
 * `maskNode`:
 *
 *   soil    the baked light and cracks (`uMap`), softened by the route's memory, behind the reveal front; the ground is MULTIPLIED
 *           by it through the legacy material's own blend factors                                (`xrayRevealOps`, `xraySoilOps`)
 *           and, where routes cross, each strip's share of it (GH-3299)                 (`xraySoilWeightOps`, `xraySoilShareOps`)
 *   marks   the shafts, their spoil and the discovery sweep's edge                               (`xrayRevealOps`, `xrayMarksOps`)
 *   life    the dots with the soil lifting under them, the pebbles and the dust, per instance `aLife`              (`xrayLifeOps`)
 *   dots    the dots again behind whatever stands in front                                                       (`xrayBehindOps`)
 *   beam    a gradient on `position.y`                                                                             (`xrayBeamOps`)
 *
 * All of it is `Ops<T>` maths written ONCE in `tunnel-xray.ts` and handed here as a value (`material-maths.ts`'s `xray` slot).
 *
 * **The route arrays are the clock's own.** `XrayRouteClock` writes `strength`, `origin`, `front`, `flash` and `remembered` (16
 * floats each) in place every frame; the legacy uniform record holds those very Float32Arrays. The twin builds an indexed uniform
 * array node over each ONE BY REFERENCE (three copies the array into its buffer on every render), indexed by the vertex's `aRoute`.
 * Copying the array at build would freeze the routes at their state when the twin was adopted. The soil texture is one object for
 * the mission too: `TunnelXray.build` gives it new pixels.
 *
 * **Numbers** (`uA`, `uPx`, `uAmb`) are re-read from the legacy record every render (`onRenderUpdate`), so the twin invents no clock
 * and a repaint at the same sim time moves nothing. The colours and `uToCam` are vectors bound by reference.
 *
 * **The state** (depth functions, stencil `NotEqual`/`Keep`, polygon offset, the soil's custom blend, the beam's `depthTest: false`)
 * is the legacy material's, copied by adoption (`copyRenderState`). Unlit and fog-blind: the output is linear, and the output stage
 * tone-maps. `renderOrder` stays on the mesh.
 *
 * ADDON-FREE. TSL arrives injected; nothing here imports `three/webgpu` or `three/tsl` at runtime.
 *
 * Presentation only. Nothing here is read by the sim.
 */
import type * as THREE from 'three';
import type * as WEBGPU from 'three/webgpu';
import { tslOps, type N, type Tsl } from './fog-pass.node';
import type { Ops } from './fog-ops';
import type {
  xrayBeamOps,
  xrayBehindOps,
  xrayLifeOps,
  xrayMarksOps,
  xrayRevealOps,
  xrayShownOps,
  xraySoilOps,
  xraySoilShareOps,
  xraySoilWeightOps,
} from './tunnel-xray';

export type XrayStyle = 'soil' | 'marks' | 'life' | 'dots' | 'beam';

/** The legacy material name -> its style: the one place the five are told apart. */
export const XRAY_STYLE_BY_NAME: Readonly<Record<string, XrayStyle>> = Object.freeze({
  'rl-xray-soil': 'soil',
  'rl-xray-marks': 'marks',
  'rl-xray-life': 'life',
  'rl-xray-dots': 'dots',
  'rl-xray-beam': 'beam',
});

/** The shared x-ray maths, INJECTED (`material-maths.ts`'s `xray` slot). */
export interface XrayMaths {
  readonly revealOps: typeof xrayRevealOps;
  readonly soilOps: typeof xraySoilOps;
  readonly shownOps: typeof xrayShownOps;
  readonly weightOps: typeof xraySoilWeightOps;
  readonly shareOps: typeof xraySoilShareOps;
  readonly marksOps: typeof xrayMarksOps;
  readonly lifeOps: typeof xrayLifeOps;
  readonly behindOps: typeof xrayBehindOps;
  readonly beamOps: typeof xrayBeamOps;
}

/** The TSL surface this twin uses beyond `Tsl` (structural, cast once at the factory: see `fog-pass.node.ts`'s `N`). */
export interface XrayTsl extends Tsl {
  attribute(name: string, type: string): N;
  readonly positionGeometry: N;
}

export interface XrayTwinDeps {
  readonly W: typeof WEBGPU;
  readonly TSL: XrayTsl;
  readonly maths: XrayMaths;
}

type VecKey = 'uRim' | 'uCore' | 'uSoil' | 'uDeep' | 'uSpoil' | 'uDust' | 'uHot' | 'uFig' | 'uToCam';
type NumKey = 'uA' | 'uPx' | 'uAmb';
type ArrKey = 'uStrength' | 'uOrigin' | 'uFront' | 'uFlash' | 'uMem';

/** The slice of a legacy x-ray material's `uniforms` record. Every style reads only its own fields. */
export type XrayUniformRecord = { readonly [K in VecKey]?: { value: THREE.Vector3 } } & { readonly [K in NumKey]?: { value: number } } & {
  readonly [K in ArrKey]?: { value: Float32Array };
} & { readonly uMap?: { value: THREE.Texture } };

/** What a test may read back: the nodes the style bound (absent ones are undefined). */
export type XrayTwinBound = { readonly style: XrayStyle } & { readonly [K in VecKey | NumKey | ArrKey | 'uMap']?: N };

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
  const bound: { style: XrayStyle } & Partial<Record<VecKey | NumKey | ArrKey | 'uMap', N>> = { style };
  const need = <K extends keyof XrayUniformRecord>(key: K): NonNullable<XrayUniformRecord[K]> => {
    const r = rec[key];
    if (r === undefined) throw new Error(`node x-ray twin (${style}): the legacy material has no ${key} uniform`);
    return r as NonNullable<XrayUniformRecord[K]>;
  };
  // Vectors by reference: the legacy material owns them.
  const vec = (key: VecKey): N => (bound[key] = TSL.uniform(need(key).value));
  // Numbers are re-read every render: `TunnelXray.update` replaces `.value` once a frame.
  const num = (key: NumKey): N => {
    const r = need(key);
    const n = TSL.uniform(r.value);
    n.onRenderUpdate(() => {
      n.value = r.value;
    });
    return (bound[key] = n);
  };
  // The clock's own Float32Array, by reference: three copies it into the buffer on every render.
  const arr = (key: ArrKey): N => (bound[key] = TSL.uniformArray(need(key).value, 'float'));
  const m = new W.MeshBasicNodeMaterial();
  m.name = `${NODE_XRAY_MATERIAL_PREFIX}${style}`;
  let out: { rgb: N; a: N; keep: N };

  if (style === 'soil' || style === 'marks') {
    const s = TSL.attribute('aS', 'float');
    // `routeState`: the route index is the vertex's `aRoute`, rounded, as the legacy loop's `int(route + 0.5)`.
    const r = TSL.int(TSL.attribute('aRoute', 'float').add(0.5));
    // One array node a key, however many routes a fragment asks about.
    const arrays = new Map<ArrKey, N>();
    const of = (key: ArrKey, index: N): N => {
      let a = arrays.get(key);
      if (a === undefined) arrays.set(key, (a = arr(key)));
      return (a as unknown as Indexed).element(index);
    };
    const at = (key: ArrKey): N => of(key, r);
    const st = at('uStrength');
    const front = at('uFront');
    const rv = maths.revealOps(o, s, at('uOrigin'), front, style === 'marks' ? at('uFlash') : o.lit(0));
    if (style === 'soil') {
      const map = (bound.uMap = TSL.texture(need('uMap').value));
      const own = TSL.attribute('aMap', 'vec4');
      const baked = map.sample(TSL.vec2(own.x, own.y));
      const lit = maths.soilOps(o, baked.x, baked.y, st, at('uMem'), rv.revealed);
      // GH-3299: what the routes crossing here count for. `aPair` names them (-1 for none) and their lengths.
      const pair = TSL.attribute('aPair', 'vec4');
      const other = TSL.attribute('aOther', 'vec4');
      const crossing = (route: N, along: N, across: N, length: N): N => {
        const q = TSL.int(o.max(route, o.lit(0)).add(0.5));
        const there = maths.revealOps(o, along, of('uOrigin', q), of('uFront', q), o.lit(0));
        const shown = maths.shownOps(o, of('uStrength', q), there.revealed);
        return o.mul(maths.weightOps(o, across, along, length, shown), o.step(o.lit(-0.5), route));
      };
      const others = o.add(crossing(pair.x, other.x, other.y, pair.z), crossing(pair.y, other.z, other.w, pair.w));
      const mine = maths.weightOps(o, own.z, s, own.w, maths.shownOps(o, st, rv.revealed));
      out = { rgb: TSL.vec3(maths.shareOps(o, lit.rgb, mine, others)), a: lit.a, keep: lit.keep };
    } else {
      const p = TSL.attribute('aP', 'vec2');
      const end = TSL.attribute('aEnd', 'vec2');
      const toCam = vec('uToCam');
      out = maths.marksOps(o, {
        st, d: rv.d, front, edge: rv.edge, kind: TSL.attribute('aKind', 'float'), x: p.x, z: p.y, open: end.x, turn: end.y,
        px: num('uPx'), amb: num('uAmb'), camX: toCam.x, camY: toCam.y, camZ: toCam.z,
        core: vec('uCore'), soil: vec('uSoil'), deep: vec('uDeep'), spoil: vec('uSpoil'), hot: vec('uHot'),
      });
    }
  } else if (style === 'life') {
    // The square's own corners, before the instance is applied.
    const q = TSL.positionGeometry;
    const life = TSL.attribute('aLife', 'vec3');
    out = maths.lifeOps(o, {
      kind: life.x, alpha: life.y, lift: life.z, x: q.x, y: q.y, amb: num('uAmb'), fig: vec('uFig'), core: vec('uCore'), spoil: vec('uSpoil'), dust: vec('uDust'),
    });
  } else if (style === 'dots') {
    const q = TSL.positionGeometry;
    out = maths.behindOps(o, q.x, q.y, TSL.attribute('aAlpha', 'float'), vec('uFig'));
  } else {
    out = maths.beamOps(o, TSL.positionGeometry.y, vec('uHot'), vec('uRim'), num('uA'));
  }
  m.colorNode = out.rgb as never;
  m.opacityNode = out.a as never;
  // A faint fragment is discarded, as the legacy shader's `discard`. (The beam never discards.)
  if (style !== 'beam') m.maskNode = out.keep.greaterThan(0.5) as never;
  m.fog = false;
  m.toneMapped = false;
  m.userData[XRAY_BOUND_KEY] = bound as XrayTwinBound;
  return m;
}
