/**
 * GH-471, GH-3098: how an identified tunnel shows on the ground -- the GPU half. The rules (when a route draws, how it fades, the
 * discovery sweep, where a fighter stands) live in `./tunnel-xray-state.ts`, the shape of the soil in `./tunnel-soil.ts`; both are
 * tested there as numbers.
 *
 * ## What draws ("moving ground with red dots", the lead's own mix, 24 Dec 2026)
 *
 *  - the SOIL: the ground over the route has sagged and cracked. A strip draped on the drawn ground MULTIPLIES it by baked light,
 *    so there is no colour and no edge, only shape;
 *  - the MARKS, one mesh: a dug SHAFT with a heap of spoil at the mouth, and at the vent once it is open; and the white-hot edge of
 *    the discovery sweep running along the soil;
 *  - the LIFE over each fighter inside, one instanced mesh: a soft red DOT in the soil that follows him, and every 2.4 s the soil
 *    lifts there, pebbles jump and a little dust stands up (no dust in rain: wet ground raises none);
 *  - the same DOTS again, fainter, where a roof, a rock or a ridge stands in front;
 *  - for 1.2 s after a first discovery, a BEAM from the finder down to the point of the route it found.
 *
 * A route nobody watches any more turns into a REMEMBERED one within 2 s: no dots, no movement, and a softer dip
 * (`XrayRouteClock.remembered`), so an unwatched route never gives a live head count.
 *
 * ## Never over a unit
 *
 * Everything but the beam carries the unit stencil of the occlusion silhouette (`SILHOUETTE_MATERIAL_FLAGS`,
 * `units/silhouette.ts`), so a unit standing on the route is never painted over. The soil, the marks and the life are on the ground
 * and depth-tested like it; only the second dots ask for the opposite (`GreaterDepth`).
 *
 * Fog is a post pass that dims by the GROUND's position in front of a pixel, so a route under unexplored ground is dimmed with it
 * (decision 3).
 *
 * ## Cost
 *
 * At most FOUR draw calls whatever the number of routes or fighters: soil, marks, life, and either the second dots or the beam (the
 * dots behind a roof wait out its 1.2 s) -- two with nobody inside, NONE while no route is identified. Per-route state rides in
 * uniform arrays indexed by an `aRoute` attribute. None of it reaches the shadow or AO passes. A map with no tunnel draws nothing.
 *
 * Colour comes in as palette-resolved hex from the caller and is linearised here (`hexToLinear`): the output pass encodes once.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hexToLinear } from './terrain/shared';
import { SILHOUETTE_MATERIAL_FLAGS, SILHOUETTE_PX_PER_WORLD_UNIT } from './units/silhouette';
import { VIEW_DIRECTION } from './camera';
import {
  TUNNEL_XRAY_BEAM_RENDER_ORDER,
  TUNNEL_XRAY_DOTS_RENDER_ORDER,
  TUNNEL_XRAY_LIFE_RENDER_ORDER,
  TUNNEL_XRAY_MARKS_RENDER_ORDER,
  TUNNEL_XRAY_RENDER_ORDER,
} from './units/render-order';
import { XrayRouteClock, XRAY_MAX_FIGURES, XRAY_MAX_ROUTES, figureAlongRoute, figureStir, hash01, nearestSample } from './tunnel-xray-state';
import { bakeSoil, SOIL_HALF, SOIL_RUN, soilMiddle } from './tunnel-soil';
import type { Ops } from './fog-ops';

/** Route sampling step, tiles. */
export const XRAY_STEP = 0.25;
/** Half window, in samples, over which a corner of the route is rounded for drawing (1.25 tiles). */
const ROUND = 5;
/** Vertices across the soil's strip, so it follows the ground it lies on. */
const ACROSS = 9;
/** How many rows apart the two sides of a corner's loop can lie (GH-3299, `trimLoops`). */
const LOOP_ROWS = 32;
/** The soil texture's texels a tile, and the widest row a route may take of it. */
const SOIL_TEXELS = 24;
const SOIL_MAX_WIDTH = 2048;
/** Neutral rows between two routes in the texture, so a mip level never mixes them. */
const SOIL_PAD = 8;
/** Pebbles and dust over one fighter. */
export const XRAY_PEBBLES = 12;
export const XRAY_DUST = 7;
/** Half the side of a dot's square, tiles: the red and the lifted soil fit in it. */
const DOT_HALF = 0.62;

/** Palette keys, resolved by the caller through `resolveColor`. */
export const XRAY_COLOR_KEYS = {
  rim: 'limestone.0',
  core: 'shadow.1',
  soil: 'mud.2',
  deep: 'mud.4',
  spoil: 'mud.1',
  dust: 'dust.2',
  hot: 'vfx.white_hot',
  figure: 'team.hostile',
} as const;

export type XrayColors = Record<keyof typeof XRAY_COLOR_KEYS, string>;

/** How bright the unlit parts (shafts, spoil, pebbles) stand, by time of day. */
export const XRAY_LIGHT = { dawn: 0.55, day: 1, dusk: 0.4 } as const;
/** How much relief the dip is baked with: low light flattens it, so dusk asks for more. */
export const XRAY_RELIEF = { dawn: 1.9, day: 1.65, dusk: 2.6 } as const;

/**
 * GH-943 P3 (T9): the per-fragment maths, written ONCE against `Ops<T>` for the node twin (`tunnel-xray.node.ts`), which gets it as a
 * value (`material-maths.ts`'s `xray` slot); the vitest runs the same bodies on numbers. The GLSL below is pinned to these constants
 * by `tunnel-xray.node.test.ts`. Three places where the text differs, none in value:
 *  - `smoothstep(f + 0.4, f - 0.4, d)` has its edges REVERSED, which WGSL does not define. It is written `1 - smoothstep(f - 0.4,
 *    f + 0.4, d)`, which is the same curve (smoothstep(1 - t) = 1 - smoothstep(t)).
 *  - `pow(x, 2.0)` of a signed value is `x * x` (WGSL's `pow` is undefined for a negative base).
 *  - the shaft's ray is written out by component, since `Ops` has no vectors.
 */

/** The reveal front on route arc length `s`: distance from the sweep's origin, the fade behind the front, and the gaussian edge ON it. */
export function xrayRevealOps<T>(o: Ops<T>, s: T, origin: T, front: T, flash: T): { d: T; revealed: T; edge: T } {
  const d = o.abs(o.sub(s, origin));
  const revealed = o.sub(o.lit(1), o.smoothstep(o.sub(front, o.lit(0.4)), o.add(front, o.lit(0.4)), d));
  const k = o.mul(o.sub(front, d), o.lit(2.2));
  const edge = o.mul(o.exp(o.sub(o.lit(0), o.mul(k, k))), flash);
  return { d, revealed, edge };
}

/** What a style's fragment hands the output: linear rgb, alpha, and `keep` (1 draws, 0 is the shader's `discard`). */
export interface XrayOut<T> {
  readonly rgb: T;
  readonly a: T;
  readonly keep: T;
}

/** How far a route's soil has come up: whole while it is identified (the lapse softens it, `mem`), gone once the sim drops it. */
export function xrayShownOps<T>(o: Ops<T>, st: T, revealed: T): T {
  return o.mul(o.clamp01(o.div(st, o.lit(0.3))), revealed);
}

/** The soil: what the ground is MULTIPLIED by. `light` is the baked light as the texture holds it (128 of 255 is no change), `crack` 0 to 1. */
export function xraySoilOps<T>(o: Ops<T>, light: T, crack: T, st: T, mem: T, revealed: T): XrayOut<T> {
  const one = o.lit(1);
  const dip = o.add(one, o.mul(o.sub(o.mul(light, o.lit(1.9921875)), one), o.sub(one, o.mul(mem, o.lit(0.3)))));
  const cracked = o.mul(dip, o.sub(one, o.mul(o.mul(crack, o.lit(0.78)), o.sub(one, o.mul(mem, o.lit(0.5))))));
  const shown = xrayShownOps(o, st, revealed);
  return { rgb: o.mix(one, o.clamp(cracked, 0.06, 1.45), shown), a: one, keep: o.step(o.lit(0.003), shown) };
}

