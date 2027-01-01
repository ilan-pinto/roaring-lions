/**
 * The rain's light and air (GH-871 P4, Task 2; R-1, R-2, R-3).
 *
 * Pure, and three-free on purpose (the `decal-maths.ts` pattern, pinned by
 * `weather.test.ts`): `rainLight` returns the sun's direction as numbers and
 * `ThreeRenderer`'s constructor builds the `Vector3`. Everything here keys on
 * ONE switch, `RendererOptions.weather === 'rain'`; a map that does not rain
 * never calls into this file, so its light, haze and shadow map are today's.
 *
 * `rainLight` cannot act on a `LightPreset` row alone. `day` is not built from
 * the preset table: `ThreeRenderer` passes `DAY_LIGHTS` (`lighting.ts`'s own
 * constants), and dawn and dusk come from `presetLights(row)`. So it takes
 * those RESOLVED lights plus the preset's haze fields, keeps the sun's
 * DIRECTION (rain at dawn is still dawn), and returns new lights with the haze
 * and shadow settings. A mission's `lightOverride` is applied AFTER it (the
 * mission wins); the open-ground irradiance `(sunI * sun.y + hemiI) / pi` goes
 * 0.964 -> 0.741 on `day`.
 */
import { QUALITY_PRESETS, type RenderQuality, type WetGroundTier } from '../quality';
import type { LightPreset } from './time-of-day';

/** The sun's power under rain: x0.46, on any preset (day 2.6 -> 1.196). */
export const RAIN_SUN_SCALE = 0.46;
/** The sky fill under rain: x1.5, on any preset (ruling Q2; day 0.9 -> 1.35). */
export const RAIN_FILL_SCALE = 1.5;
/** `sun.shadow.intensity` under rain (a mission's own `shadow` still wins). */
export const RAIN_SHADOW = 0.45;
/** Haze at +20 tiles under rain, on every preset. The cap (G-5) is this value. */
export const RAIN_HAZE_FAR = 0.26;
/** The low-lying haze under rain; compiled into the fog pass. The cap (G-5). */
export const RAIN_HAZE_LOW = 0.1;
/** Palette keys: the sun's colour, the sky's colour and the haze's tone. */
export const RAIN_SUN_KEY = 'overcast.0';
export const RAIN_SKY_KEY = 'overcast.1';
export const RAIN_HAZE_KEY = 'overcast.1';
/** The shadow map's floor, in texels per side. */
export const RAIN_SHADOW_FLOOR = 1024;
/**
 * The two water reflectances (R-5, GH-871 P4 T4), authored, not Fresnel: the
 * share of the sky (`overcast.0`) the water surface mixes in, as the lead
 * picked them from the 0.20 / 0.25 / 0.35 A/B at S-L1 (30 Oct): road puddles
 * 0.35, marsh water 0.25. `PUDDLE_REFLECT` is the road ruts' puddles (and the
 * crater water, which shares the uniform); `MARSH_REFLECT` is the marsh water.
 * The values are on the drawn scale: the sky term is lit once more by the
 * ~0.74 irradiance. The ground material's `uPuddleReflect` / `uMarshReflect`
 * start here, and `ThreeRenderer.debugSetWetTuning` (the A/B's only door)
 * writes them.
 */
export const PUDDLE_REFLECT = 0.35;
export const MARSH_REFLECT = 0.25;

