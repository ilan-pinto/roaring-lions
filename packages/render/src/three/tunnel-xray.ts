/**
 * GH-471: the x-ray reveal of an identified tunnel -- the GPU half. The rules
 * (when a route draws, how it fades, the discovery sweep, where a fighter
 * stands) live in `./tunnel-xray-state.ts` and are tested there as numbers.
 *
 * ## What draws (GH-3098, the lead's pick of 24 Dec 2026: "mock C")
 *
 *  - the COURSE: a flat strip that always faces the camera, 0.62 tile under
 *    the drawn ground, along a 3-tile moving average of the surface and never
 *    closer than a gallery height to it, so it neither climbs a cliff face nor
 *    breaks through a crest. A 2 px pale edge in a dark casing runs all round
 *    it; inside, a shadowed ceiling side falls to a dim stone floor, which is
 *    what makes it read as dug OUT rather than laid ON. It is never narrower
 *    than 5 px either side, so it survives the far end of the zoom;
 *  - a SHAFT from the course up to the surface at the mouth and at the vent,
 *    merged into the course's geometry;
 *  - a WELL on the surface at each end: a kerb ring and a round hole whose
 *    wall is found by parallax. The vent's is larger and breathes, because
 *    that is where fighters come up, and it is a hole only once the vent is
 *    open. With a building between it and the eye, the ring alone, at half
 *    strength: a black hole in a roof would be a lie;
 *  - one FIGURE per fighter inside an identified route, solid, with a dark
 *    outline (the same geometry inflated, in the same draw);
 *  - for 1.2 s after a first discovery, a BEAM from the finder down to the
 *    point of the route it found.
 *
 * A route nobody watches any more turns into a REMEMBERED one within 2 s:
 * dashed edges, no fill, no fighters (`XrayRouteClock.remembered`).
 *
 * ## Pixels are world units here
 *
 * The camera is orthographic at one fixed direction, so a screen pixel is one
 * world length for the whole frame (`uPx`, set per frame from the zoom) and
 * "sideways on the screen" is a fixed world direction per vertex (`aSide`).
 * That is why no shader reads the viewport or a derivative, and why the two
 * backends share every line of the maths.
 *
 * ## Through the ground, never over a unit
 *
 * The course and the figures use the occlusion silhouette's own flags
 * (`SILHOUETTE_MATERIAL_FLAGS`, `units/silhouette.ts`): `GreaterDepth`, so a
 * fragment draws only where something already in the depth buffer is
 * NEARER -- the ground over it, or a roof or ridge in front of it, which the
 * lead accepted (decision 3, 2026-10-08) -- plus the unit stencil, so a unit
 * standing on the route is never painted over. The wells take the stencil and
 * no depth test: they lie on the surface, among the scatter and timber there.
 *
 * Fog is a post pass that dims by the GROUND's position in front of a pixel,
 * so the course under unexplored ground is dimmed with it (decision 3).
 *
 * ## Cost
 *
 * At most FOUR draw calls whatever the number of routes or fighters: one
 * merged course-and-shafts mesh, one well mesh, one figure InstancedMesh and
 * the beam while it shows -- and NONE while no route is identified. Per-route state rides in uniform arrays indexed
 * by an `aRoute` attribute. None of it reaches the shadow or AO passes. A
 * map with no tunnel draws nothing at all.
 *
 * Colour comes in as palette-resolved hex from the caller and is linearised
 * here (`hexToLinear`): the output pass encodes once.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hexToLinear } from './terrain/shared';
import { SILHOUETTE_MATERIAL_FLAGS, SILHOUETTE_PX_PER_WORLD_UNIT } from './units/silhouette';
import { VIEW_DIRECTION } from './camera';
import {
  TUNNEL_XRAY_BEAM_RENDER_ORDER,
  TUNNEL_XRAY_FIGURE_RENDER_ORDER,
  TUNNEL_XRAY_RENDER_ORDER,
  TUNNEL_XRAY_WELL_RENDER_ORDER,
} from './units/render-order';
import { XrayRouteClock, XRAY_MAX_FIGURES, XRAY_MAX_ROUTES, figureAlongRoute, nearestSample } from './tunnel-xray-state';
import type { Ops } from './fog-ops';

/** Bore centre below the drawn ground, world units (1 tile = 1 wu = 3 m). */
export const XRAY_BORE_DEPTH = 0.62;
/** Half-height of the gallery, ~1.7 m floor to crown: how far under the ground it must stay and where its floor is. */
const RV = 0.28;
/** Route sampling step, tiles. */
export const XRAY_STEP = 0.25;
/** Half window, in samples, over which a corner of the route is rounded for drawing (1.25 tiles): a strip as wide as this one
 *  would lap over itself on the inside of a hard corner. */
const ROUND = 5;
/** How far the course runs on past the middle of each shaft, tiles, so its closed end stands round it. */
const END_RUN = 0.3;
/** Moving-average half window over the ground, in samples (1.5 tiles). */
const SMOOTH = 6;

/** Palette keys, resolved by the caller through `resolveColor`. */
export const XRAY_COLOR_KEYS = {
  rim: 'vfx.interceptor',
  core: 'shadow.1',
  floor: 'limestone.5',
  hot: 'vfx.white_hot',
  figure: 'team.hostile',
} as const;

export type XrayColors = Record<keyof typeof XRAY_COLOR_KEYS, string>;

