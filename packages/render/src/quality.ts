/**
 * The player's video-quality setting (`packages/app/src/settings.ts`'s
 * `Quality`), translated into the four knobs the renderer actually turns:
 * AO, SMAA, the shadow map size and, since Defilade T4, the bloom.
 *
 * Backend-neutral by construction -- no `three` import, so `packages/app`
 * can build a `RendererOptions.quality` without importing the backend,
 * which arrives by dynamic import (three.js is the only renderer since
 * WP-A3.3; the `PixiRenderer` that once ignored this field is deleted).
 *
 * `high` was pinned to the pre-preset constants on purpose (the bloom and
 * the view-fitted shadow box are the two knobs since that are not no-ops): before this file
 * existed, the renderer always ran ambient occlusion at
 * `AO_RESOLUTION_SCALE` and always built an SMAA pass, and the sun's shadow
 * map was always `lighting.ts`'s own `SHADOW_MAP_SIZE`. A player who never
 * touches the setting -- `DEFAULT_SETTINGS.video.quality` is `'high'` --
 * must have seen the identical frame shipped before it, which is also the
 * property the visual gate checked: the golden baselines were captured at
 * `high` and did not need re-blessing for that change alone. The bloom
 * (below) is the one knob added since that is not a no-op at `high`.
 *
 * `high` at DPR 2 is best-effort on the Wadi Halam maps (GH-829, the lead's ruling of 12 Nov 2026): 16.1-19.2 ms against the
 * 16.7 ms frame budget, so it may run just under 60 fps there. The look is not cut to buy it back (no pixel-ratio cap, no SMAA
 * change, no decor LOD); revisit only if holding 60 fps at `high` on Retina becomes a goal. Numbers: `docs/PERFORMANCE.md`.
 */