/** How many other routes a strip can share a crossing with. No shipped map needs more (`tunnel_soil_crossing.test.ts`). */
export const XRAY_SOIL_SLOTS = 2;

/**
 * GH-3299: how much a route's strip counts where routes cross, at a point in its own frame (`u01` across, in half widths;
 * `s` along), with `shown` of it up. Most along its middle, nothing over the strip's rim, where the bake has already faded to
 * plain ground, and nothing while it is not found.
 */
export function xraySoilWeightOps<T>(o: Ops<T>, u01: T, s: T, length: T, shown: T): T {
  const rim = o.sub(o.lit(1), o.smoothstep(o.lit(0.955), o.lit(1), o.abs(u01)));
  const end = o.smoothstep(o.lit(-SOIL_RUN), o.lit(-0.7), o.min(s, o.sub(length, s)));
  const middle = o.exp(o.sub(o.lit(0), o.mul(o.lit(4), o.mul(u01, u01))));
  return o.mul(o.mul(rim, end), o.mul(middle, o.mul(shown, o.step(o.lit(0.003), shown))));
}

/**
 * GH-3299: one strip's share of the ground where routes cross. Each strip multiplies the ground, so two dips over one spot
 * would darken it twice. Instead each draws `own ^ (mine / all)`: the shares add to one, so the strips' product is a mean
 * of their own values, between the lightest and the darkest of them and never under it. It needs nothing of the other
 * strip's picture, only how much the other counts here. With no other counting it is this strip's own soil, untouched.
 *
 * It has no choice to make (no `select`): the node compiler turns one into a branch and moves the soil's texture read into
 * it, where a mipmapped read picks the wrong level and the crossing draws a flat grey.
 */
export function xraySoilShareOps<T>(o: Ops<T>, own: T, mine: T, others: T): T {
  const mineOrOnly = o.add(mine, o.lit(0.000001));
  return o.pow(own, o.div(mineOrOnly, o.add(mineOrOnly, others)));
}

export interface XrayMarksIn<T> {
  readonly st: T;
  readonly d: T;
  readonly front: T;
  readonly edge: T;
  /** 0 the sweep along the soil, 1 a shaft, 2 a clod of its spoil. */
  readonly kind: T;
  /** Sweep: across the route. Shaft: from its middle along the ground, tiles. Clod: its light, and which of the two earths it is. */
  readonly x: T;
  readonly z: T;
  /** Shaft and clod: 1 once this end is open. */
  readonly open: T;
  /** Shaft: a number of its own, so no two mouths are the same shape. */
  readonly turn: T;
  readonly px: T;
  readonly amb: T;
  /** Unit vector toward the camera. */
  readonly camX: T;
  readonly camY: T;
  readonly camZ: T;
  readonly core: T;
  readonly soil: T;
  readonly deep: T;
  readonly spoil: T;
  readonly hot: T;
}

/** The shafts with their spoil, and the discovery sweep's edge. */
export function xrayMarksOps<T>(o: Ops<T>, i: XrayMarksIn<T>): XrayOut<T> {
  const lit = (n: number): T => o.lit(n);
  const wave = (a: T, n: number, phase: T): T => o.sin(o.add(o.mul(a, lit(n)), phase));
  // The sweep: hot along the middle of the soil, on the front alone.
  const across = o.div(i.x, lit(0.32));
  const sweepA = o.mul(o.mul(i.edge, lit(0.9)), o.exp(o.sub(lit(0), o.mul(across, across))));
  const sweepC = o.mul(i.hot, o.add(lit(1), o.mul(lit(1.4), i.edge)));
  // A shaft: a ragged hole, its wall found along the eye's own ray and lost in the dark, in a collar of trodden earth.
  const m = o.length2(i.x, i.z);
  const an = o.atan2(i.z, i.x);
  const hr = o.add(lit(0.4), o.add(o.mul(wave(an, 3, i.turn), lit(0.035)), o.mul(wave(an, 7, o.mul(i.turn, lit(2.3))), lit(0.02))));
  const px = o.add(o.mul(i.px, lit(1.265)), lit(0.001));
  const hole = o.mul(o.sub(lit(1), o.smoothstep(o.sub(hr, px), o.add(hr, px), m)), i.open);
  const dx = o.sub(lit(0), i.camX);
  const dz = o.sub(lit(0), i.camZ);
  const qa = o.add(o.mul(dx, dx), o.mul(dz, dz));
  const qb = o.add(o.mul(i.x, dx), o.mul(i.z, dz));
  const qc = o.sub(o.mul(m, m), lit(0.17));
  const t = o.div(o.sub(o.sqrt(o.max(o.sub(o.mul(qb, qb), o.mul(qa, qc)), lit(0))), qb), qa);
  const dep = o.clamp01(o.div(o.mul(i.camY, t), lit(0.8)));
  const wall = o.mul(o.mix(o.mul(i.soil, lit(1.1)), o.mul(i.core, lit(0.4)), dep), o.add(lit(0.85), o.mul(wave(an, 11, o.mul(dep, lit(9))), lit(0.15))));
  const ragged = o.add(m, o.add(o.mul(wave(an, 5, i.turn), lit(0.04)), o.mul(wave(an, 11, lit(0)), lit(0.025))));
  const collar = o.sub(lit(1), o.smoothstep(hr, o.add(hr, lit(0.26)), ragged));
  const shaftC = o.mul(o.mix(o.mul(o.mix(i.soil, i.deep, lit(0.25)), lit(0.9)), wall, hole), i.amb);
  const shaftA = o.max(o.mul(collar, lit(0.85)), o.mul(hole, lit(0.98)));
  // A clod: its light was worked out where it was made.
  const clodC = o.mul(o.mul(o.mix(i.spoil, i.soil, i.z), i.x), i.amb);
  const up = o.mul(xrayShownOps(o, i.st, lit(1)), o.step(i.d, i.front));
  const pick = (sweep: T, shaft: T, clod: T): T => o.mix(o.mix(sweep, shaft, o.step(lit(0.5), i.kind)), clod, o.step(lit(1.5), i.kind));
  const a = pick(sweepA, o.mul(shaftA, up), o.mul(i.open, up));
  return { rgb: pick(sweepC, shaftC, clodC), a, keep: o.step(lit(0.01), a) };
}

/** The red dot over a fighter at (x, z) tiles from him: a hot middle in a soft halo. */
export function xrayDotOps<T>(o: Ops<T>, x: T, z: T, fig: T): { rgb: T; a: T } {
  const r = o.length2(x, z);
  const core = o.sub(o.lit(1), o.smoothstep(o.lit(0.02), o.lit(0.24), r));
  const far = o.div(r, o.lit(0.34));
  const halo = o.exp(o.sub(o.lit(0), o.mul(far, far)));
  return { rgb: o.mul(fig, o.mix(o.lit(0.75), o.lit(1.15), core)), a: o.max(o.mul(core, o.lit(0.92)), o.mul(halo, o.lit(0.6))) };
}

export interface XrayLifeIn<T> {
  /** 0 a dot with the soil lifting under it, 1 a pebble, 2 a puff of dust. */
  readonly kind: T;
  /** The instance's alpha, and how far the soil has lifted (0 to 1). */
  readonly alpha: T;
  readonly lift: T;
  /** Across the square, -1 to 1. */
  readonly x: T;
  readonly y: T;
  readonly amb: T;
  readonly fig: T;
  readonly core: T;
  readonly spoil: T;
  readonly dust: T;
}

