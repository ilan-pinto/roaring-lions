/**
 * The scene's light: one sun, one sky/ground bounce, one map-wide shadow box.
 *
 * Phase 0 of the art uplift (docs/superpowers/specs/2026-09-14-lit-renderer-
 * design.md §2-3). Before this file the backend had NO lights: every
 * material quantised its own N·L against a private `uLightDir`, and the
 * three colour systems on screen disagreed on where the sun was.
 *
 * `SUN_DIRECTION` is the SIDE light the render rig's stated azimuth names
 * (`tools/dimetric.py`: `SUN_AZIMUTH = 135`, `SUN_ALTITUDE = 55`, against a
 * camera `AZIMUTH` of 225). The camera sits at ground azimuth 225 in
 * Blender's XY plane, so its right-hand vector points at 315 and **135 is
 * the camera's LEFT**. A ground azimuth `a` at altitude `el` is the to-sun
 * vector `(cos a * cos el, sin a * cos el, sin el)` in Blender (X, Y, Z-up);
 * at 135/55 that is `(-0.406, 0.406, 0.819)`, and with tile x -> world X,
 * tile y -> world Z, Blender Z-up -> world Y, three's frame gets
 * `(-0.406, 0.819, 0.406)`.
 *
 * The XZ signs DIFFER, and that is the whole point: `+x` is screen-right and
 * `+y` (world Z) is screen-left on this dimetric camera (`dimetric.py`'s own
 * note on `AZIMUTH`, and `camera.ts` `VIEW_DIRECTION`). So a box's
 * screen-left face (`+Z` normal) takes `N.L = +0.406`, its screen-right face
 * (`+X`) takes `-0.406` and falls to hemisphere light alone, and its top
 * takes `0.819`. Shadows run along `-L` in XZ, i.e. toward `(+X, -Z)`, which
 * is screen-right with the two vertical components exactly cancelling: a
 * caster of height `h` lays its shadow `0.99h` tiles across the ground
 * BESIDE it, against the `1.225h` its own roof is drawn up-screen. That is
 * the classic isometric key, and it is why a building's shadow crosses the
 * road instead of hiding inside the building.
 *
 * Two alternatives are retired, both with their measurement:
 *
 * 1. **The lamp's own beam is back-lit and does not implement the rig's
 *    stated azimuth.** `build_lights` sets `rotation_euler = (90 - 55, 0,
 *    135)`, i.e. it yaws a beam already tilted toward `+Y`, which lands the
 *    light SOURCE at azimuth 45 -- opposite the camera. That is a rig
 *    convention bug, not an authored intent, and the sprite sheets show it:
 *    `assets/sprites/BLD_WALL/idle_f00_000.png` is a plain single-material
 *    box whose top is `limestone.0` (`#F2E8D5`) and whose TWO visible sides
 *    are both `limestone.7` (`#75624A`), identical to the byte -- a bright
 *    top over two equally dark sides is what a sun behind the subject
 *    produces, and it is why no sprite sheet carries a lit side to match.
 *    Taking the rig's number rather than the rig's lamp is a deliberate
 *    choice by the project lead (Task 16).
 * 2. **The front-lit `(+0.406, 0.819, +0.406)` Task 1 derived from that beam,
 *    and Task 9 kept on a flank-to-up-face luminance ratio, is retired.**
 *    That pair lies in the camera's own azimuth plane, so both camera-facing
 *    faces take an identical `N.L` and there is no left/right asymmetry at
 *    all; its shadows fall straight up-screen, 40% of the caster's own screen
 *    height, entirely inside any box-shaped silhouette. Task 9's ratio was
 *    measured on a VEHICLE bake, whose shading is `render_team.py`'s
 *    `ROLE_PALETTE`/`LIT_GAIN` table rather than a physical render, so it was
 *    probably measuring albedo.
 *
 * Full account: the spec's "Deviations" entry 3 and "Open questions".
 *
 * **Presets (ground plan 2, Task 8).** `createSceneLights` takes a
 * `ResolvedLights` -- direction, sun and sky colour, bounce colour, both
 * intensities -- and defaults it to `DAY_LIGHTS`. Dawn and dusk come from
 * `time-of-day.ts`'s table (N-20, N-21), resolved to hex by `ThreeRenderer`
 * through its palette resolver.
 *
 * Day is these constants, NOT the table's `day` row, and that is what makes
 * it byte-identical to the frame before presets existed: `DAY_LIGHTS` holds
 * `SUN_DIRECTION` and the five hex/intensity constants below by name, so the
 * default call and `createSceneLights(w, h, size, DAY_LIGHTS)` build the same
 * light down to the bit (`lighting.test.ts`). `SUN_DIRECTION` itself is
 * built from `DAY_SUN_DIRECTION`, the literal it always was, by the same
 * `normalize()`. The table's `day` row only has to agree with these, and a
 * test pins that its keys still name today's hexes.
 *
 * The shadow box needs no change for a lower sun, and that is proved rather
 * than assumed: `shadowBoxRadius` is the map's half-diagonal plus
 * `SHADOW_MARGIN_TILES`, so its XY extent covers the map at ANY azimuth, and
 * its depth (`r * 4`, centred `r * 2` out) holds the whole
 * `SHADOW_BOX_BOTTOM`..`SHADOW_BOX_TOP` slab at any elevation. The test
 * projects all eight corners of that slab into the shadow camera for dawn
 * (22 degrees), day and dusk (18) and requires each inside the frustum; it
 * goes red with the margin at -10. `time-of-day.test.ts` keeps every preset
 * at 18 degrees or more.
 */