export interface RenderQuality {
  /**
   * Whether the output pass may compile in the colour grade (look uplift L2, GH-943). `false` on `low`: spec section 3
   * gives `low` the grade only after a GPU-timer read of its cost, and that read is still owed (the timer extension
   * returned nothing on ANGLE/Metal). A preset without it draws the identity frame whatever grade the app hands over.
   */
  grade: boolean;
  /** Whether the post chain builds and slots `WorldGTAOPass`. */
  ao: boolean;
  /** Whether the post chain builds and slots `SMAAPass`. */
  smaa: boolean;
  /** The sun's shadow map resolution, per edge -- `lighting.ts`'s
   *  `SHADOW_MAP_SIZE` at `high`, halved at each step down. */
  shadowMapSize: 1024 | 2048 | 4096;
  /**
   * The selective HDR bloom (`three/bloom.ts`, Defilade T4 Task 1, ruling D8):
   * `'quarter'` builds three's `UnrealBloomPass` with its bright-pass and
   * blur targets at a QUARTER of the drawing buffer per axis, slotted after
   * AO and before `OutputPass`; `'off'` never builds it. `low` is the
   * "it must run" preset, so it pays nothing. `medium` is off too (lead,
   * 22 Oct 2026) until a GPU-timer read confirms its cost: it read +7.5 ms
   * on a loaded machine (`docs/PERFORMANCE.md`, "Defilade T4").
   *
   * Turning it on at `high` does not move a quiet frame: the threshold is a
   * scene-referred luminance of 1.0 and the census
   * (`tools/src/perf/bloom-census.ts`) holds every shipped map's quiet frame
   * under 0.9 WITH THE SUN GLINT HIDDEN (GH-1361: the glint is a deliberate HDR point on a
   * lined-up barrel, so a frame with unit metal in the cone does bloom; the gate's bloom zero
   * check holds the `glint` layer hidden for the same reason), so the high-pass writes exactly 0 and the additive blend adds
   * +0. That is a measured claim with a tool behind it, not a hope. It is a
   * claim about QUIET frames: the gated `aftermath` frame is not one (at its
   * tick 300 the sandbox force is firing, and its pooled muzzle-flash lights
   * read 2.99-3.26 against 0.69 with them hidden), so that frame does bloom
   * -- an open item for the lead (`docs/PERFORMANCE.md`, "Defilade T4").
   */
  bloom: 'off' | 'quarter';
  /**
   * The sun's shadow box (Defilade Task 2, GH-705; the lead, 22 Oct 2026:
   * every preset). `'view'` refits it to the camera every frame, snapped to
   * whole texels (`three/shadow-fit.ts`): about one screen pixel a texel at
   * every zoom from 0.5 up, against 1.9-4.9 for the map-wide box, at no
   * measured frame cost and with fewer shadow-pass draw calls. `'map'` (or
   * absent, for callers that predate it) is the map-wide box fitted once.
   */
  shadowFit?: 'map' | 'view';
  /**
   * GTAO's internal resolution as a fraction of the drawing buffer, per axis
   * (GH-777). Absent means `post-chain.ts`'s `AO_RESOLUTION_SCALE` (0.5, the
   * value before this field). Only `high` builds the pass, so only `high`
   * sets it: 0.25, which the lead chose (23 Oct 2026) because at DPR 2 `high`
   * missed 60 fps on quiet views and this is the cheapest cut that holds it
   * (about 2 ms), costing coarser contact shadows and nothing else.
   */
  aoScale?: number;
  /**
   * The smoke screen's noise detail (`three/smoke-mesh.ts`, GH-705 smoke
   * uplift P1), a compile-time define: 2 = both fbm chains, 1 = the first
   * only, 0 = none (flat 0.5). Optional so callers that predate it read 2.
   * The flipbook (`units/flipbook-fx.ts`) reads it too: at 0 it drops the
   * HDR spark layers and thins layers that declare `low_fraction`.
   */
  fxDetail?: 0 | 1 | 2;
  /**
   * The smoke screen's billboard half-width over its puff radius
   * (`three/smoke-mesh.ts`). Optional: absent reads `SMOKE_BILLBOARD_GAIN`
   * (0.95). `high` draws 0.8 -- the screen is fill-bound there, measured +1 to
   * +5 ms median on a 110-tile screen at 0.95 (the lead, 23 Oct).
   */
  smokeBillboardGain?: number;
  /**
   * The falling rain and the ripples (GH-871 P4 T8; R-8), read only by a
   * renderer built with `weather: 'rain'` -- no shipped map rains, so on every
   * shipped map this field changes nothing. `drops` is the rain batch's
   * instance count (`three/units/rain-batch.ts`; 0 builds none) and `ripples`
   * whether the wet ground draws its rings. Absent means "no opinion" (a test
   * fake, a caller that predates it) and reads `high`'s (`rainQualityOf`,
   * `three/weather.ts`). The cost run steps `drops` down `RAIN_LADDER` when a
   * preset is over its budget. There is no open-puddle flag: the lead removed
   * the open-ground puddle terms at S-L1 (30 Oct).
   */
  rain?: { drops: number; ripples: boolean; ground?: WetGroundTier };
  /**
   * What vehicles do to the vegetation (GH-984 N2; `three/terrain/disturb.ts`): `slots` is how many disturbers the
   * foliage and trunk vertex shader loops over (the 24/16/8/0 ladder the cost run steps down), `wakes` whether a
   * moving hull draws its 1.5 s capsule or only a disc at the hull, `foot` whether infantry bend the grass too (weakly).
   * Absent means `high`'s (`natureQualityOf`), like every other optional field here. Clods ride `fxDetail`
   * (0 drops them); the churn decal is kept on every preset.
   */
  nature?: NatureQuality;
  /**
   * GH-1223: presentation-only physics (Rapier; `three/physics/`). `ragdolls` is how many dying infantry FIGURES may be
   * ragdolls at once; past it a death keeps the animated fall. **0 on every preset** (shipped dark, the lead's ruling
   * L4, 10 Nov 2026) until the lead has seen them: the sandbox flag `&ragdoll` raises it to 16 for a look. At 0 the
   * WASM is never even fetched, so `low` pays nothing, ever. Absent reads 0. GH-1400: the lead's caps (16 Nov 2026: `high` 16,
   * `medium` 8, `low` 0) are wired in `three/preset-live.ts` behind `RAGDOLL_PRESETS_LIVE`, OFF until the Metal read; they are
   * not written here because this table is on the entry's static closure, at its byte ceiling; the renderer's lazy chunk resolves them.
   */
  physics?: PhysicsQuality;
  /**
   * Soft particles (GH-1227 slice 1; `three/soft-depth.ts`, the design
   * `docs/superpowers/specs/2026-11-11-soft-particles-design.md`): the
   * flipbook's smoke pass fades its alpha by the scene depth where a billow
   * meets the ground or a wall. WebGL2 only. Absent or `false` builds nothing
   * and leaves every program byte for byte; no preset sets it HERE (the design's
   * decisions table). GH-1400: the lead's ruling (16 Nov 2026, `high`
   * only, at a G-cost of 2 ms or less) is wired in `three/preset-live.ts` behind `SOFT_PARTICLES_PRESET_LIVE`, ON since 17 Nov.
   */
  softParticles?: boolean;
  /**
   * GH-1197 P2: the 3D debris pool (`three/units/debris-pool.ts`). `pool` pieces in all, a third per shape (0
   * builds none: `low` throws the dirt flipbook only); `shadows` casts them into the sun's map (`high` only).
   * Absent means `high`'s (`debrisQualityOf`). The design's cost table: high +3 colour and +3 shadow draws and
   * at most 49k triangles, medium +3 draws, low none.
   */
  debris?: DebrisQuality;
  /**
   * GH-1167 S5: the 3D grass field on a node boot of a map whose tones carry `grassField` (design 2026-11-11, decision 8).
   * `'full'` draws the LOD bands as specified (LOD0 at zoom >= 1.5, LOD1 at >= 0.9); `'coarse'` moves both bands one step
   * coarser (x 1.2); `'off'` builds no field, and the node boot draws today's sward strokes and Meshy tufts. Absent means
   * `high`'s (`grassQualityOf`). The legacy path never reads it.
   */
  grass?: 'full' | 'coarse' | 'off';
  /**
   * GH-1226 S5: the node ground's height and slope blend (design 2026-11-12, section 3.5 and decision 9). `'full'` compiles the whole
   * stage; `'tone'` compiles it without the texture edge and the joints (a graph choice made once, at the next boot). Absent means
   * `high`'s (`groundBlendQualityOf`). The legacy path never reads it.
   */
  groundBlend?: 'full' | 'tone';
  /**
   * GH-2647: the decor rock batch's M2 detail layer (`three/terrain/rock-detail.ts`). `false` draws the rock on the plain ramp
   * material with no `rlRockH`, dev's batch exactly, so `low` is untouched by the layer. Absent means `high`'s (`rockDetailQualityOf`).
   */
  rockDetail?: boolean;
}