/** How bright the stone inside stands, by time of day: it is unlit, so without this it would glow at dusk. */
export const XRAY_FLOOR_LIGHT = { dawn: 0.55, day: 1, dusk: 0.4 } as const;

/**
 * GH-943 P3 (T9): the x-ray's per-fragment maths, written ONCE against `Ops<T>` for the node twin (`tunnel-xray.node.ts`), which gets
 * it as a value (`material-maths.ts`'s `xray` slot); the vitest runs the same bodies on numbers. The GLSL below is pinned to these
 * constants by `tunnel-xray.node.test.ts`. Three places where the text differs, none in value:
 *  - `smoothstep(f + 0.4, f - 0.4, d)` has its edges REVERSED, which WGSL does not define. It is written `1 - smoothstep(f - 0.4,
 *    f + 0.4, d)`, which is the same curve (smoothstep(1 - t) = 1 - smoothstep(t)).
 *  - `pow(x, 2.0)` of a signed value is `x * x` (WGSL's `pow` is undefined for a negative base).
 *  - the well's ray is written out by component, since `Ops` has no vectors.
 */

/** The reveal front on route arc length `s`: distance from the sweep's origin, the fade behind the front, and the gaussian edge ON it. */
export function xrayRevealOps<T>(o: Ops<T>, s: T, origin: T, front: T, flash: T): { d: T; revealed: T; edge: T } {
  const d = o.abs(o.sub(s, origin));
  const revealed = o.sub(o.lit(1), o.smoothstep(o.sub(front, o.lit(0.4)), o.add(front, o.lit(0.4)), d));
  const k = o.mul(o.sub(front, d), o.lit(2.2));
  const edge = o.mul(o.exp(o.sub(o.lit(0), o.mul(k, k))), flash);
  return { d, revealed, edge };
}

/** Half the course's drawn width, world units: 0.28 tile, never under 5 px, plus the 2 px of dark casing. `px` is a screen pixel. */
export function xrayHalfWidthOps<T>(o: Ops<T>, px: T): T {
  return o.add(o.max(o.lit(0.28), o.mul(px, o.lit(5))), o.mul(px, o.lit(2)));
}

/** What a style's fragment hands the output: linear rgb, alpha, and `keep` (1 draws, 0 is the shader's `discard`). */
export interface XrayOut<T> {
  readonly rgb: T;
  readonly a: T;
  readonly keep: T;
}

export interface XrayTubeIn<T> {
  /** The route's strength and memory, then the reveal's terms (`xrayRevealOps`). */
  readonly st: T;
  readonly mem: T;
  readonly revealed: T;
  readonly edge: T;
  readonly flash: T;
  /** Arc length, and 1 on a shaft. */
  readonly s: T;
  readonly kind: T;
  /** Across the strip: -1 to 1 edge to edge, and the same turned so that +1 is the edge the ceiling shades, the upper one on the screen. */
  readonly across: T;
  readonly upper: T;
  /** Distance to the strip's two closed ends as the camera sees it, world units (far away on a shaft). */
  readonly end0: T;
  readonly end1: T;
  /** One screen pixel, world units. */
  readonly px: T;
  readonly amb: T;
  readonly rim: T;
  readonly core: T;
  readonly floor: T;
  readonly hot: T;
}

/** The course and its shafts. */
export function xrayTubeOps<T>(o: Ops<T>, i: XrayTubeIn<T>): XrayOut<T> {
  const lit = (n: number): T => o.lit(n);
  const px = (n: number): T => o.mul(i.px, lit(n));
  const side = o.mul(xrayHalfWidthOps(o, i.px), o.sub(lit(1), o.abs(i.across)));
  const end = o.min(i.end0, i.end1);
  const e = o.min(side, end);
  const casing = o.sub(lit(1), o.smoothstep(px(1.2), px(2), e));
  const line = o.mul(o.sub(lit(1), o.smoothstep(px(3.6), px(4.4), e)), o.sub(lit(1), casing));
  const up = o.clamp01(o.add(o.mul(i.upper, lit(0.5)), lit(0.5)));
  // Remembered: dashes along the two long edges; the closed ends and the shafts stay whole, so the shape still reads.
  const solid = o.max(i.kind, o.step(end, side));
  const dash = o.mix(lit(1), o.max(solid, o.step(o.fract(o.div(i.s, lit(0.6))), lit(0.58))), i.mem);
  // The ceiling side in shadow, the floor a dim stone.
  const inner = o.mix(o.mul(i.floor, o.mul(lit(0.62), i.amb)), o.mul(i.core, lit(0.7)), o.smoothstep(lit(0.12), lit(0.62), up));
  const fill = o.mul(o.mix(lit(0.8), lit(0.88), up), o.sub(lit(1), i.mem));
  const base = o.mix(o.mix(inner, i.core, casing), i.rim, line);
  const caseA = o.mul(o.mul(lit(0.6), o.smoothstep(lit(0), px(1), e)), dash);
  const a0 = o.mix(o.mix(fill, caseA, casing), o.mul(lit(0.95), dash), line);
  const shown = o.mul(i.st, i.revealed);
  const gain = o.add(o.add(lit(1), o.mul(lit(1.4), i.edge)), o.mul(o.mul(lit(0.4), i.flash), i.revealed));
  return {
    rgb: o.mul(o.mix(base, i.hot, o.clamp01(i.edge)), gain),
    a: o.max(o.mul(a0, shown), o.mul(i.edge, lit(0.9))),
    keep: o.max(o.step(lit(0.003), shown), o.step(lit(0.01), i.edge)),
  };
}