/** What moves over a fighter. */
export function xrayLifeOps<T>(o: Ops<T>, i: XrayLifeIn<T>): XrayOut<T> {
  const lit = (n: number): T => o.lit(n);
  const r = o.length2(i.x, i.y);
  // The dot lies on the ground, its square's y toward -z.
  const x = o.mul(i.x, lit(0.62));
  const z = o.mul(i.y, lit(-0.62));
  const dot = xrayDotOps(o, x, z, i.fig);
  // The lifted soil's far side from the sun is in shade: the slope of a small mound, away from it.
  const bump = o.div(o.length2(x, z), lit(0.28));
  const away = o.mul(o.sub(x, z), lit(0.7071));
  const shade = o.mul(o.mul(o.clamp01(o.mul(away, lit(7))), o.exp(o.sub(lit(0), o.mul(bump, bump)))), o.mul(i.lift, lit(0.55)));
  const dark = o.mul(shade, o.sub(lit(1), dot.a));
  const dotA = o.add(dot.a, dark);
  const dotC = o.mix(o.mul(i.core, lit(0.5)), dot.rgb, o.div(dot.a, o.max(dotA, lit(0.001))));
  // A pebble is a lit ball drawn flat.
  const ball = o.sqrt(o.max(o.sub(lit(1), o.mul(r, r)), lit(0)));
  const face = o.clamp01(o.add(o.add(o.mul(i.x, lit(-0.5)), o.mul(i.y, lit(0.6))), o.mul(ball, lit(0.5))));
  const pebbleC = o.mul(o.mul(i.spoil, o.add(lit(0.45), o.mul(face, lit(0.9)))), i.amb);
  const pebbleA = o.sub(lit(1), o.smoothstep(lit(0.8), lit(1), r));
  const dustC = o.mul(i.dust, o.mix(lit(1), i.amb, lit(0.7)));
  const dustA = o.pow(o.max(o.sub(lit(1), r), lit(0)), lit(1.4));
  const pick = (a: T, b: T, c: T): T => o.mix(o.mix(a, b, o.step(lit(0.5), i.kind)), c, o.step(lit(1.5), i.kind));
  const a = o.mul(pick(dotA, pebbleA, dustA), i.alpha);
  return { rgb: pick(dotC, pebbleC, dustC), a, keep: o.step(lit(0.005), a) };
}

/** The dots again behind whatever stands in front, fainter. */
export function xrayBehindOps<T>(o: Ops<T>, x: T, y: T, alpha: T, fig: T): XrayOut<T> {
  const dot = xrayDotOps(o, o.mul(x, o.lit(0.62)), o.mul(y, o.lit(-0.62)), fig);
  const a = o.mul(o.mul(dot.a, alpha), o.lit(0.6));
  return { rgb: dot.rgb, a, keep: o.step(o.lit(0.005), a) };
}

/** The finder's beam: a gradient on the cylinder's own `position.y` (0 at the finder, 1 at the route), `uA` its fading alpha. */
export function xrayBeamOps<T>(o: Ops<T>, y: T, hot: T, rim: T, uA: T): XrayOut<T> {
  return { rgb: o.mix(hot, rim, y), a: o.mul(uA, o.add(o.lit(0.35), o.mul(o.lit(0.65), y))), keep: o.lit(1) };
}

export interface XrayRoute {
  /** Samples XRAY_STEP apart along the route, in world tiles (tile centre). */
  readonly points: readonly (readonly [number, number])[];
  readonly length: number;
}

interface RouteGeom {
  /** xz per sample, the route as drawn (corners rounded). */
  xy: Float32Array;
  tangents: Float32Array;
  length: number;
}

export interface XraySetting {
  /** `XRAY_LIGHT` and `XRAY_RELIEF` for the mission's time of day. */
  readonly light: number;
  readonly relief: number;
  /** Rain: wet ground raises no dust. */
  readonly wet: boolean;
}

const DAY: XraySetting = { light: XRAY_LIGHT.day, relief: XRAY_RELIEF.day, wet: false };

export class TunnelXray {
  readonly group = new THREE.Group();
  readonly clock = new XrayRouteClock();
  private readonly soilMat: THREE.ShaderMaterial;
  private readonly marksMat: THREE.ShaderMaterial;
  private readonly lifeMat: THREE.ShaderMaterial;
  private readonly dotsMat: THREE.ShaderMaterial;
  private readonly beamMat: THREE.ShaderMaterial;
  /** One texture for the life of the mission; `build` gives it new pixels. */
  private readonly soilTex = new THREE.DataTexture(new Uint8Array([128, 0]), 1, 1, THREE.RGFormat, THREE.UnsignedByteType);
  private soil: THREE.Mesh | null = null;
  private marks: THREE.Mesh | null = null;
  /** Dots first, then pebbles, then dust. */
  readonly life: THREE.InstancedMesh;
  private readonly lifeData: THREE.InstancedBufferAttribute;
  /** One instance a fighter shown. */
  readonly dots: THREE.InstancedMesh;
  private readonly dotsAlpha: THREE.InstancedBufferAttribute;
  readonly beam: THREE.Mesh;
  private routes: RouteGeom[] = [];
  /** Per route end: the marks' vertices that are its shaft and spoil. */
  private endVerts: (readonly [number, number])[] = [];
  /** The routes the soil's texture was baked for, and where each lies in it. */
  private bakedFor = '';
  private soilRows: SoilRow[] = [];
  private crossed: SoilCrossing[] = [];
  private crossedFor = '';
  private groundY: (x: number, y: number) => number = () => 0;
  private readonly beamFrom = new THREE.Vector3();
  private readonly beamTo = new THREE.Vector3();
  private readonly m4 = new THREE.Matrix4();
  private readonly v = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly shown: { r: number; id: number; s: number; alpha: number }[] = [];
  /** `setDebugLayerVisible('tunnel-xray')`: held here because `update` rewrites `visible` every frame. */
  private debugHidden = false;
  /** Some route has strength (or a sweep) this frame. */
  private anyLit = false;