/** `RenderQuality.debris`: see there. */
export interface DebrisQuality {
  readonly pool: number;
  readonly shadows: boolean;
}

/** `RenderQuality.physics`: see there. `ragdolls` is a rung of the 16/8/4/0 cost ladder. */
export interface PhysicsQuality {
  ragdolls: 0 | 4 | 8 | 16;
}

/** The ragdoll cap the sandbox's `&ragdoll` flag forces (the design's `high` figure). */
export const RAGDOLL_SHOWCASE_CAP = 16;

/** `RenderQuality.nature`: see there. `slots` is a rung of `DISTURB_LADDER`. */
export interface NatureQuality {
  slots: 0 | 8 | 16 | 24;
  wakes: boolean;
  foot: boolean;
}

/**
 * How much of the wet ground program a preset compiles (GH-871 cheap-wet follow-up; `terrain/mesh.ts`'s
 * `WET_PROGRAM_TIERS` says what each tier is). `full` is P4's program, byte for byte; `lite` and `minimal`
 * drop terms at COMPILE time. Absent means `full`, like every other `rain` field.
 */
export type WetGroundTier = 'full' | 'lite' | 'minimal';

export const QUALITY_PRESETS: Readonly<Record<'low' | 'medium' | 'high', RenderQuality>> = {
  // Was drops 900 (and 1500 before it): the P4 final-tip cost run read NET (total wet) 0.5 / 0.5 / 0.4 ms against low's +0.4 budget (z1 / z1.6 / z2.5) at load 3-5 (GH-871).
  // The first step, 1500 -> 900, followed 0.7 and 0.9 ms at zoom 2.5, twice.
  low: { grade: false, ao: false, smaa: false, shadowMapSize: 1024, bloom: 'off', shadowFit: 'view', fxDetail: 0, rain: { drops: 525, ripples: false, ground: 'minimal' }, nature: { slots: 8, wakes: false, foot: false }, debris: { pool: 0, shadows: false }, grass: 'off', groundBlend: 'tone', physics: { ragdolls: 0 }, rockDetail: false },
  medium: { grade: true, ao: false, smaa: true, shadowMapSize: 2048, bloom: 'off', shadowFit: 'view', fxDetail: 1, rain: { drops: 3500, ripples: true, ground: 'lite' }, nature: { slots: 16, wakes: true, foot: false }, debris: { pool: 512, shadows: false }, grass: 'coarse', groundBlend: 'full', physics: { ragdolls: 0 } },
  high: {
    grade: true,
    ao: true,
    smaa: true,
    shadowMapSize: 4096,
    bloom: 'quarter',
    shadowFit: 'view',
    aoScale: 0.25,
    fxDetail: 1,
    smokeBillboardGain: 0.8,
    rain: { drops: 6000, ripples: true, ground: 'full' },
    nature: { slots: 24, wakes: true, foot: true },
    physics: { ragdolls: 0 },
    debris: { pool: 1024, shadows: true },
    grass: 'full',
    groundBlend: 'full',
  },
};

/** A preset's grass field, `high`'s when it names none (GH-1167 S5). */
export function grassQualityOf(q: RenderQuality | undefined): 'full' | 'coarse' | 'off' {
  return q?.grass ?? (QUALITY_PRESETS.high.grass as 'full');
}

/** A preset's debris pool, `high`'s when it names none. */
export function debrisQualityOf(q: RenderQuality | undefined): DebrisQuality {
  return q?.debris ?? (QUALITY_PRESETS.high.debris as DebrisQuality);
}

/** A preset's rock detail layer, on when it names none (GH-2647: `high` and `medium` draw it, `low` does not). */
export function rockDetailQualityOf(q: RenderQuality | undefined): boolean {
  return q?.rockDetail ?? true;
}

/** A preset's ground blend, `high`'s when it names none (GH-1226 S5). */
export function groundBlendQualityOf(q: RenderQuality | undefined): 'full' | 'tone' {
  return q?.groundBlend ?? (QUALITY_PRESETS.high.groundBlend as 'full');
}