export interface XrayWellIn<T> {
  readonly st: T;
  readonly mem: T;
  readonly d: T;
  readonly front: T;
  readonly flash: T;
  /** 1 at the vent. */
  readonly kind: T;
  readonly time: T;
  /** From the well's middle along the ground, tiles. */
  readonly x: T;
  readonly z: T;
  /** 1 where a building stands between the well and the eye; 1 where there is a hole to see. */
  readonly covered: T;
  readonly open: T;
  readonly px: T;
  readonly amb: T;
  /** Unit vector toward the camera. */
  readonly camX: T;
  readonly camY: T;
  readonly camZ: T;
  readonly rim: T;
  readonly core: T;
  readonly floor: T;
  readonly hot: T;
}

/** A shaft's mouth on the surface: the kerb ring, and through it the wall of the well by parallax. */
export function xrayCollarOps<T>(o: Ops<T>, i: XrayWellIn<T>): XrayOut<T> {
  const lit = (n: number): T => o.lit(n);
  const below = (e: T, w: T, v: T): T => o.sub(lit(1), o.smoothstep(o.sub(e, w), o.add(e, w), v));
  const over = (e: T, w: T, v: T): T => o.smoothstep(o.sub(e, w), o.add(e, w), v);
  // A screen pixel on the ground, which the camera sees at a slant.
  const px = o.add(o.mul(i.px, lit(1.265)), lit(0.001));
  const hr = lit(0.3);
  const k = o.mix(lit(1), lit(1.35), i.kind);
  const kerb = o.mul(k, lit(0.08));
  const kr = o.add(o.add(hr, kerb), o.mul(o.sub(k, lit(1)), hr));
  const m = o.length2(i.x, i.z);
  const hole = below(hr, px, m);
  const outer = below(kr, px, m);
  const ring = o.mul(over(o.sub(kr, o.max(kerb, o.mul(px, lit(2.4)))), px, m), outer);
  const casing = o.mul(below(o.add(kr, lit(0.05)), px, m), o.sub(lit(1), outer));
  // The ray down through this point meets the well's wall `t` along: its depth shades it, its side lights it.
  const dx = o.sub(lit(0), i.camX);
  const dz = o.sub(lit(0), i.camZ);
  const qa = o.add(o.mul(dx, dx), o.mul(dz, dz));
  const qb = o.add(o.mul(i.x, dx), o.mul(i.z, dz));
  const qc = o.sub(o.mul(m, m), o.mul(hr, hr));
  const t = o.div(o.sub(o.sqrt(o.max(o.sub(o.mul(qb, qb), o.mul(qa, qc)), lit(0))), qb), qa);
  const hitX = o.div(o.add(i.x, o.mul(dx, t)), hr);
  const stone = o.mul(i.floor, o.mul(i.amb, o.add(lit(0.55), o.mul(lit(0.45), hitX))));
  const wall = o.mix(stone, o.mul(i.core, lit(0.6)), o.clamp01(o.div(o.mul(i.camY, t), lit(0.55))));
  const breathe = o.selectLt(lit(0.5), i.kind, o.add(lit(0.65), o.mul(lit(0.35), o.sin(o.mul(i.time, lit(3.4))))), lit(0.95));
  const fill = o.mul(o.mul(o.mul(outer, i.open), o.sub(lit(1), i.covered)), o.sub(lit(1), i.mem));
  const dash = o.mix(lit(1), o.step(o.fract(o.mul(o.div(o.atan2(i.z, i.x), lit(6.28318)), lit(9))), lit(0.58)), i.mem);
  const rgb = o.mix(o.mix(i.core, wall, hole), i.rim, ring);
  const a0 = o.max(o.mul(fill, lit(0.95)), o.mul(o.max(o.mul(ring, breathe), o.mul(casing, lit(0.6))), dash));
  // Covered: never over half, and never brighter as a memory than it was in sight.
  const st = o.min(i.st, o.sub(lit(1), o.mul(i.covered, lit(0.5))));
  const a = o.mul(o.mul(a0, st), o.step(i.d, i.front));
  return { rgb: o.mix(rgb, i.hot, o.mul(o.mul(i.flash, lit(0.6)), ring)), a, keep: o.step(lit(0.01), a) };
}

/** A fighter in the gallery, solid in his team colour, and (`shell` 1) the dark outline round him. `alpha` is the instance's (`aAlpha`). */
export function xrayFigureOps<T>(o: Ops<T>, grazing: T, fig: T, core: T, shell: T, alpha: T): XrayOut<T> {
  const body = o.mul(fig, o.mix(o.lit(1.4), o.lit(0.85), o.clamp01(grazing)));
  return { rgb: o.mix(body, o.mul(core, o.lit(0.5)), shell), a: alpha, keep: o.step(o.lit(0.01), alpha) };
}

/** The outline's width round a fighter, screen pixels. */
export const XRAY_FIGURE_OUTLINE_PX = 1.3;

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
  centres: Float32Array; // xyz per sample
  xy: Float32Array; // xz per sample, for nearest-point search
  ends: readonly (readonly [number, number, number])[]; // the two wells: x, ground y, z
  tangents: Float32Array;
  length: number;
}