/**
 * The wet-ground cost follow-up's switch (GH-871 P4 PR 914, the lead's ruling 2 of 31 Oct 2026). P4's wet-ground
 * program missed its budget on `medium` (NET, total wet, 0.9 / 1.0 ms against 0.7) and was at or over it on `low`
 * (0.4 to 0.5 against 0.4), and merged anyway because Ein Qasab is unlisted. The follow-up, tracked on GH-871, is a
 * CHEAPER wet-ground program for medium and low, and it had to land before Ein Qasab left `UNLISTED_MAP_IDS` or any
 * wetland / rain mission (GH-912) shipped. `tools/src/wetland-listing-guard.test.ts` fails while this is `false` if
 * either happens.
 *
 * `true` since the cheap-wet follow-up: `medium` compiles the `lite` tier and `low` the `minimal` one
 * (`terrain/mesh.ts`'s `WET_PROGRAM_TIERS`). Three runs of `perf:fx --breakdown` (docs/PERFORMANCE.md, "Wetland cheap
 * wet") on a SHARED, mildly busy GPU (1-minute load 3-6, baselines about 10% above P4's quiet run) read NET (total wet)
 * at medium -0.1 to 0.7 ms (budget 0.7) and low 0.1 to 0.4 (budget 0.4), high unchanged; each of those readings is at or
 * under budget, and two (medium and low, zoom 2.5, one run) sit exactly on it. **The tiers' own saving is at the noise
 * floor**: the old program recompiled on the same page reads only 0.0 to +0.3 ms dearer on medium and 0.0 to +0.2 on low,
 * one reading's spread is about 0.2 ms, and P4's own quiet run read these presets over budget where its loaded run had
 * not, so some of the move against P4 is the machine. A re-run on a GPU with nothing else on it is still open. The guard
 * now also pins that the presets still compile their cheaper tiers: flipping this back to the full program on medium or
 * low turns it red.
 */
export const CHEAP_WET_GROUND_LANDED = true;

/**
 * The KDF figure's RAIN RIM (GH-871 P4 PR 914, the lead's ruling 1 of 31 Oct 2026, replacing the flat
 * lift of S-L2 ruling 3): a thin, soft, light edge on a KDF figure's outline under rain, a view-angle
 * Fresnel term `RAIN_KDF_RIM_GAIN x colour x (1 - n.v)^RAIN_KDF_RIM_POWER` added as emission
 * (`units/rain-rim.ts`). Camouflage, faces and team colour are untouched: the middle of a figure
 * (n.v near 1) gets nothing. The colour is the rain sky (`overcast.1`, the colour the flat lift used:
 * cold and soft, and a hue apart from the green grass and the brown road).
 *
 * `RAIN_KDF_RIM_GAIN` is 0: **the rim is OFF** (the lead, 1 Nov 2026, with the exposure below; look4 had picked 0.6, the
 * smallest gain that reads as a rim without frost, 0.2 and 0.4 nearly invisible, 0.9 frost, and no gain in that range
 * clears the readability floor dE 15.6 on the wet road or in marsh water: the rim lights grazing edges only, spec
 * section 14.6). The term stays in the shader as a knob (`debugSetRainRim`, `ground:capture --rim=`) at zero. The model
 * is `tools/src/wet-unit-rim.test.ts`. The power is 3: the rim lies in the outer band of the silhouette (a sphere's mean
 * factor is 0.1; 4% of its area is at or over 0.5). One shared uniform carries the gain, so `ThreeRenderer.debugSetRainRim`
 * moves every figure with one write.
 */
export const RAIN_KDF_RIM_GAIN = 0;
export const RAIN_KDF_RIM_POWER = 3;
export const RAIN_KDF_RIM_KEY = RAIN_SKY_KEY;

/**
 * The KDF figure's rain exposure and contrast (GH-871 cheap-wet follow-up, task 2; `units/rain-rim.ts`'s
 * header has the measurement). The albedo is multiplied by `RAIN_KDF_EXPOSURE` (capped at 1) and then raised to
 * `RAIN_KDF_CONTRAST`, so the camouflage that the rain's dim light crushes to near black reads as the tan-and-green
 * pattern it is, its darks kept by the gamma. **6 and 1.5 with the rim off is the lead's ruling of 1 Nov 2026** (the
 * subtler of the two treatments he was shown, 6 against 8).
 *
 * What it does, measured (`_coord/wet-theme/p5-read-v2/`, six poses per treatment, dE2000 against the ground, floor 15.6),
 * road / water / grass, against P4 as shipped (rim 0.6, which is what 914 merged):
 *  - the share of figure pixels at dE >= 15.6 against the pixel behind them: 31 / 26 / 64% -> 41 / 47 / 58%
 *    (no treatment at all: 32 / 22 / 62%); the per-pixel median dE 11.2 / 8.8 / 22.7 -> 13.2 / 14.6 / 19.7.
 *  - **it makes three readings WORSE**: the darkest 15% of the figure against the ground, road 11.1 -> 9.4, water
 *    6.6 -> 5.7, grass 28.4 -> 26.8 (a lift only moves the darks toward the ground); the mean against the ground on water
 *    11.8 -> 8.2 and on grass 15.4 (LOW, the P4 look was already under the floor) -> 13.1; the share on grass 64 -> 58%.
 *    The mean on the road improves, 3.7 -> 8.6.
 *  - **neither number clears the floor** on the mean or the darkest 15% on the road or in the marsh, and nothing short of
 *    a pale ghost can: the darkest 15% of a figure on that road is at most about 13.7 from it even when it is pure black.
 * Exposure 8 reads 50 / 54 / 61% (no rim) and washes more of the pattern, 6 with gamma 1.3 reads 43 / 49 / 58%.
 */