  constructor(
    colors: XrayColors,
    private readonly setting: XraySetting = DAY
  ) {
    const lin = (h: string): THREE.Vector3 => new THREE.Vector3(...hexToLinear(h));
    const c = this.clock;
    const tex = this.soilTex;
    tex.colorSpace = THREE.NoColorSpace;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.unpackAlignment = 1;
    tex.needsUpdate = true;
    const shared = {
      uCore: { value: lin(colors.core) },
      uSoil: { value: lin(colors.soil) },
      uDeep: { value: lin(colors.deep) },
      uSpoil: { value: lin(colors.spoil) },
      uDust: { value: lin(colors.dust) },
      uHot: { value: lin(colors.hot) },
      uFig: { value: lin(colors.figure) },
      uAmb: { value: setting.light },
      uPx: { value: xrayPixelWorld(1) },
      uToCam: { value: TO_CAM.clone() },
      uMap: { value: tex },
      // By reference: the clock's own arrays ARE the uniforms.
      uStrength: { value: c.strength },
      uOrigin: { value: c.origin },
      uFront: { value: c.front },
      uFlash: { value: c.flash },
      uMem: { value: c.remembered },
    };
    const routeLookup = /* glsl */ `
      #define N ${XRAY_MAX_ROUTES}
      uniform float uStrength[N]; uniform float uOrigin[N]; uniform float uFront[N]; uniform float uFlash[N]; uniform float uMem[N];
      void routeState(float route, out float st, out float o, out float f, out float fl, out float mem) {
        int r = int(route + 0.5);
        st = 0.0; o = 0.0; f = 0.0; fl = 0.0; mem = 0.0;
        for (int i = 0; i < N; i++) { if (i == r) { st = uStrength[i]; o = uOrigin[i]; f = uFront[i]; fl = uFlash[i]; mem = uMem[i]; } }
      }`;
    // On the ground: tested against the depth of whatever stands on it, pulled a hair toward the eye so the ground itself never wins.
    const ground = { ...SILHOUETTE_MATERIAL_FLAGS, depthFunc: THREE.LessEqualDepth, polygonOffset: true, side: THREE.FrontSide } as const;
    // The names below are what the node twin table and the census key these by (`material-names.ts`).
    this.soilMat = new THREE.ShaderMaterial({
      name: 'rl-xray-soil',
      ...ground,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -8,
      // Destination times source: the ground, lit differently. The target's own alpha is left alone.
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.DstColorFactor,
      blendDst: THREE.ZeroFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
      uniforms: shared,
      vertexShader: /* glsl */ `
        attribute float aS; attribute float aRoute; attribute vec4 aMap; attribute vec4 aPair; attribute vec4 aOther;
        varying float vS; varying float vRoute; varying vec4 vMap; varying vec4 vPair; varying vec4 vOther;
        void main() { vS = aS; vRoute = aRoute; vMap = aMap; vPair = aPair; vOther = aOther;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      // GH-3299: the end of \`main\` is \`xraySoilWeightOps\` and \`xraySoilShareOps\`, for strips that cross.
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        ${routeLookup}
        varying float vS; varying float vRoute; varying vec4 vMap; varying vec4 vPair; varying vec4 vOther;
        float shownAt(float route, float s) {
          float st; float o; float f; float fl; float mem;
          routeState(route, st, o, f, fl, mem);
          return clamp(st / 0.3, 0.0, 1.0) * smoothstep(f + 0.4, f - 0.4, abs(s - o));
        }
        float weight(float u01, float s, float len, float shown) {
          float rim = 1.0 - smoothstep(0.955, 1.0, abs(u01));
          float end = smoothstep(-${SOIL_RUN.toFixed(2)}, -0.7, min(s, len - s));
          return rim * end * exp(-4.0 * u01 * u01) * shown * step(0.003, shown);
        }
        void main() {
          float st; float o; float f; float fl; float mem;
          routeState(vRoute, st, o, f, fl, mem);
          vec2 baked = texture2D(uMap, vMap.xy).rg;
          float shown = shownAt(vRoute, vS);
          if (shown < 0.003) discard;
          float dip = 1.0 + (baked.r * 1.9921875 - 1.0) * (1.0 - mem * 0.3);
          float cracked = dip * (1.0 - baked.g * 0.78 * (1.0 - mem * 0.5));
          float own = mix(1.0, clamp(cracked, 0.06, 1.45), shown);
          float others = 0.0;
          if (vPair.x > -0.5) others += weight(vOther.y, vOther.x, vPair.z, shownAt(vPair.x, vOther.x));
          if (vPair.y > -0.5) others += weight(vOther.w, vOther.z, vPair.w, shownAt(vPair.y, vOther.z));
          float mine = weight(vMap.z, vS, vMap.w, shown) + 0.000001;
          gl_FragColor = vec4(vec3(pow(own, mine / (mine + others))), 1.0);
        }`,
    });
    this.marksMat = new THREE.ShaderMaterial({
      name: 'rl-xray-marks',
      ...ground,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -12,
      uniforms: shared,
      vertexShader: /* glsl */ `
        attribute float aS; attribute float aRoute; attribute float aKind; attribute vec2 aP; attribute vec2 aEnd;
        varying float vS; varying float vRoute; varying float vKind; varying vec2 vP; varying vec2 vEnd;
        void main() { vS = aS; vRoute = aRoute; vKind = aKind; vP = aP; vEnd = aEnd;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uCore; uniform vec3 uSoil; uniform vec3 uDeep; uniform vec3 uSpoil; uniform vec3 uHot; uniform vec3 uToCam;
        uniform float uAmb; uniform float uPx;
        ${routeLookup}
        varying float vS; varying float vRoute; varying float vKind; varying vec2 vP; varying vec2 vEnd;
        void main() {
          float st; float o; float f; float fl; float mem;
          routeState(vRoute, st, o, f, fl, mem);
          float d = abs(vS - o);
          float up = clamp(st / 0.3, 0.0, 1.0) * step(d, f);
          vec3 col; float a;
          if (vKind < 0.5) {
            float edge = exp(-pow((f - d) * 2.2, 2.0)) * fl;
            a = edge * 0.9 * exp(-pow(vP.x / 0.32, 2.0));
            col = uHot * (1.0 + 1.4 * edge);
          } else if (vKind < 1.5) {
            float turn = vEnd.y;
            float m = length(vP); float an = atan(vP.y, vP.x);
            float hr = 0.4 + sin(an * 3.0 + turn) * 0.035 + sin(an * 7.0 + turn * 2.3) * 0.02;
            float px = uPx * 1.265 + 0.001;
            float hole = (1.0 - smoothstep(hr - px, hr + px, m)) * vEnd.x;
            vec2 down = -uToCam.xz;
            float qa = dot(down, down); float qb = dot(vP, down); float qc = m * m - 0.17;
            float t = (sqrt(max(qb * qb - qa * qc, 0.0)) - qb) / qa;
            float dep = clamp(uToCam.y * t / 0.8, 0.0, 1.0);
            vec3 wall = mix(uSoil * 1.1, uCore * 0.4, dep) * (0.85 + sin(an * 11.0 + dep * 9.0) * 0.15);
            float collar = 1.0 - smoothstep(hr, hr + 0.26, m + sin(an * 5.0 + turn) * 0.04 + sin(an * 11.0) * 0.025);
            col = mix(mix(uSoil, uDeep, 0.25) * 0.9, wall, hole) * uAmb;
            a = max(collar * 0.85, hole * 0.98) * up;
          } else {
            col = mix(uSpoil, uSoil, vP.y) * vP.x * uAmb;
            a = vEnd.x * up;
          }
          if (a < 0.01) discard;
          gl_FragColor = vec4(col, a);
        }`,
    });
    const dotGlsl = /* glsl */ `
      uniform vec3 uFig;
      vec4 dotAt(vec2 p) {
        float r = length(p);
        float core = 1.0 - smoothstep(0.02, 0.24, r);
        float halo = exp(-pow(r / 0.34, 2.0));
        return vec4(uFig * mix(0.75, 1.15, core), max(core * 0.92, halo * 0.6));
      }`;
    this.lifeMat = new THREE.ShaderMaterial({
      name: 'rl-xray-life',
      ...ground,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -14,
      uniforms: { uFig: shared.uFig, uCore: shared.uCore, uSpoil: shared.uSpoil, uDust: shared.uDust, uAmb: shared.uAmb },
      vertexShader: /* glsl */ `
        attribute vec3 aLife; varying vec3 vLife; varying vec2 vQ;
        void main() { vLife = aLife; vQ = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uCore; uniform vec3 uSpoil; uniform vec3 uDust; uniform float uAmb;
        varying vec3 vLife; varying vec2 vQ;
        ${dotGlsl}
        void main() {
          float r = length(vQ);
          vec3 col; float a;
          if (vLife.x < 0.5) {
            vec2 p = vQ * vec2(0.62, -0.62);
            vec4 red = dotAt(p);
            float shade = clamp((p.x - p.y) * 0.7071 * 7.0, 0.0, 1.0) * exp(-pow(length(p) / 0.28, 2.0)) * vLife.z * 0.55;
            a = red.a + shade * (1.0 - red.a);
            col = mix(uCore * 0.5, red.rgb, red.a / max(a, 0.001));
          } else if (vLife.x < 1.5) {
            float face = clamp(vQ.x * -0.5 + vQ.y * 0.6 + sqrt(max(1.0 - r * r, 0.0)) * 0.5, 0.0, 1.0);
            col = uSpoil * (0.45 + face * 0.9) * uAmb;
            a = 1.0 - smoothstep(0.8, 1.0, r);
          } else {
            col = uDust * mix(1.0, uAmb, 0.7);
            a = pow(max(1.0 - r, 0.0), 1.4);
          }
          a *= vLife.y;
          if (a < 0.005) discard;
          gl_FragColor = vec4(col, a);
        }`,
    });
    this.dotsMat = new THREE.ShaderMaterial({
      name: 'rl-xray-dots',
      ...SILHOUETTE_MATERIAL_FLAGS,
      side: THREE.FrontSide,
      uniforms: { uFig: shared.uFig },
      vertexShader: /* glsl */ `
        attribute float aAlpha; varying float vAlpha; varying vec2 vQ;
        void main() { vAlpha = aAlpha; vQ = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        varying float vAlpha; varying vec2 vQ;
        ${dotGlsl}
        void main() {
          vec4 red = dotAt(vQ * vec2(0.62, -0.62));
          float a = red.a * vAlpha * 0.6;
          if (a < 0.005) discard;
          gl_FragColor = vec4(red.rgb, a);
        }`,
    });
    const each = 1 + XRAY_PEBBLES + XRAY_DUST;
    const lifeGeo = new THREE.PlaneGeometry(2, 2);
    this.lifeData = new THREE.InstancedBufferAttribute(new Float32Array(XRAY_MAX_FIGURES * each * 3), 3);
    lifeGeo.setAttribute('aLife', this.lifeData);
    this.life = new THREE.InstancedMesh(lifeGeo, this.lifeMat, XRAY_MAX_FIGURES * each);
    this.life.renderOrder = TUNNEL_XRAY_LIFE_RENDER_ORDER;
    const dotsGeo = new THREE.PlaneGeometry(2, 2);
    this.dotsAlpha = new THREE.InstancedBufferAttribute(new Float32Array(XRAY_MAX_FIGURES), 1);
    dotsGeo.setAttribute('aAlpha', this.dotsAlpha);
    this.dots = new THREE.InstancedMesh(dotsGeo, this.dotsMat, XRAY_MAX_FIGURES);
    this.dots.renderOrder = TUNNEL_XRAY_DOTS_RENDER_ORDER;
    for (const m of [this.life, this.dots]) {
      m.count = 0;
      m.visible = false;
      m.frustumCulled = false;
      this.group.add(m);
    }

    const beamGeo = new THREE.CylinderGeometry(0.035, 0.11, 1, 8, 1, true);
    beamGeo.translate(0, 0.5, 0);
    this.beamMat = new THREE.ShaderMaterial({
      name: 'rl-xray-beam',
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: { uRim: { value: lin(colors.rim) }, uHot: shared.uHot, uA: { value: 0 } },
      vertexShader: `varying float vY; void main(){ vY = position.y; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);} `,
      fragmentShader: `uniform vec3 uRim; uniform vec3 uHot; uniform float uA; varying float vY;
        void main(){ gl_FragColor = vec4(mix(uHot, uRim, vY), uA * (0.35 + 0.65 * vY)); }`,
    });
    this.beam = new THREE.Mesh(beamGeo, this.beamMat);
    this.beam.visible = false;
    this.beam.frustumCulled = false;
    this.beam.renderOrder = TUNNEL_XRAY_BEAM_RENDER_ORDER;
    this.group.add(this.beam);
  }