export class TunnelXray {
  readonly group = new THREE.Group();
  readonly clock = new XrayRouteClock();
  private readonly tubeMat: THREE.ShaderMaterial;
  private readonly collarMat: THREE.ShaderMaterial;
  private readonly figureMat: THREE.ShaderMaterial;
  private readonly beamMat: THREE.ShaderMaterial;
  private tube: THREE.Mesh | null = null;
  private collars: THREE.Mesh | null = null;
  readonly figures: THREE.InstancedMesh;
  private readonly figureAlpha: THREE.InstancedBufferAttribute;
  readonly beam: THREE.Mesh;
  private routes: RouteGeom[] = [];
  private readonly beamFrom = new THREE.Vector3();
  private readonly beamTo = new THREE.Vector3();
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly scale = new THREE.Vector3(1.32, 1.32, 1.32);
  /** `setDebugLayerVisible('tunnel-xray')`: held here because `update`
   *  rewrites the figures' and beam's `visible` every frame. */
  private debugHidden = false;
  /** Some route has strength (or a sweep) this frame. */
  private anyLit = false;

  /** `floorLight` is `XRAY_FLOOR_LIGHT` for the mission's time of day. */
  constructor(colors: XrayColors, floorLight = 1) {
    const lin = (h: string): THREE.Vector3 => new THREE.Vector3(...hexToLinear(h));
    const c = this.clock;
    const shared = {
      uRim: { value: lin(colors.rim) },
      uCore: { value: lin(colors.core) },
      uFloor: { value: lin(colors.floor) },
      uAmb: { value: floorLight },
      uPx: { value: xrayPixelWorld(1) },
      uHot: { value: lin(colors.hot) },
      uTime: { value: 0 },
      uToCam: { value: VIEW_DIRECTION.clone().normalize() },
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
    this.tubeMat = new THREE.ShaderMaterial({
      // GH-943 P3 (T1): the legacy name the node twin table and the census key it by (`material-names.ts`); no program moves.
      name: 'rl-xray-tube',
      ...SILHOUETTE_MATERIAL_FLAGS,
      // The strip keeps one hand to the camera (`stripGeometry`), so its front is always toward it.
      side: THREE.FrontSide,
      uniforms: shared,
      vertexShader: /* glsl */ `
        attribute float aS; attribute float aRoute; attribute float aKind;
        attribute vec3 aSide; attribute vec2 aAcross; attribute vec2 aEnd;
        uniform float uPx;
        varying float vS; varying float vKind; varying float vRoute; varying vec2 vAcross; varying vec2 vEnd;
        void main() {
          vS = aS; vKind = aKind; vRoute = aRoute; vAcross = aAcross; vEnd = aEnd;
          float halfWidth = max(0.28, uPx * 5.0) + uPx * 2.0;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position + aSide * aAcross.x * halfWidth, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uRim; uniform vec3 uCore; uniform vec3 uFloor; uniform vec3 uHot; uniform float uAmb; uniform float uPx;
        ${routeLookup}
        varying float vS; varying float vKind; varying float vRoute; varying vec2 vAcross; varying vec2 vEnd;
        void main() {
          float st; float o; float f; float fl; float mem;
          routeState(vRoute, st, o, f, fl, mem);
          float d = abs(vS - o);
          float revealed = smoothstep(f + 0.4, f - 0.4, d);
          float edge = exp(-pow((f - d) * 2.2, 2.0)) * fl;
          if (st * revealed < 0.003 && edge < 0.01) discard;
          float halfWidth = max(0.28, uPx * 5.0) + uPx * 2.0;
          float side = halfWidth * (1.0 - abs(vAcross.x));
          float end = min(vEnd.x, vEnd.y);
          float e = min(side, end);
          float casing = 1.0 - smoothstep(uPx * 1.2, uPx * 2.0, e);
          float line = (1.0 - smoothstep(uPx * 3.6, uPx * 4.4, e)) * (1.0 - casing);
          float up = clamp(vAcross.y * 0.5 + 0.5, 0.0, 1.0);
          float solid = max(vKind, step(end, side));
          float dash = mix(1.0, max(solid, step(fract(vS / 0.6), 0.58)), mem);
          vec3 inner = mix(uFloor * 0.62 * uAmb, uCore * 0.7, smoothstep(0.12, 0.62, up));
          float fill = mix(0.8, 0.88, up) * (1.0 - mem);
          vec3 col = mix(mix(inner, uCore, casing), uRim, line);
          float a = mix(mix(fill, 0.6 * smoothstep(0.0, uPx, e) * dash, casing), 0.95 * dash, line);
          col = mix(col, uHot, clamp(edge, 0.0, 1.0));
          a = max(a * st * revealed, edge * 0.9);
          gl_FragColor = vec4(col * (1.0 + 1.4 * edge + 0.4 * fl * revealed), a);
        }`,
    });
    this.collarMat = new THREE.ShaderMaterial({
      // GH-943 P3 (T1): the legacy name the node twin table and the census key it by (`material-names.ts`); no program moves.
      name: 'rl-xray-collar',
      ...SILHOUETTE_MATERIAL_FLAGS,
      depthTest: false,
      uniforms: shared,
      vertexShader: /* glsl */ `
        attribute float aRoute; attribute float aKind; attribute float aS; attribute vec2 aP; attribute vec2 aFlag;
        varying float vRoute; varying float vKind; varying float vS; varying vec2 vP; varying vec2 vFlag;
        void main() { vRoute = aRoute; vKind = aKind; vS = aS; vP = aP; vFlag = aFlag;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uRim; uniform vec3 uCore; uniform vec3 uFloor; uniform vec3 uHot; uniform vec3 uToCam;
        uniform float uTime; uniform float uAmb; uniform float uPx;
        ${routeLookup}
        varying float vRoute; varying float vKind; varying float vS; varying vec2 vP; varying vec2 vFlag;
        void main() {
          float st; float o; float f; float fl; float mem;
          routeState(vRoute, st, o, f, fl, mem);
          float px = uPx * 1.265 + 0.001;
          float k = mix(1.0, 1.35, vKind);
          float kerb = 0.08 * k;
          float kr = 0.3 + kerb + (k - 1.0) * 0.3;
          float m = length(vP);
          float hole = 1.0 - smoothstep(0.3 - px, 0.3 + px, m);
          float outer = 1.0 - smoothstep(kr - px, kr + px, m);
          float inner = kr - max(kerb, 2.4 * px);
          float ring = smoothstep(inner - px, inner + px, m) * outer;
          float casing = (1.0 - smoothstep(kr + 0.05 - px, kr + 0.05 + px, m)) * (1.0 - outer);
          vec2 down = -uToCam.xz;
          float qa = dot(down, down); float qb = dot(vP, down); float qc = m * m - 0.3 * 0.3;
          float t = (sqrt(max(qb * qb - qa * qc, 0.0)) - qb) / qa;
          vec3 stone = uFloor * uAmb * (0.55 + 0.45 * (vP.x + down.x * t) / 0.3);
          vec3 wall = mix(stone, uCore * 0.6, clamp(uToCam.y * t / 0.55, 0.0, 1.0));
          float breathe = vKind > 0.5 ? 0.65 + 0.35 * sin(uTime * 3.4) : 0.95;
          float fill = outer * vFlag.y * (1.0 - vFlag.x) * (1.0 - mem);
          float dash = mix(1.0, step(fract(atan(vP.y, vP.x) / 6.28318 * 9.0), 0.58), mem);
          vec3 col = mix(mix(uCore, wall, hole), uRim, ring);
          float a = max(fill * 0.95, max(ring * breathe, casing * 0.6) * dash);
          a *= min(st, 1.0 - vFlag.x * 0.5) * step(abs(vS - o), f);
          if (a < 0.01) discard;
          gl_FragColor = vec4(mix(col, uHot, fl * 0.6 * ring), a);
        }`,
    });
    this.figureMat = new THREE.ShaderMaterial({
      // GH-943 P3 (T1): the legacy name the node twin table and the census key it by (`material-names.ts`); no program moves.
      name: 'rl-xray-figure',
      ...SILHOUETTE_MATERIAL_FLAGS,
      side: THREE.FrontSide,
      uniforms: { uFig: { value: lin(colors.figure) }, uCore: shared.uCore, uToCam: shared.uToCam, uPx: shared.uPx },
      vertexShader: /* glsl */ `
        attribute float aAlpha; attribute float aShell; uniform vec3 uToCam; uniform float uPx;
        varying float vAlpha; varying float vShell; varying vec3 vN;
        void main() { vAlpha = aAlpha; vShell = aShell;
          vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
          vec3 flat_ = vN - uToCam * dot(vN, uToCam);
          vec3 push = flat_ / max(length(flat_), 1e-4) * (aShell * uPx * ${XRAY_FIGURE_OUTLINE_PX.toFixed(1)});
          gl_Position = projectionMatrix * viewMatrix * (modelMatrix * instanceMatrix * vec4(position, 1.0) + vec4(push, 0.0)); }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uFig; uniform vec3 uCore; uniform vec3 uToCam; varying float vAlpha; varying float vShell; varying vec3 vN;
        void main() {
          if (vAlpha < 0.01) discard;
          float grazing = 1.0 - abs(dot(vN, uToCam));
          vec3 body = uFig * mix(1.4, 0.85, clamp(grazing, 0.0, 1.0));
          gl_FragColor = vec4(mix(body, uCore * 0.5, vShell), vAlpha);
        }`,
    });
    const fig = figureGeometry();
    this.figureAlpha = new THREE.InstancedBufferAttribute(new Float32Array(XRAY_MAX_FIGURES), 1);
    fig.setAttribute('aAlpha', this.figureAlpha);
    this.figures = new THREE.InstancedMesh(fig, this.figureMat, XRAY_MAX_FIGURES);
    this.figures.count = 0;
    this.figures.visible = false;
    this.figures.frustumCulled = false;
    this.figures.renderOrder = TUNNEL_XRAY_FIGURE_RENDER_ORDER;
    this.group.add(this.figures);

    const beamGeo = new THREE.CylinderGeometry(0.035, 0.11, 1, 8, 1, true);
    beamGeo.translate(0, 0.5, 0);
    this.beamMat = new THREE.ShaderMaterial({
      // GH-943 P3 (T1): the legacy name the node twin table and the census key it by (`material-names.ts`); no program moves.
      name: 'rl-xray-beam',
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: { uRim: shared.uRim, uHot: shared.uHot, uA: { value: 0 } },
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

  /** Route geometry is load-time data: built once per route set. */
  build(routes: readonly XrayRoute[], groundY: (x: number, y: number) => number): void {
    this.disposeRouteMeshes();
    const tubes: THREE.BufferGeometry[] = [];
    const collars: THREE.BufferGeometry[] = [];
    this.routes = [];
    routes.slice(0, XRAY_MAX_ROUTES).forEach((route, r) => {
      const n = route.points.length;
      const centres = new Float32Array(n * 3);
      const xy = new Float32Array(n * 2);
      const tangents = new Float32Array(n * 2);
      // The window narrows to nothing at the ends, so the mouth and the vent stay exactly where they are.
      const plan = route.points.map((_, i): [number, number] => {
        const w = Math.min(ROUND, i, n - 1 - i);
        let sx = 0;
        let sy = 0;
        for (let j = i - w; j <= i + w; j++) {
          sx += route.points[j][0];
          sy += route.points[j][1];
        }
        return [sx / (2 * w + 1), sy / (2 * w + 1)];
      });
      const gy = plan.map(([x, y]) => groundY(x, y));
      for (let i = 0; i < n; i++) {
        const [x, y] = plan[i];
        let sum = 0;
        let cnt = 0;
        for (let j = Math.max(0, i - SMOOTH); j <= Math.min(n - 1, i + SMOOTH); j++) {
          sum += gy[j];
          cnt++;
        }
        centres[i * 3] = x;
        centres[i * 3 + 1] = Math.min(sum / cnt - XRAY_BORE_DEPTH, gy[i] - RV - 0.12);
        centres[i * 3 + 2] = y;
        xy[i * 2] = x;
        xy[i * 2 + 1] = y;
        const a = plan[Math.max(0, i - 1)];
        const b = plan[Math.min(n - 1, i + 1)];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        tangents[i * 2] = (b[0] - a[0]) / l;
        tangents[i * 2 + 1] = (b[1] - a[1]) / l;
      }
      const ends: [number, number, number][] = [];
      this.routes.push({ centres, xy, ends, tangents, length: route.length });
      tubes.push(courseGeometry(centres, route.length, r));
      for (const [end, kind] of [
        [0, 0],
        [n - 1, 1],
      ] as const) {
        const cx = centres[end * 3];
        const cz = centres[end * 3 + 2];
        const top = groundY(cx, cz);
        const s = kind === 0 ? 0 : route.length;
        ends.push([cx, top, cz]);
        tubes.push(shaftGeometry(cx, centres[end * 3 + 1] + END_RUN, top - 0.02, cz, r, s));
        collars.push(wellGeometry(cx, top + 0.03, cz, r, kind, s));
      }
    });
    if (tubes.length === 0) return;
    this.tube = new THREE.Mesh(mergeGeometries(tubes), this.tubeMat);
    this.tube.renderOrder = TUNNEL_XRAY_RENDER_ORDER;
    this.tube.frustumCulled = false;
    this.collars = new THREE.Mesh(mergeGeometries(collars), this.collarMat);
    this.collars.renderOrder = TUNNEL_XRAY_WELL_RENDER_ORDER;
    this.collars.frustumCulled = false;
    for (const g of [...tubes, ...collars]) g.dispose();
    this.group.add(this.tube, this.collars);
    this.applyDebugHidden();
  }

  /** Where route `r`'s mouth (0) or vent (1) opens: x, the drawn ground, z. Null for a route this has not built. */
  endAt(r: number, end: 0 | 1): readonly [number, number, number] | null {
    return this.routes[r]?.ends[end] ?? null;
  }

  /** What the well at an end may show, on the caller's 5 Hz refresh: a building between it and the eye, and whether there is a hole. */
  setEnd(r: number, end: 0 | 1, covered: boolean, open: boolean): void {
    const f = this.collars?.geometry.getAttribute('aFlag') as THREE.BufferAttribute | undefined;
    if (f === undefined || !this.routes[r]) return;
    const at = (r * 2 + end) * WELL_VERTICES;
    const c = covered ? 1 : 0;
    const h = open ? 1 : 0;
    if (f.getX(at) === c && f.getY(at) === h) return;
    for (let i = 0; i < WELL_VERTICES; i++) f.setXY(at + i, c, h);
    f.needsUpdate = true;
  }

  /** The `tunnelContact` identified event for side 0. `finder` is where the
   *  observer stands, in world tiles and lift, or null for a route found
   *  through its spoil. */
  discover(r: number, nowS: number, finder: { x: number; y: number; liftY: number } | null): void {
    const rt = this.routes[r];
    if (!rt) return;
    const n = rt.centres.length / 3;
    const i = finder ? nearestSample(rt.xy, finder.x, finder.y) : Math.floor(n / 2);
    const first = this.clock.discover(r, nowS, Math.min(rt.length, i * XRAY_STEP));
    if (first && finder) {
      this.beamFrom.set(finder.x, finder.liftY, finder.y);
      this.beamTo.set(rt.centres[i * 3], rt.centres[i * 3 + 1] + RV, rt.centres[i * 3 + 2]);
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
    this.tubeMat.uniforms.uTime.value = nowS;
    this.tubeMat.uniforms.uPx.value = xrayPixelWorld(zoom);
    // Nothing identified, nothing submitted: the course and wells are one
    // draw each only while some route has strength or a sweep in flight.
    let any = false;
    for (let r = 0; r < this.routes.length; r++) if (c.strength[r] > 0.003 || c.flash[r] > 0.01) any = true;
    this.anyLit = any;
    this.applyDebugHidden();
    let n = 0;
    for (const [r, id] of occupants) {
      const rt = this.routes[r];
      // A remembered route shows nobody: who is inside is a thing seen, not recalled.
      const alpha = rt ? c.strength[r] * (1 - c.remembered[r]) : 0;
      if (!rt || n >= XRAY_MAX_FIGURES || alpha < 0.01) continue;
      const p = figureAlongRoute(id, r, rt.length, nowS);
      if (!c.revealed(r, p.s)) continue;
      const ns = rt.centres.length / 3;
      const fi = (p.s / Math.max(rt.length, 1e-6)) * (ns - 1);
      const i0 = Math.min(ns - 1, Math.floor(fi));
      const i1 = Math.min(ns - 1, i0 + 1);
      const w = fi - i0;
      const x = rt.centres[i0 * 3] * (1 - w) + rt.centres[i1 * 3] * w;
      const y = rt.centres[i0 * 3 + 1] * (1 - w) + rt.centres[i1 * 3 + 1] * w - RV * 0.82;
      const z = rt.centres[i0 * 3 + 2] * (1 - w) + rt.centres[i1 * 3 + 2] * w;
      this.q.setFromAxisAngle(this.up, Math.atan2(rt.tangents[i0 * 2] * p.dir, rt.tangents[i0 * 2 + 1] * p.dir));
      this.m4.compose(this.v.set(x, y + p.bob, z), this.q, this.scale);
      this.figures.setMatrixAt(n, this.m4);
      this.figureAlpha.array[n] = alpha;
      n++;
    }
    this.figures.count = n;
    this.figures.visible = n > 0 && !this.debugHidden;
    this.figures.instanceMatrix.needsUpdate = true;
    this.figureAlpha.needsUpdate = true;

    const a = c.beamAlpha(nowS);
    if (a > 0 && !this.debugHidden) {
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

  /** How many meshes would be submitted this frame (each is one draw). */
  get drawCalls(): number {
    let n = 0;
    this.group.traverseVisible((o) => {
      if ((o as THREE.Mesh).isMesh) n++;
    });
    return n;
  }

  /** The `tunnel-xray` debug layer. Returns the meshes it governs (4). */
  setDebugHidden(hidden: boolean): number {
    this.debugHidden = hidden;
    this.applyDebugHidden();
    if (hidden) {
      this.figures.visible = false;
      this.beam.visible = false;
    }
    return 4;
  }

  private applyDebugHidden(): void {
    const show = this.anyLit && !this.debugHidden;
    if (this.tube) this.tube.visible = show;
    if (this.collars) this.collars.visible = show;
  }

  private disposeRouteMeshes(): void {
    for (const m of [this.tube, this.collars]) {
      if (!m) continue;
      this.group.remove(m);
      m.geometry.dispose();
    }
    this.tube = null;
    this.collars = null;
  }

  dispose(): void {
    this.disposeRouteMeshes();
    this.figures.geometry.dispose();
    this.figures.dispose();
    this.beam.geometry.dispose();
    for (const m of [this.tubeMat, this.collarMat, this.figureMat, this.beamMat]) m.dispose();
  }
}

/** One screen pixel in world units at `zoom`: one number for the whole orthographic frame (`units/silhouette.ts`'s derivation). */
export function xrayPixelWorld(zoom: number): number {
  return 1 / (SILHOUETTE_PX_PER_WORLD_UNIT * Math.max(zoom, 1e-3));
}

/** Toward the camera, fixed for the whole game. */
const TO_CAM = VIEW_DIRECTION.clone().normalize();
/** The direction that reads as straight up on the screen. */
const SCREEN_UP = new THREE.Vector3(0, 1, 0).addScaledVector(TO_CAM, -TO_CAM.y).normalize();

function withRouteAttrs(g: THREE.BufferGeometry, r: number, kind: number, sOf: (i: number) => number): THREE.BufferGeometry {
  const n = g.getAttribute('position').count;
  const aS = new Float32Array(n);
  for (let i = 0; i < n; i++) aS[i] = sOf(i);
  g.setAttribute('aRoute', new THREE.BufferAttribute(new Float32Array(n).fill(r), 1));
  g.setAttribute('aKind', new THREE.BufferAttribute(new Float32Array(n).fill(kind), 1));
  g.setAttribute('aS', new THREE.BufferAttribute(aS, 1));
  return g;
}

/**
 * A strip of vertex pairs along `pts`, both of a pair ON the centre line: the vertex stage pushes them apart along `aSide`, the
 * screen's own sideways there, by the width the zoom asks for. The side keeps ONE hand all along the strip -- turned to face up
 * per vertex it would swap over where a course runs straight up the screen, and the strip would cross itself like a bow tie. The
 * ceiling's shadow (`aAcross.y`) keeps one hand too, the side that is uppermost over most of the strip: judged leg by leg it
 * would go flat, or jump over, wherever a leg nears the vertical, and there is no direction the maps' routes leave free.
 */
function stripGeometry(pts: readonly THREE.Vector3[], ss: readonly number[], closed: boolean, r: number, kind: number): THREE.BufferGeometry {
  const n = pts.length;
  const pos = new Float32Array(n * 6);
  const side = new Float32Array(n * 6);
  const across = new Float32Array(n * 4);
  const end = new Float32Array(n * 4).fill(99);
  const flat = (v: THREE.Vector3): THREE.Vector3 => v.addScaledVector(TO_CAM, -v.dot(TO_CAM));
  // Length as the camera sees it, so the closed end's line is as wide on the screen as the long edges'.
  const run = [0];
  for (let i = 1; i < n; i++) run.push(run[i - 1] + flat(pts[i].clone().sub(pts[i - 1])).length());
  const sides = pts.map((_, i) => new THREE.Vector3().crossVectors(pts[Math.min(n - 1, i + 1)].clone().sub(pts[Math.max(0, i - 1)]), TO_CAM).normalize());
  const hand = sides.reduce((sum, w) => sum + w.dot(SCREEN_UP), 0) < -1e-6 ? -1 : 1;
  const idx: number[] = [];
  for (let i = 0; i < n; i++) {
    const w = sides[i];
    for (const [q, u] of [[0, -1], [1, 1]] as const) {
      const v = i * 2 + q;
      pts[i].toArray(pos, v * 3);
      w.toArray(side, v * 3);
      across[v * 2] = u;
      across[v * 2 + 1] = u * hand;
      if (closed) {
        end[v * 2] = run[i];
        end[v * 2 + 1] = run[n - 1] - run[i];
      }
    }
    if (i > 0) idx.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSide', new THREE.BufferAttribute(side, 3));
  g.setAttribute('aAcross', new THREE.BufferAttribute(across, 2));
  g.setAttribute('aEnd', new THREE.BufferAttribute(end, 2));
  g.setIndex(idx);
  return withRouteAttrs(g, r, kind, (v) => ss[v >> 1]);
}

function courseGeometry(centres: Float32Array, length: number, r: number): THREE.BufferGeometry {
  const n = centres.length / 3;
  const at = (i: number): THREE.Vector3 => new THREE.Vector3(centres[i * 3], centres[i * 3 + 1], centres[i * 3 + 2]);
  const past = (i: number, j: number): THREE.Vector3 => at(i).add(at(i).sub(at(j)).normalize().multiplyScalar(END_RUN));
  const pts = [past(0, 1)];
  const ss = [-END_RUN];
  for (let i = 0; i < n; i++) {
    pts.push(at(i));
    ss.push(Math.min(length, i * XRAY_STEP));
  }
  pts.push(past(n - 1, n - 2));
  ss.push(length + END_RUN);
  return stripGeometry(pts, ss, true, r, 0);
}

function shaftGeometry(x: number, y0: number, y1: number, z: number, r: number, s: number): THREE.BufferGeometry {
  return stripGeometry([new THREE.Vector3(x, y1, z), new THREE.Vector3(x, Math.min(y1 - 0.05, y0), z)], [s, s], false, r, 1);
}

const WELL_VERTICES = 4;

/** A flat square on the ground with the well drawn in it; the vent's kerb is the widest, 0.56 tile out. */
function wellGeometry(x: number, y: number, z: number, r: number, kind: number, s: number): THREE.BufferGeometry {
  const e = 0.7;
  const g = new THREE.BufferGeometry();
  const p = [-e, -e, e, -e, e, e, -e, e];
  const pos: number[] = [];
  for (let i = 0; i < WELL_VERTICES; i++) pos.push(x + p[i * 2], y, z + p[i * 2 + 1]);
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('aP', new THREE.BufferAttribute(new Float32Array(p), 2));
  // Covered, open: a mouth is a hole from the start, a vent once it is dug out (`setEnd`).
  g.setAttribute('aFlag', new THREE.BufferAttribute(new Float32Array(p.map((_, i) => (i % 2 === 1 && kind === 0 ? 1 : 0))), 2));
  g.setIndex([0, 2, 1, 0, 3, 2]);
  return withRouteAttrs(g, r, kind, () => s);
}

/** A crouched figure, ~1.5 m (0.5 wu): torso, head, legs and a rifle. First the same figure turned inside out (`aShell` 1), which
 *  the vertex stage swells into his outline: one draw, and the body is painted over it because it comes later in the index order. */
function figureGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const torso = new THREE.CylinderGeometry(0.055, 0.065, 0.2, 8);
  torso.rotateX(0.35);
  torso.translate(0, 0.27, 0.03);
  parts.push(torso);
  const head = new THREE.SphereGeometry(0.05, 10, 8);
  head.translate(0, 0.42, 0.08);
  parts.push(head);
  for (const side of [-1, 1]) {
    const leg = new THREE.CylinderGeometry(0.028, 0.03, 0.19, 6);
    leg.rotateX(side * 0.3);
    leg.translate(side * 0.04, 0.1, side * 0.03);
    parts.push(leg);
  }
  const rifle = new THREE.BoxGeometry(0.018, 0.018, 0.26);
  rifle.rotateX(-0.2);
  rifle.translate(0.06, 0.3, 0.12);
  parts.push(rifle);
  const flat = parts.map((p) => {
    p.deleteAttribute('uv');
    const out = p.index ? p.toNonIndexed() : p;
    if (out !== p) p.dispose();
    return out;
  });
  const body = mergeGeometries(flat);
  for (const p of flat) p.dispose();
  const count = body.getAttribute('position').count;
  const g = new THREE.BufferGeometry();
  for (const name of ['position', 'normal'] as const) {
    const src = body.getAttribute(name);
    const out = new Float32Array(count * 6);
    // The shell swaps two corners of every triangle, so it is the figure's FAR side that faces front.
    for (let i = 0; i < count; i++) {
      const from = i % 3 === 0 ? i : i % 3 === 1 ? i + 1 : i - 1;
      out.set([src.getX(from), src.getY(from), src.getZ(from)], i * 3);
      out.set([src.getX(i), src.getY(i), src.getZ(i)], (count + i) * 3);
    }
    g.setAttribute(name, new THREE.BufferAttribute(out, 3));
  }
  g.setAttribute('aShell', new THREE.BufferAttribute(new Float32Array(count * 2).fill(1, 0, count), 1));
  body.dispose();
  return g;
}