export const RAIN_KDF_EXPOSURE = 6;
export const RAIN_KDF_CONTRAST = 1.5;

/**
 * The ENEMY figure's rain exposure and contrast (GH-3059; approved by the lead, 28 Dec 2026): the same treatment in its own
 * numbers. The rulings of 31 Oct and 1 Nov name KDF figures; the enemy's readability was left as an open item (rain spec, section
 * 14.6, item 5a), and read on 27 Dec 2026 it is the weak spot. Civilians take none of it.
 *
 * 2.5 and 1 (no gamma), because enemy cloth is lighter than the KDF camouflage (mean linear luminance about 0.15 against 0.09): the
 * KDF's 6 and 1.5 clip about half of its texels and draw the men in white. 2.5 brings a Sarim rifleman on the wet road to the mean
 * L* he has on a dry road (36.7 and 36.7), and a plain gain keeps the cloth's own ratios until it clips.
 * Share of the figure's pixels at dE2000 >= 15.6 from the ground, `ein_qasab`, High, zoom 1, today -> 2.5 (KDF's 6 / 1.5):
 *  - Sarim riflemen: wet road 25 -> 58% (75), marsh 12 -> 56% (73), wet grass 50 -> 53% (58); dry road 63, dry grass 71;
 *  - militia: wet road 21 -> 66% (76), marsh 17 -> 61% (76), wet grass 59 -> 73% (74); dry road 54, dry grass 68.
 */
export const RAIN_ENEMY_EXPOSURE = 2.5;
export const RAIN_ENEMY_CONTRAST = 1;

/** What `rainLight` reads of a resolved light (`lighting.ts`'s `ResolvedLights`
 *  satisfies it; its `direction` is a `Vector3`, which has x, y and z). */
export interface RainLightsIn {
  readonly direction: { readonly x: number; readonly y: number; readonly z: number };
  readonly sunHex: string;
  readonly sunIntensity: number;
  readonly skyHex: string;
  readonly bounceHex: string;
  readonly hemiIntensity: number;
}

/** The same lights with the direction as plain numbers. */
export interface RainLightsOut {
  readonly direction: readonly [number, number, number];
  readonly sunHex: string;
  readonly sunIntensity: number;
  readonly skyHex: string;
  readonly bounceHex: string;
  readonly hemiIntensity: number;
}

export interface RainLight {
  readonly lights: RainLightsOut;
  readonly hazeFar: number;
  /** A palette key, resolved by the caller (overrides a preset's own, dusk's `dust.1`). */
  readonly hazeKey: string;
  readonly hazeLow: number;
  /** `sun.shadow.intensity`. */
  readonly shadowIntensity: number;
  /** How many steps down the shadow map goes (`rainShadowMapSize`). */
  readonly shadowStep: number;
}