  get routeCount(): number {
    return this.routes.length;
  }

  /**
   * The route set over the ground as it now lies. The caller asks again whenever the drawn surface changes -- a building falls, a
   * gate opens -- so the soil's texture, which reads only the routes, is baked once for them and only the meshes are laid anew.
   */
  build(routes: readonly XrayRoute[], groundY: (x: number, y: number) => number): void {
    this.disposeRouteMeshes();
    this.groundY = groundY;
    this.routes = [];
    this.endVerts = [];
    const used = routes.slice(0, XRAY_MAX_ROUTES);
    if (used.length === 0) return;
    for (const route of used) {
      const n = route.points.length;
      const xy = new Float32Array(n * 2);
      const tangents = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) {
        // The window narrows to nothing at the ends, so the mouth and the vent stay exactly where they are.
        const w = Math.min(ROUND, i, n - 1 - i);
        for (let j = i - w; j <= i + w; j++) {
          xy[i * 2] += route.points[j][0] / (2 * w + 1);
          xy[i * 2 + 1] += route.points[j][1] / (2 * w + 1);
        }
      }
      for (let i = 0; i < n; i++) {
        const a = Math.max(0, i - 1);
        const b = Math.min(n - 1, i + 1);
        const x = xy[b * 2] - xy[a * 2];
        const y = xy[b * 2 + 1] - xy[a * 2 + 1];
        const l = Math.hypot(x, y) || 1;
        tangents[i * 2] = x / l;
        tangents[i * 2 + 1] = y / l;
      }
      this.routes.push({ xy, tangents, length: route.length });
    }
    const key = JSON.stringify(used);
    if (key !== this.bakedFor) {
      this.soilRows = this.bakeTexture();
      this.bakedFor = key;
    }
    const rows = this.soilRows;
    const soils = this.routes.map((rt, r) => stripGeometry(rt, r, groundY, rows[r]));
    // Which strips cross is a fact of the plan, not of the ground, so a rebuild over fallen ground keeps it.
    if (key !== this.crossedFor) {
      this.crossed = soilCrossings(this.routes, soils);
      this.crossedFor = key;
    }
    soils.forEach((g, r) => {
      g.setAttribute('aPair', new THREE.BufferAttribute(this.crossed[r].pair, 4));
      g.setAttribute('aOther', new THREE.BufferAttribute(this.crossed[r].other, 4));
    });
    const marks: THREE.BufferGeometry[] = this.routes.map((rt, r) => sweepGeometry(rt, r, groundY));
    let at = marks.reduce((sum, g) => sum + g.getAttribute('position').count, 0);
    this.routes.forEach((rt, r) => {
      for (const end of [0, 1] as const) {
        const g = endGeometry(rt, r, end, groundY);
        marks.push(g);
        this.endVerts.push([at, g.getAttribute('position').count]);
        at += g.getAttribute('position').count;
      }
    });
    this.soil = new THREE.Mesh(mergeGeometries(soils), this.soilMat);
    this.soil.renderOrder = TUNNEL_XRAY_RENDER_ORDER;
    this.marks = new THREE.Mesh(mergeGeometries(marks), this.marksMat);
    this.marks.renderOrder = TUNNEL_XRAY_MARKS_RENDER_ORDER;
    for (const g of [...soils, ...marks]) g.dispose();
    for (const m of [this.soil, this.marks]) {
      m.frustumCulled = false;
      this.group.add(m);
    }
    this.applyDebugHidden();
  }

  /** Every route's soil, one under the other. Returns each route's corner and span in the texture, 0 to 1. */
  private bakeTexture(): SoilRow[] {
    const longest = Math.max(...this.routes.map((r) => r.length)) + SOIL_RUN * 2;
    const perTile = Math.min(SOIL_TEXELS, SOIL_MAX_WIDTH / longest);
    const bakes = this.routes.map((rt, r) => bakeSoil(r, rt.length, (s) => tangentAt(rt, s), this.setting.relief, perTile));
    const width = Math.max(...bakes.map((b) => b.width));
    const height = bakes.reduce((sum, b) => sum + b.height + SOIL_PAD, SOIL_PAD);
    const px = new Uint8Array(width * height * 2);
    for (let i = 0; i < px.length; i += 2) px[i] = 128;
    let top = SOIL_PAD;
    const rows = bakes.map((b): SoilRow => {
      for (let j = 0; j < b.height; j++) {
        for (let i = 0; i < b.width; i++) {
          const to = ((top + j) * width + i) * 2;
          // 128 is no change at all, and the shader reads it back as exactly 1 (255 / 128).
          px[to] = Math.min(255, Math.max(0, Math.round(b.light[j * b.width + i] * 128)));
          px[to + 1] = Math.round(b.crack[j * b.width + i] * 255);
        }
      }
      const row = { u: 0, v: top / height, du: b.width / width, dv: b.height / height };
      top += b.height + SOIL_PAD;
      return row;
    });
    // Another size needs another texture on the GPU; the object stays, because the node twin holds it.
    this.soilTex.dispose();
    this.soilTex.image = { data: px, width, height };
    this.soilTex.needsUpdate = true;
    return rows;
  }

  /** Whether a route's vent is dug through, on the caller's 5 Hz refresh. Until then there is no shaft there and no spoil. */
  setVentOpen(r: number, open: boolean): void {
    const at = this.endVerts[r * 2 + 1];
    const f = this.marks?.geometry.getAttribute('aEnd') as THREE.BufferAttribute | undefined;
    if (at === undefined || f === undefined || f.getX(at[0]) === (open ? 1 : 0)) return;
    for (let i = 0; i < at[1]; i++) f.setX(at[0] + i, open ? 1 : 0);
    f.needsUpdate = true;
  }

  /** The `tunnelContact` identified event for side 0. `finder` is where the
   *  observer stands, in world tiles and lift, or null for a route found
   *  through its spoil. */
  discover(r: number, nowS: number, finder: { x: number; y: number; liftY: number } | null): void {
    const rt = this.routes[r];
    if (!rt) return;
    const i = finder ? nearestSample(rt.xy, finder.x, finder.y) : Math.floor(rt.xy.length / 4);
    const first = this.clock.discover(r, nowS, Math.min(rt.length, i * XRAY_STEP));
    if (first && finder) {
      this.beamFrom.set(finder.x, finder.liftY, finder.y);
      this.beamTo.set(rt.xy[i * 2], this.groundY(rt.xy[i * 2], rt.xy[i * 2 + 1]), rt.xy[i * 2 + 1]);
    } else if (first) {
      this.clock.beamStartS = -1e9;
    }
  }

  /** Per frame, on the sim clock. `occupants` are (route, entity) pairs read
   *  from `state.tunnelIn`; `zoom` is the camera's, which sets how much
   *  world a screen pixel covers. */
  update(nowS: number, occupants: readonly (readonly [number, number])[], zoom = 1): void {
    const c = this.clock;
    c.step(nowS, this.routes.length);
    this.marksMat.uniforms.uPx.value = xrayPixelWorld(zoom);
    // Nothing identified, nothing submitted: the soil and the marks are one
    // draw each only while some route has strength or a sweep in flight.
    let any = false;
    for (let r = 0; r < this.routes.length; r++) if (c.strength[r] > 0.003 || c.flash[r] > 0.01) any = true;
    this.anyLit = any;
    this.applyDebugHidden();
    const shown = this.shown;
    shown.length = 0;
    for (const [r, id] of occupants) {
      const rt = this.routes[r];
      // A remembered route shows nobody: who is inside is a thing seen, not recalled.
      const alpha = rt ? c.strength[r] * (1 - c.remembered[r]) : 0;
      if (!rt || shown.length >= XRAY_MAX_FIGURES || alpha < 0.01) continue;
      const s = figureAlongRoute(id, r, rt.length, nowS).s;
      if (c.revealed(r, s)) shown.push({ r, id, s, alpha });
    }
    this.placeLife(nowS);
    const a = c.beamAlpha(nowS);
    const beaming = a > 0;
    this.life.visible = shown.length > 0 && !this.debugHidden;
    this.dots.visible = shown.length > 0 && !beaming && !this.debugHidden;
    if (beaming && !this.debugHidden) {
      const dir = this.v.subVectors(this.beamTo, this.beamFrom);
      const len = dir.length();
      this.beam.position.copy(this.beamFrom);
      this.beam.quaternion.setFromUnitVectors(this.up, dir.normalize());
      this.beam.scale.set(1, Math.max(1e-3, len), 1);
      this.beamMat.uniforms.uA.value = a;
      this.beam.visible = true;
    } else {
      this.beam.visible = false;
    }
  }

  /** The dots, pebbles and dust over the fighters in `shown`. */
  private placeLife(nowS: number): void {
    const n = this.shown.length;
    const dust = this.setting.wet ? 0 : XRAY_DUST;
    let pebble = n;
    let puff = n + n * XRAY_PEBBLES;
    this.shown.forEach(({ r, id, s, alpha }, k) => {
      const rt = this.routes[r];
      const stir = figureStir(id, nowS);
      const [x, z] = this.soilPoint(rt, r, s);
      this.dotMatrix(x, z);
      this.dots.setMatrixAt(k, this.m4);
      this.dotsAlpha.setX(k, alpha);
      this.life.setMatrixAt(k, this.m4);
      this.lifeData.setXYZ(k, 0, alpha, stir.up);
      // What jumped stays where he was when it did: the next stir starts where he is then.
      const [ax, az] = this.soilPoint(rt, r, figureAlongRoute(id, r, rt.length, stir.sinceS).s);
      for (let i = 0; i < XRAY_PEBBLES + dust; i++) {
        const isDust = i >= XRAY_PEBBLES;
        const h = hash01(id * 613 + i * 97);
        const g = hash01(id * 811 + i * 53 + 5);
        const turn = h * Math.PI * 2;
        const out = (0.12 + 0.34 * g) * (isDust ? 0.6 + 0.7 * stir.age : 1);
        const px = ax + Math.cos(turn) * out;
        const pz = az + Math.sin(turn) * out;
        const size = isDust ? 0.17 + 0.2 * stir.age : 0.022 + 0.024 * h;
        const rise = isDust ? 0.1 + (0.2 * h + 0.1) * stir.age : size + 0.34 * stir.up * hash01(id * 409 + i * 31);
        this.m4.makeBasis(RIGHT, SCREEN_UP, TO_CAM).scale(this.v.set(size, size, 1));
        this.m4.setPosition(px, this.groundY(px, pz) + rise, pz);
        const at = isDust ? puff++ : pebble++;
        this.life.setMatrixAt(at, this.m4);
        this.lifeData.setXYZ(at, isDust ? 2 : 1, alpha * (isDust ? 0.17 * stir.up ** 0.7 : 1), 0);
      }
    });
    this.dots.count = n;
    this.life.count = n * (1 + XRAY_PEBBLES + dust);
    this.dots.instanceMatrix.needsUpdate = true;
    this.life.instanceMatrix.needsUpdate = true;
    this.dotsAlpha.needsUpdate = true;
    this.lifeData.needsUpdate = true;
  }

  /** Where arc length `s` lies in the middle of the drawn dip. */
  private soilPoint(rt: RouteGeom, r: number, s: number): [number, number] {
    const [x, z] = pointAt(rt, s);
    const [tx, tz] = tangentAt(rt, s);
    const u = soilMiddle(r, s) * 0.6;
    return [x - tz * u, z + tx * u];
  }

  /** `m4` as a square lying on the ground's own slope at (x, z), its y toward -z so that it faces up. */
  private dotMatrix(x: number, z: number): void {
    const e = 0.3;
    const gx = (this.groundY(x + e, z) - this.groundY(x - e, z)) / (2 * e);
    const gz = (this.groundY(x, z + e) - this.groundY(x, z - e)) / (2 * e);
    const h = DOT_HALF;
    // prettier-ignore
    this.m4.set(
      h, 0, -gx, x,
      gx * h, -gz * h, 1, this.groundY(x, z) + 0.04,
      0, -h, -gz, z,
      0, 0, 0, 1
    );
  }

  /** How many meshes would be submitted this frame (each is one draw). */
  get drawCalls(): number {
    let n = 0;
    this.group.traverseVisible((o) => {
      if ((o as THREE.Mesh).isMesh) n++;
    });
    return n;
  }

  /** The `tunnel-xray` debug layer. Returns the meshes it governs (5). */
  setDebugHidden(hidden: boolean): number {
    this.debugHidden = hidden;
    this.applyDebugHidden();
    if (hidden) for (const m of [this.life, this.dots, this.beam]) m.visible = false;
    return 5;
  }

  private applyDebugHidden(): void {
    const show = this.anyLit && !this.debugHidden;
    if (this.soil) this.soil.visible = show;
    if (this.marks) this.marks.visible = show;
  }

  private disposeRouteMeshes(): void {
    for (const m of [this.soil, this.marks]) {
      if (!m) continue;
      this.group.remove(m);
      m.geometry.dispose();
    }
    this.soil = null;
    this.marks = null;
  }

  dispose(): void {
    this.disposeRouteMeshes();
    this.soilTex.dispose();
    for (const m of [this.life, this.dots]) {
      m.geometry.dispose();
      m.dispose();
    }
    this.beam.geometry.dispose();
    for (const m of [this.soilMat, this.marksMat, this.lifeMat, this.dotsMat, this.beamMat]) m.dispose();
  }
}