import * as THREE from 'three';
import { DAY_SUN_DIRECTION, TIME_OF_DAY_PRESETS, type LightOverride, type LitTimeOfDay } from './time-of-day';
import { ENV_HEMISPHERE_INTENSITY } from './environment-classes';
import { paletteHex } from './palette-hex';

export const SUN_DIRECTION = new THREE.Vector3(...DAY_SUN_DIRECTION).normalize();
/** ACES needs headroom: 2.6 lands a `limestone.0` wall facing the sun at
 *  roughly its authored brightness after tone mapping. That is a judgement
 *  about ONE surface at ONE orientation, and it is the only sense in which
 *  an authored hex survives to the screen -- the spec's original "a palette
 *  hex lands on screen as that hex under neutral light" was measured false
 *  (deviation 7: `#14150F` photographs as `#050503`) and is retired. Tune by
 *  eye, against the lit frame, not against a swatch. */
export const SUN_INTENSITY = 2.6;
export const HEMISPHERE_INTENSITY = 0.9;
/** Palette keys, resolved by the caller: `limestone.0` sun, `water.0` sky,
 *  `dust.4` ground. The hex fallbacks are read from `data/palette.json`
 *  (`palette-hex.ts`), not restated, so a palette revision reaches them. */
export const SUN_COLOR_HEX = paletteHex('limestone.0');
export const SKY_COLOR_HEX = paletteHex('water.0');
export const GROUND_BOUNCE_COLOR_HEX = paletteHex('dust.4');
export const SHADOW_MAP_SIZE = 4096;
/** World units beyond the map edge the shadow box covers, so a unit standing
 *  on the last tile still casts onto the ground beside it. */
export const SHADOW_MARGIN_TILES = 2;
/** The tallest thing the box must contain: a building roof (< 4 world units)
 *  over elevation level 9 (~2.3). Rounded up. */
export const SHADOW_BOX_TOP = 8;
export const SHADOW_BOX_BOTTOM = -1;

/** Everything `createSceneLights` needs to light one preset, colours already
 *  resolved to hex. */
export interface ResolvedLights {
  readonly direction: THREE.Vector3;
  readonly sunHex: string;
  readonly sunIntensity: number;
  readonly skyHex: string;
  readonly bounceHex: string;
  readonly hemiIntensity: number;
}

/** Today's constants, exactly: SUN_DIRECTION, SUN_COLOR_HEX, SUN_INTENSITY,
 *  SKY_COLOR_HEX, GROUND_BOUNCE_COLOR_HEX, HEMISPHERE_INTENSITY. */
export const DAY_LIGHTS: ResolvedLights = {
  direction: SUN_DIRECTION,
  sunHex: SUN_COLOR_HEX,
  sunIntensity: SUN_INTENSITY,
  skyHex: SKY_COLOR_HEX,
  bounceHex: GROUND_BOUNCE_COLOR_HEX,
  hemiIntensity: HEMISPHERE_INTENSITY,
};

export interface SceneLights {
  readonly sun: THREE.DirectionalLight;
  readonly hemisphere: THREE.HemisphereLight;
  addTo(scene: THREE.Object3D): void;
  dispose(): void;
}

/** Half the map diagonal plus the margin: a box this wide, centred on the map
 *  and oriented along the sun, covers the whole map at any sun azimuth. */
export function shadowBoxRadius(width: number, height: number): number {
  return Math.hypot(width / 2, height / 2) + SHADOW_MARGIN_TILES;
}

/**
 * GH-3173: the sun's shadow target, built here so its COLOUR picture is one byte a texel and not four.
 *
 * With `PCFShadowMap` the shader reads the depth texture and nothing ever reads the colour one, but a framebuffer three draws
 * into has one, and three makes it RGBA8: 64 MiB of a 4096 map that no pixel comes from. R8 is 16. Everything else is what
 * `WebGLShadowMap.render` builds for itself on finding no map (r186), the depth texture above all: `lean-shadow-map.test.ts` holds the
 * two side by side, so a three upgrade that changes one goes red. Legacy renderer only, after its `shadowMap.type` is set, and
 * before its first frame: the node renderer's `ShadowNode` makes its own.
 */