export function rainLight(
  lights: RainLightsIn,
  preset: Pick<LightPreset, 'hazeFar'>,
  resolve: (key: string) => string
): RainLight {
  return {
    lights: {
      direction: [lights.direction.x, lights.direction.y, lights.direction.z],
      sunHex: resolve(RAIN_SUN_KEY),
      sunIntensity: lights.sunIntensity * RAIN_SUN_SCALE,
      skyHex: resolve(RAIN_SKY_KEY),
      bounceHex: lights.bounceHex,
      hemiIntensity: lights.hemiIntensity * RAIN_FILL_SCALE,
    },
    // max(preset, 0.26), never above 0.26: every preset is at most 0.18.
    hazeFar: Math.min(RAIN_HAZE_FAR, Math.max(preset.hazeFar, RAIN_HAZE_FAR)),
    hazeKey: RAIN_HAZE_KEY,
    hazeLow: RAIN_HAZE_LOW,
    shadowIntensity: RAIN_SHADOW,
    shadowStep: 1,
  };
}

/** The shadow map's side after `steps` halvings, floored at `RAIN_SHADOW_FLOOR`
 *  (4096 -> 2048, 2048 -> 1024, 1024 -> 1024). */
export function rainShadowMapSize(size: number, steps: number): number {
  return Math.max(RAIN_SHADOW_FLOOR, size / 2 ** steps);
}

// ---------------------------------------------------------------------------
// The falling rain (GH-871 P4 T8; R-7, R-8). `units/rain-maths.ts` is the pure
// maths over these, `units/rain-batch.ts` the one draw.
// ---------------------------------------------------------------------------

/** Fall speed, world units (tiles) a second: 12 m/s. */
export const RAIN_FALL_SPEED = 4.0;
/** The slab the rain falls through, above the ground: 6 world units. */
export const RAIN_FALL_HEIGHT = 6;
/** The slant of a drop's path from the vertical in a steady breeze, degrees, down-wind (12 until GH-940,
 *  which raised it with the wind). `rainWindScale` multiplies its TANGENT: a lull is 0.8x, a gust 2.1x. */
export const RAIN_SLANT_DEG = 14;
/**
 * The wind (GH-940), presentation only, on the SIM clock (`presentationSimMs`): the rain's slant is
 * `RAIN_SLANT_DEG`'s tangent times `rainWindScale(t)` = 1 + a slow meander of +-`RAIN_WIND_MEANDER` over
 * `RAIN_WIND_MEANDER_PERIOD_S` (not a multiple of the gust cadence, so the two drift against each other)
 * + up to `RAIN_WIND_GUST` more at the peak of a gust. A gust is the foliage's own (`sway.ts`'s
 * `gustFactor`, every 11 s, 2.5 s wide), so the reeds lean hardest exactly when the rain slants hardest.
 * Largest scale 1 + 0.2 + 0.9 = 2.1 (slant 27.6 degrees), smallest 0.8 (11.3 degrees).
 */
export const RAIN_WIND_MEANDER = 0.2;
export const RAIN_WIND_MEANDER_PERIOD_S = 8.3;
export const RAIN_WIND_GUST = 0.9;
/** A streak's length along its path, world units. */
export const RAIN_STREAK_LENGTH = 0.42;
/** A streak's width on screen, CSS pixels, at every zoom (the constant-pixel rule). */
export const RAIN_STREAK_CSS_PX = 1.5;
/** A streak's alpha. */
export const RAIN_STREAK_ALPHA = 0.28;
/** The splash ring: radius 0.05 -> 0.20 world units over 260 ms after the drop lands (0.04 -> 0.10 over
 *  150 ms until GH-940: a ring about 4 px across at zoom 1 was a speck the lead could not see). */
export const RAIN_SPLASH_R0 = 0.05;
export const RAIN_SPLASH_R1 = 0.2;
export const RAIN_SPLASH_MS = 260;
/** The splash's alpha, 0.5 -> 0 over its life (0.35 until GH-940). */
export const RAIN_SPLASH_ALPHA = 0.5;
/** How far a splash ring floats over the ground it lands on, world units: a ring
 *  is flat and a slope would bury one side of it. */