/** One screen pixel in world units at `zoom`: one number for the whole orthographic frame. */
export function xrayPixelWorld(zoom: number): number {
  return 1 / (SILHOUETTE_PX_PER_WORLD_UNIT * Math.max(zoom, 1e-3));
}

/** Toward the camera, and the screen's own right and up: all fixed for the whole game. */
const TO_CAM = VIEW_DIRECTION.clone().normalize();
const RIGHT = new THREE.Vector3(1, 0, -1).normalize();
const SCREEN_UP = new THREE.Vector3().crossVectors(TO_CAM, RIGHT).normalize();

interface SoilRow {
  readonly u: number;
  readonly v: number;
  readonly du: number;
  readonly dv: number;
}

function sampleAt(rt: RouteGeom, s: number): { i: number; j: number; w: number } {
  const n = rt.xy.length / 2;
  const f = (Math.min(rt.length, Math.max(0, s)) / Math.max(rt.length, 1e-6)) * (n - 1);
  const i = Math.min(n - 1, Math.floor(f));
  return { i, j: Math.min(n - 1, i + 1), w: f - i };
}

function tangentAt(rt: RouteGeom, s: number): [number, number] {
  const { i, j, w } = sampleAt(rt, s);
  const x = rt.tangents[i * 2] * (1 - w) + rt.tangents[j * 2] * w;
  const z = rt.tangents[i * 2 + 1] * (1 - w) + rt.tangents[j * 2 + 1] * w;
  const l = Math.hypot(x, z) || 1;
  return [x / l, z / l];
}