export function leanShadowMap(sun: THREE.DirectionalLight, renderer: THREE.WebGLRenderer): void {
  if (renderer.shadowMap.type !== THREE.PCFShadowMap || sun.shadow.map !== null) return;
  // A stand-in with no capabilities (the unit tests' WebGLRenderer) draws no shadow: skipped, not faked.
  if ((renderer as Partial<THREE.WebGLRenderer>).capabilities === undefined) return;
  const max = renderer.capabilities.maxTextureSize;
  const x = Math.min(sun.shadow.mapSize.x, max);
  const y = Math.min(sun.shadow.mapSize.y, max);
  const target = new THREE.WebGLRenderTarget(x, y, { format: THREE.RedFormat });
  const depth = new THREE.DepthTexture(x, y, THREE.UnsignedIntType);
  depth.name = `${sun.name}.shadowMap`;
  depth.format = THREE.DepthFormat;
  depth.compareFunction = renderer.state.buffers.depth.getReversed() ? THREE.GreaterEqualCompare : THREE.LessEqualCompare;
  depth.minFilter = THREE.LinearFilter;
  depth.magFilter = THREE.LinearFilter;
  target.depthTexture = depth;
  sun.shadow.map = target;
  sun.shadow.camera.updateProjectionMatrix();
}

/**
 * `shadowMapSize` defaults to `SHADOW_MAP_SIZE` (4096) so every caller that
 * predates the quality preset -- every `ThreeRenderer*.test.ts` fake, every
 * `createSceneLights(w, h)` this file's own tests still write -- keeps
 * building today's shadow map without change. `ThreeRenderer` is the one
 * caller that passes something else, from `(opts.quality ??
 * QUALITY_PRESETS.high).shadowMapSize` (`quality.ts`).
 *
 * `lights` defaults to `DAY_LIGHTS` for the same reason: every caller that
 * predates the time-of-day presets builds today's light unchanged.
 */
export function createSceneLights(
  width: number,
  height: number,
  shadowMapSize: number = SHADOW_MAP_SIZE,
  lights: ResolvedLights = DAY_LIGHTS
): SceneLights {
  const centre = new THREE.Vector3(width / 2, 0, height / 2);
  const r = shadowBoxRadius(width, height);

  const sun = new THREE.DirectionalLight(new THREE.Color(lights.sunHex), lights.sunIntensity);
  sun.position.copy(centre).addScaledVector(lights.direction, r * 2);
  sun.target.position.copy(centre);
  sun.castShadow = true;
  sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
  const cam = sun.shadow.camera;
  cam.left = -r;
  cam.right = r;
  cam.top = r;
  cam.bottom = -r;
  // The box is oriented along the sun and centred r*2 away, so the map's
  // vertical extent projects onto the sun axis at most r*2 +/- (r + top).
  cam.near = 1;
  cam.far = r * 4;
  cam.updateProjectionMatrix();
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;

  const hemisphere = new THREE.HemisphereLight(
    new THREE.Color(lights.skyHex),
    new THREE.Color(lights.bounceHex),
    lights.hemiIntensity
  );

  return {
    sun,
    hemisphere,
    addTo(scene) {
      scene.add(sun, sun.target, hemisphere);
    },
    dispose() {
      sun.dispose();
      hemisphere.dispose();
    },
  };
}

/**
 * PA-24: a mission's `fill` over a preset's lights. No override, or one with
 * no `fill`, hands back the SAME object -- so `DAY_LIGHTS` stays itself and
 * every renderer without an override is lit to the bit as before.
 */
export function withLightOverride(lights: ResolvedLights, o: LightOverride | undefined): ResolvedLights {
  if (o?.fill === undefined) return lights;
  return { ...lights, hemiIntensity: o.fill };
}

/** PA-24: the sun's shadow strength; 1 (three's default) unless overridden. */
export function shadowIntensityOf(o: LightOverride | undefined): number {
  return o?.shadow ?? 1;
}

/**
 * Look uplift L1 (GH-943): the lights WITH an environment. The hemisphere is the
 * old flat ambient; the environment now supplies part of it to the classes that
 * may see it (`environment-classes.ts`), so the hemisphere drops by the
 * preset's factor, `ENV_HEMISPHERE_INTENSITY[tod] / TIME_OF_DAY_PRESETS[tod]
 * .hemiIntensity` (the shipped 0.75 / 0.9 / 0.7 down to the census-solved
 * values). Whatever already adjusted the fill (a mission's `map.light.fill`, the
 * rain scale) is scaled by the same factor, so a lifted dawn stays lifted by the
 * same RATIO. Only called when the flag is on; off, the caller keeps its lights.
 */
export function withEnvironmentFill(lights: ResolvedLights, tod: LitTimeOfDay): ResolvedLights {
  const factor = ENV_HEMISPHERE_INTENSITY[tod] / TIME_OF_DAY_PRESETS[tod].hemiIntensity;
  return { ...lights, hemiIntensity: lights.hemiIntensity * factor };
}