export const RAIN_SPLASH_LIFT = 0.04;
/** Palette keys: the streak's colour and the splash's. */
export const RAIN_STREAK_KEY = 'overcast.0';
export const RAIN_SPLASH_KEY = 'overcast.1';
/** The smallest and the largest lattice period, tiles (R-7, as amended by S-L2 ruling 2): the
 *  period is no longer snapped to {8, 16, 32, 64} but continuous in between, the box of landing
 *  points the screen can see itself (`latticePeriod`), so the drops a screen holds change smoothly
 *  with the zoom and a keep fraction (`rainKeep`) can hold their number. The largest is 320 since
 *  GH-940 (it was 64, the map plus its skirt): the rain fills the whole screen, off-map corners
 *  included, and a 1400 x 900 screen at the 0.35 floor is a 152-tile box. A screen wider than about
 *  2,600 CSS px at that floor would thin at its far corners. */
export const RAIN_PERIOD_MIN = 8;
export const RAIN_PERIOD_MAX = 320;
/** The on-screen drop count the rain holds at every zoom, as a share of a preset's `drops` (S-L2
 *  ruling 2): 0.22, so 1,320 of high's 6,000, 770 of medium's 3,500 and 115.5 of low's 525 (the
 *  lead's 1,400 scaled by the preset total is 0.233; +-20% of that is the band the tests assert).
 *  It is about the most every zoom can reach: with the period at the box (`latticePeriod`) the
 *  lattice holds `area / P^2` of its drops on screen, 0.22 at the highest zoom on flat ground,
 *  0.204 over ein_qasab's ~1 wu and 0.184 over the highest drawn ground (2.3 wu), so 0.22 is exact
 *  (keep < 1) wherever the screen is wider and reached to 93% over 1 wu, 84% over 2.3 wu. */
export const RAIN_DENSITY_FRACTION = 0.22;
/** The share a period must exceed the box by. R-7 says "footprint padded 10%"; the
 *  box (`rain-maths.ts` `footprintBox`) already carries the exact margins a pad stands
 *  in for -- the height of the fall seen up the screen (`H / tan(elevation)`, 10.4
 *  tiles) and the slant (1.3), 14% to 40% of a footprint -- so no second pad. */
export const RAIN_PERIOD_PAD = 1;
// Tried at 1.02 (S-L2 fix round 1): the coverage and pan tests pass, but over the 2.3 wu extreme the
// highest zoom then holds 1,028 on screen at high against the 1,050 floor (1,087 at 1.00), so it stays 1.
/** The ground-height texture's resolution: texels a tile. */
export const RAIN_HEIGHT_TEXELS_PER_TILE = 4;
/** The bloom bar (CLAUDE.md, "Bloom"; `bloom.ts` thresholds at 1.0): the largest
 *  scene-referred channel of a rain colour must stay under it, so rain never
 *  blooms and `hdr-gains.ts` gets no entry. */
export const RAIN_COLOUR_CEILING = 0.9;

/**
 * The count ladder (R-8): the fractions of a preset's `drops` the cost run
 * steps through when the preset is over budget -- x1.0, x0.6, x0.35, then no
 * falling rain at all (the wet ground stays). A step is a one-line edit to that
 * preset's `drops`, committed with its measurement. On `low`, whose first step
 * used to be the open-puddle flag, the first step is now drops 1500 -> 900: the
 * lead removed the open-ground puddle terms at S-L1.
 */
export const RAIN_LADDER: readonly number[] = [1, 0.6, 0.35, 0];

/** `drops` after `step` steps down `RAIN_LADDER` (0 is today's count). */
export function rainLadderDrops(drops: number, step: number): number {
  const f = RAIN_LADDER[Math.min(Math.max(step, 0), RAIN_LADDER.length - 1)];
  return Math.round(drops * f);
}

/**
 * The rain fields of a quality preset, `high`'s when it has none: an absent
 * `quality` or an absent `quality.rain` is "no opinion" (a test fake builds no
 * rain fields), and `high` is the frame every shipped caller has seen.
 */
export function rainQualityOf(quality: RenderQuality | undefined): { drops: number; ripples: boolean; ground: WetGroundTier } {
  const r = quality?.rain ?? QUALITY_PRESETS.high.rain ?? { drops: 6000, ripples: true };
  return { drops: r.drops, ripples: r.ripples, ground: r.ground ?? 'full' };
}