/** The route at `s`, straight on past its two ends. */
function pointAt(rt: RouteGeom, s: number): [number, number] {
  const { i, j, w } = sampleAt(rt, s);
  const past = s < 0 ? s : Math.max(0, s - rt.length);
  const [tx, tz] = past === 0 ? [0, 0] : tangentAt(rt, s);
  return [rt.xy[i * 2] * (1 - w) + rt.xy[j * 2] * w + tx * past, rt.xy[i * 2 + 1] * (1 - w) + rt.xy[j * 2 + 1] * w + tz * past];
}

/**
 * Where the world point (x, z) lies in a route's own frame: arc length `s`, straight on past the ends, and `u` across it.
 * The inverse of `drape`'s own placing.
 */
function routeFrame(rt: RouteGeom, x: number, z: number): [number, number] {
  let s = (nearestSample(rt.xy, x, z) / Math.max(1, rt.xy.length / 2 - 1)) * rt.length;
  for (let k = 0; k < 8; k++) {
    const [px, pz] = pointAt(rt, s);
    const [tx, tz] = tangentAt(rt, s);
    s += Math.min(0.5, Math.max(-0.5, (x - px) * tx + (z - pz) * tz));
  }
  const [px, pz] = pointAt(rt, s);
  const [tx, tz] = tangentAt(rt, s);
  return [s, (z - pz) * tx - (x - px) * tz];
}

/** A route's centre line, boxed and grown by `by`: min x, min z, max x, max z. */
function boundsOf(rt: RouteGeom, by: number): [number, number, number, number] {
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < rt.xy.length; i += 2) {
    box[0] = Math.min(box[0], rt.xy[i] - by);
    box[1] = Math.min(box[1], rt.xy[i + 1] - by);
    box[2] = Math.max(box[2], rt.xy[i] + by);
    box[3] = Math.max(box[3], rt.xy[i + 1] + by);
  }
  return box;
}

/** Whether `a`'s strip reaches onto `b`'s anywhere. */
function soilReaches(a: RouteGeom, b: RouteGeom): boolean {
  const box = boundsOf(b, SOIL_HALF * 2 + SOIL_RUN);
  const reach = boundsOf(a, SOIL_HALF + SOIL_RUN);
  if (reach[0] > box[2] || reach[2] < box[0] || reach[1] > box[3] || reach[3] < box[1]) return false;
  for (let s = -SOIL_RUN; s <= a.length + SOIL_RUN; s += XRAY_STEP) {
    const [x, z] = pointAt(a, s);
    const [tx, tz] = tangentAt(a, s);
    for (let j = 0; j < ACROSS; j++) {
      const u = ((j / (ACROSS - 1)) * 2 - 1) * SOIL_HALF;
      const px = x - tz * u;
      const pz = z + tx * u;
      if (px < box[0] || px > box[2] || pz < box[1] || pz > box[3]) continue;
      const [bs, bu] = routeFrame(b, px, pz);
      if (Math.abs(bu) < SOIL_HALF && bs > -SOIL_RUN && bs < b.length + SOIL_RUN) return true;
    }
  }
  return false;
}

/** For each route, the routes whose strips its own crosses or runs onto, at most `XRAY_SOIL_SLOTS` of them. */
function soilPartners(routes: readonly RouteGeom[]): number[][] {
  const partners = routes.map((): number[] => []);
  for (let a = 0; a < routes.length; a++) {
    for (let b = a + 1; b < routes.length; b++) {
      if (!soilReaches(routes[a], routes[b]) && !soilReaches(routes[b], routes[a])) continue;
      partners[a].push(b);
      partners[b].push(a);
    }
  }
  return partners.map((p) => p.slice(0, XRAY_SOIL_SLOTS));
}

/** Where segments ab and cd cross, on the ground, or null. */
function crossingOf(a: THREE.Vector2, b: THREE.Vector2, c: THREE.Vector2, d: THREE.Vector2): THREE.Vector2 | null {
  const den = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
  if (Math.abs(den) < 1e-12) return null;
  const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / den;
  const u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? new THREE.Vector2(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t) : null;
}

/**
 * GH-3299: on the inside of a tight corner a strip's edge runs back over itself in a small loop, which lays the soil on itself
 * and darkens it twice. Each such loop, in each of the `k` columns, is shrunk to the point where the edge crosses itself.
 */
function trimLoops(pos: Float32Array, rows: number, k: number, groundY: (x: number, y: number) => number): void {
  for (let j = 0; j < k; j++) {
    const line = Array.from({ length: rows }, (_, i) => new THREE.Vector2(pos[(i * k + j) * 3], pos[(i * k + j) * 3 + 2]));
    for (let i = 0; i + 3 < rows; i++) {
      for (let q = Math.min(rows - 2, i + LOOP_ROWS); q >= i + 2; q--) {
        const at = crossingOf(line[i], line[i + 1], line[q], line[q + 1]);
        if (at === null) continue;
        for (let n = i + 1; n <= q; n++) {
          line[n].copy(at);
          pos.set([at.x, groundY(at.x, at.y) + 0.03, at.y], (n * k + j) * 3);
        }
        i = q;
        break;
      }
    }
  }
}

/**
 * Rows of `across.length` vertices every step along a route and `run` past its ends, lying on the drawn ground. With `trim`,
 * the loops a tight corner makes are closed (`trimLoops`).
 */
function drape(rt: RouteGeom, r: number, run: number, across: readonly number[], groundY: (x: number, y: number) => number, trim = false): { g: THREE.BufferGeometry; su: number[] } {
  const rows = Math.max(2, Math.ceil((rt.length + run * 2) / XRAY_STEP) + 1);
  const k = across.length;
  const pos = new Float32Array(rows * k * 3);
  const aS = new Float32Array(rows * k);
  const su: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < rows; i++) {
    const s = -run + ((rt.length + run * 2) * i) / (rows - 1);
    const [x, z] = pointAt(rt, s);
    const [tx, tz] = tangentAt(rt, s);
    for (let j = 0; j < k; j++) {
      const v = i * k + j;
      const px = x - tz * across[j];
      const pz = z + tx * across[j];
      pos.set([px, groundY(px, pz) + 0.03, pz], v * 3);
      aS[v] = s;
      su.push(s, across[j]);
      if (i > 0 && j > 0) idx.push(v - k - 1, v - k, v - 1, v - k, v, v - 1);
    }
  }
  if (trim) trimLoops(pos, rows, k, groundY);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aS', new THREE.BufferAttribute(aS, 1));
  g.setAttribute('aRoute', new THREE.BufferAttribute(new Float32Array(rows * k).fill(r), 1));
  g.setIndex(idx);
  return { g, su };
}

/** One route's soil: its own place in the texture. */
function stripGeometry(rt: RouteGeom, r: number, groundY: (x: number, y: number) => number, row: SoilRow): THREE.BufferGeometry {
  const across = Array.from({ length: ACROSS }, (_, j) => ((j / (ACROSS - 1)) * 2 - 1) * SOIL_HALF);
  const { g, su } = drape(rt, r, SOIL_RUN, across, groundY, true);
  const n = su.length / 2;
  // aMap: texture u, v; across in half widths; the route's own length.
  const map = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const s = su[i * 2];
    const u = su[i * 2 + 1];
    map.set(
      [row.u + ((s + SOIL_RUN) / (rt.length + SOIL_RUN * 2)) * row.du, row.v + ((u + SOIL_HALF) / (SOIL_HALF * 2)) * row.dv, u / SOIL_HALF, rt.length],
      i * 4
    );
  }
  g.setAttribute('aMap', new THREE.BufferAttribute(map, 4));
  return g;
}

/** A strip's crossings, a vertex at a time: `pair`, the crossing routes (-1 for none) and their lengths; `other`, arc length and across (half widths) in each crossing route's own frame. */
interface SoilCrossing {
  readonly pair: Float32Array;
  readonly other: Float32Array;
}

function soilCrossings(routes: readonly RouteGeom[], soils: readonly THREE.BufferGeometry[]): SoilCrossing[] {
  const partners = soilPartners(routes);
  return soils.map((g, r) => {
    const pos = g.getAttribute('position');
    const pair = new Float32Array(pos.count * 4);
    const other = new Float32Array(pos.count * 4);
    for (let i = 0; i < pos.count; i++) {
      for (let k = 0; k < XRAY_SOIL_SLOTS; k++) {
        const q = partners[r][k];
        pair[i * 4 + k] = q ?? -1;
        pair[i * 4 + 2 + k] = q === undefined ? 0 : routes[q].length;
        if (q === undefined) continue;
        const [os, ou] = routeFrame(routes[q], pos.getX(i), pos.getZ(i));
        other.set([os, Math.min(4, Math.max(-4, ou / SOIL_HALF))], i * 4 + k * 2);
      }
    }
    return { pair, other };
  });
}

function markAttrs(g: THREE.BufferGeometry, kind: number | Float32Array, p: Float32Array, open: number, turn: number): THREE.BufferGeometry {
  const n = g.getAttribute('position').count;
  const end = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) end.set([open, turn], i * 2);
  g.setAttribute('aKind', new THREE.BufferAttribute(typeof kind === 'number' ? new Float32Array(n).fill(kind) : kind, 1));
  g.setAttribute('aP', new THREE.BufferAttribute(p, 2));
  g.setAttribute('aEnd', new THREE.BufferAttribute(end, 2));
  return g;
}

/** The narrow strip the discovery sweep's edge runs along. */
function sweepGeometry(rt: RouteGeom, r: number, groundY: (x: number, y: number) => number): THREE.BufferGeometry {
  const { g, su } = drape(rt, r, 0, [-0.6, 0, 0.6], groundY);
  const p = new Float32Array(su.length);
  for (let i = 0; i < su.length; i += 2) p[i] = su[i + 1];
  return markAttrs(g, 0, p, 1, 0);
}

/** One clod of spoil, a unit across: every clod in every heap is this, turned and sized. */
const CLOD = new THREE.DodecahedronGeometry(1, 0).getAttribute('position');

/**
 * One end of a route: the shaft's square on the ground, and beside it a heap of the earth that came out of it. The clods are drawn
 * without writing depth, so they are laid down farthest first -- once, because the camera only ever looks from one side.
 */
function endGeometry(rt: RouteGeom, r: number, end: 0 | 1, groundY: (x: number, y: number) => number): THREE.BufferGeometry {
  const s = end === 0 ? 0 : rt.length;
  const [cx, cz] = pointAt(rt, s);
  const [tx, tz] = tangentAt(rt, s);
  const pos: number[] = [];
  const p: number[] = [];
  const kind: number[] = [];
  // The shaft: a grid, so it lies on a slope.
  const half = 0.75;
  const cells = 4;
  for (let i = 0; i < cells; i++) {
    for (let j = 0; j < cells; j++) {
      const at = (a: number, b: number): [number, number] => [-half + (2 * half * a) / cells, -half + (2 * half * b) / cells];
      for (const [x, z] of [at(i, j), at(i, j + 1), at(i + 1, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)]) {
        pos.push(cx + x, groundY(cx + x, cz + z) + 0.05, cz + z);
        p.push(x, z);
        kind.push(1);
      }
    }
  }
  // The heap: on whichever side of the route is farther from the eye, so it never hides the hole.
  const away = -tz + tx > 0 ? -1 : 1;
  const hx = cx - tz * away * 0.85;
  const hz = cz + tx * away * 0.85;
  const seed = r * 97 + end * 41;
  const clods = Array.from({ length: 34 }, (_, i) => {
    const turn = hash01(seed + i * 7) * Math.PI * 2;
    const d = Math.sqrt(hash01(seed + i * 13 + 1)) * 0.42;
    const x = hx + Math.cos(turn) * d * 1.25;
    const z = hz + Math.sin(turn) * d;
    return { x, y: groundY(x, z) + Math.max(0, 0.26 * (1 - d / 0.44)), z, size: 0.07 + 0.08 * hash01(seed + i * 19 + 2), i };
  }).sort((a, b) => a.x * TO_CAM.x + a.y * TO_CAM.y + a.z * TO_CAM.z - (b.x * TO_CAM.x + b.y * TO_CAM.y + b.z * TO_CAM.z));
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const nor = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const turned = new THREE.Matrix4();
  const tilt = new THREE.Euler();
  for (const c of clods) {
    turned.makeRotationFromEuler(tilt.set(c.i, c.i * 2.1, c.i * 0.7)).scale(nor.setScalar(c.size));
    for (let t = 0; t < CLOD.count; t += 3) {
      for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(CLOD, t + k).applyMatrix4(turned);
      nor.crossVectors(ab.subVectors(v[1], v[0]), ac.subVectors(v[2], v[0])).normalize();
      if (nor.dot(TO_CAM) <= 0) continue;
      // The side light (`SUN_DIRECTION`) and the sky.
      const light = 0.3 + 0.75 * Math.max(0, nor.x * -0.406 + nor.y * 0.819 + nor.z * 0.406);
      for (const w of v) {
        pos.push(w.x + c.x, w.y + c.y, w.z + c.z);
        p.push(light, c.i % 4 === 0 ? 0 : 0.7);
        kind.push(2);
      }
    }
  }
  const n = pos.length / 3;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('aS', new THREE.BufferAttribute(new Float32Array(n).fill(s), 1));
  g.setAttribute('aRoute', new THREE.BufferAttribute(new Float32Array(n).fill(r), 1));
  g.setIndex(Array.from({ length: n }, (_, i) => i));
  // A mouth is a hole from the start, a vent once it is dug through (`setVentOpen`).
  return markAttrs(g, new Float32Array(kind), new Float32Array(p), end === 0 ? 1 : 0, r * 1.9 + end * 3.1);
}
