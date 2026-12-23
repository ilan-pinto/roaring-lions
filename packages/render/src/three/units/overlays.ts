/**
 * Phase C: the unit overlay tier -- selection rings, HP bars, suppression
 * bars, control-group badges, a garrison hover highlight, order markers, and
 * the tutorial focus ring. `ThreeRenderer.addOrderMarker()` was an empty
 * function body and nothing else in this backend drew any of the above at
 * all, which is why clicking a unit visibly selected it (`ThreeRenderer
 * .selection` genuinely changed) while nothing appeared on screen to show
 * it -- the bug this phase exists to fix, not a cursor or input-handling
 * defect.
 *
 * `render-order.ts`'s own top comment is this module's spec for WHERE things
 * draw; this file's job is WHAT draws and in what shape, ported from
 * `renderer.ts`'s single per-entity unit loop (`renderer.ts:1898` onward,
 * `const g = this.unitsG`) and its trailing per-frame overlay passes.
 *
 * **The weapon-envelope rings, the shepherd radius and the engagement
 * reticles ARE here** -- this paragraph said they were "NOT ported, out of
 * this phase's named scope" until 2026-09-20, which stopped being true when
 * Phase C's successor drew them and was by then actively misleading to
 * anyone reading this file to find where rings live. They are in
 * `ThreeRenderer.updateOverlays`, built from the primitives below; the
 * range envelope is one `ellipseAnnulusFill` plus two `ellipseRing` calls
 * per selected unit (shell Phase 2 Task 16, ruling R-12).
 *
 * Split the same way `units/fx.ts` and `units/structures.ts` already are:
 * `./overlay-geometry.ts` is the pure half (pixel-space triangle arithmetic,
 * no `THREE.*`, its own test file); everything below the divide here is
 * GPU-facing construction that needs a real `WebGLRenderer` to *use* (though
 * not to *construct* -- see `fx.test.ts`'s own precedent for why plain
 * `THREE.*` JS-side objects build fine under `environment: 'node'`).
 *
 * ## Two draw calls, not one, and why the numeral is its own class
 *
 * `OverlayBatch` is `TracerBatch`'s structural twin, generalised from fixed
 * quads to arbitrary triangles (`overlay-geometry.ts`'s own top comment) --
 * one non-instanced `THREE.Mesh`, vertex-coloured, rebuilt fully every
 * frame, `setDrawRange`-trimmed to what was actually pushed. It draws every
 * overlay this phase names except one: the control-group badge's NUMERAL.
 *
 * Pixi draws that numeral into a DIFFERENT container than its own badge
 * ring (`render-order.ts`'s closing paragraphs have the full trap), so
 * folding it into `OverlayBatch` -- one shared `renderOrder`, matching what
 * Pixi does for the ring -- would lift the numeral above FX where Pixi
 * covers it. It also needs a TEXTURE (nine pre-rendered glyphs, `1`-`9`,
 * the only values a control group's numeral is ever assigned), which
 * `OverlayBatch`'s vertex-coloured material has no attribute for. Both
 * differences are real, not incidental, so `NumeralBatch` is a second,
 * smaller batch of the same non-instanced-and-rebuilt shape, its own
 * texture, its own material, and `BADGE_NUMERAL_RENDER_ORDER` instead of
 * `OVERLAY_RENDER_ORDER`.
 *
 * ## `depthTest: false` on both, deliberately -- this is a port, not a fix
 *
 * Pixi's `unitsG` paints after `spriteLayer`/`fxAboveG` unconditionally,
 * with no depth buffer at all -- an overlay is never occluded by a building
 * or another unit's sprite, only by fog (`render-order.ts`'s own closing
 * paragraphs, "so in Pixi every overlay draws UNDER fog, never over it").
 * `depthTest: false` plus `OVERLAY_RENDER_ORDER`/`BADGE_NUMERAL_RENDER_ORDER`
 * sitting below the retired fog band reproduces exactly that -- fog no
 * longer competes with any object, so the fog half is settled by the post
 * pass instead (`../fog-pass.ts`), which dims an overlay reaching onto
 * unobserved ground by the same amount as that ground. Real depth
 * buffer arbitration would be a BEHAVIOUR CHANGE from what Pixi ships (a
 * selected unit standing behind a building, from this camera's fixed
 * dimetric angle, would lose its ring to the building's own depth -- Pixi
 * never does that), not a faithful port of it.
 */
import * as THREE from 'three';
import { hexToLinear } from '../terrain/shared';
import {
  createTriangleSoup,
  resetSoup,
  pushRectPx,
  pushRectStrokePx,
  pushLinePx,
  pushTrianglePx,
  pushEllipseFanPx,
  pushEllipseRingPx,
  pushEllipseAnnulusFillPx,
  pushDashedEllipseRingPx,
  ellipseDashAngles,
  desaturateHex,
  pushPolygonStrokeWorld,
  pushLineWorld,
  billboardPoint,
  OVERLAY_RING_SEGMENTS,
  type TriangleSoup,
  type OverlayColor,
  type WorldPoint,
  type DashedRingStyle,
  type EllipseDash,
} from './overlay-geometry';
import { OVERLAY_RENDER_ORDER, BADGE_NUMERAL_RENDER_ORDER } from './render-order';
import { paletteHex } from '../palette-hex';
import { colorSlot, isOwnSide } from '../../relation';
import { markFrameUpload, type BatchUploadsMode } from './batch-uploads';

// ---------------------------------------------------------------------------
// Pure: palette-key policy and small per-overlay-kind numeric formulas. No
// THREE.* below this line yet -- mirrors fx.ts's own split, for the same
// reason: "which colour key" and "how big is the crosshair at this fade
// fraction" are decisions, not GPU state, and belong where a test can reach
// them with no WebGLRenderer in sight.
// ---------------------------------------------------------------------------

/** Pixi's own unit-loop silhouette radius (`renderer.ts`'s `const r = type
 *  .isSoft ? 7 : 11`), redeclared here for the same import-boundary reason
 *  every other constant ported from `renderer.ts` in this backend is: that
 *  file pulls in pixi.js at module scope. Every HP bar/suppression bar/
 *  selection-ring/badge offset below is expressed relative to this, exactly
 *  as Pixi's own literals are. */
export function unitOverlayRadiusPx(isSoft: boolean): number {
  return isSoft ? 7 : 11;
}

/**
 * Palette key for an HP bar's fill colour at a given ratio -- Pixi's own
 * `hpRatio > 0.5 ? '#6B8A4A' : hpRatio > 0.25 ? '#E8C33A' : '#D93A2B'`
 * (`renderer.ts`'s unit loop), expressed as the palette keys those three
 * literals happen to equal (`scrub.0`, `team.neutral`, `team.hostile`) --
 * "colour is looked up, never computed" (this task's own constraint): this
 * function decides WHICH key, `ThreeRenderer` resolves it.
 */
export function hpBarColorKey(ratio: number, friendly: boolean): string {
  if (ratio > 0.5) return 'scrub.0';
  // VR-03 (lead, 8 Oct): the player's own unit never wears the ENEMY colour
  // over its head. Low health on a friendly stays on the warn key -- the one
  // the HUD's `--warn` already maps to -- and the bar's length carries how
  // low; the red tier is kept for a hostile (or neutral) unit only.
  if (ratio > 0.25 || friendly) return 'team.neutral';
  return 'team.hostile';
}

/** THE world legibility halo (VR-35): the one dark edge every ring, contact
 *  mark, group badge, HP frame, fire-link pulse, objective zone and refuge
 *  ring draws its colour on, so a mark holds its edge on pale sand. It was
 *  three keys -- `shadow.1` here, `shadow.2` round the objective zone,
 *  `shadow.0` under the refuge ring -- three adjacent steps of one ramp
 *  (#14150F / #0A0A08 / #23241F) doing one job. The UI's own halo is
 *  `--type-shadow` (`theme.css`'s `--halo`), deliberately a step lighter for
 *  type set on terrain. */
export const WORLD_HALO_COLOR_KEY = 'shadow.1';
export const WORLD_HALO_FALLBACK = paletteHex(WORLD_HALO_COLOR_KEY);

/** Palette key for the HP bar's dark backing rect -- Pixi's `#14150F`: the
 *  world halo, framing the bar. */
export const HP_BG_COLOR_KEY = WORLD_HALO_COLOR_KEY;
/** Palette key for the suppression bar's fill -- Pixi's `#FFB43C`. */
export const SUPPRESSION_COLOR_KEY = 'vfx.fire';
/** Palette key for a selection ring/badge/order-marker/hover-highlight/
 *  tutorial-ring's DEFAULT colour (no control-group override) -- Pixi's
 *  `#B8FF5A`, used verbatim across every one of those five call sites. */
export const OVERLAY_ACCENT_COLOR_KEY = 'vfx.tracer';
/** Palette key for the badge numeral's own fixed fill -- Pixi's `#14150F`,
 *  the same value as `HP_BG_COLOR_KEY` (a different UI purpose, the same
 *  palette swatch, exactly as Pixi's own literal hex values coincide). */
export const BADGE_TEXT_COLOR_KEY = 'shadow.1';

/** Palette key for the veterancy chevron -- the same swatch `theme.css`'s
 *  `--commend` maps to, so a stripe is one colour on the card, the board
 *  and the unit. */
export const STRIPE_COLOR_KEY = 'dust.0';

/**
 * Palette key for the objective zone's outline and fill -- Pixi's own
 * `this.objectiveZoneState === 'contested' ? '#D93A2B' : this
 * .objectiveZoneState === 'unheld' ? '#E8C33A' : '#B8FF5A'` (`renderer.ts`'s
 * objective-zone block), expressed as the palette keys those three literals
 * happen to equal -- `team.hostile`, `team.neutral`, and `vfx.tracer` (the
 * same key `OVERLAY_ACCENT_COLOR_KEY` above already names for "held", since
 * both are Pixi's identical `#B8FF5A`).
 */
export function objectiveZoneColorKey(state: 'held' | 'unheld' | 'contested' | 'target'): string {
  // A raze/collapse zone is ground to bring down: the hostile colour, like
  // a contested hold, but steady -- see objectiveZonePulse.
  if (state === 'contested' || state === 'target') return 'team.hostile';
  if (state === 'unheld') return 'team.neutral';
  return OVERLAY_ACCENT_COLOR_KEY;
}

/**
 * Whether a zone's outline is DASHED (VR-36, the lead's ruling of
 * 2026-10-08): not held and contested are, held and target are solid. The
 * colour is unchanged; the dash is the second channel, because held
 * (`vfx.tracer`) and not held (`team.neutral`) measure ΔE 8-17 apart under
 * deuteranopia and protanopia, CVD variants included
 * (`docs/polish/minimap-state.md`). The minimap's `zoneMarkStyle` draws the
 * same split.
 */
export function objectiveZoneDashed(state: 'held' | 'unheld' | 'contested' | 'target'): boolean {
  return state === 'unheld' || state === 'contested';
}

/** The dash, `[on, off]` in world tiles: a 0.6-tile stroke, a 0.4-tile gap, so
 *  a period is one tile and even a 3-tile zone shows three dashes a side. */
export const OBJECTIVE_ZONE_DASH_TILES: readonly [number, number] = [0.6, 0.4];

/** `overlayColor(objectiveZoneColorKey(state), ...)`'s fallback when no
 *  `resolveColor` is supplied -- Pixi's own three literals verbatim, kept
 *  next to the key function above rather than folded into it so the two can
 *  be read side by side against `renderer.ts`'s own ternary. */
export function objectiveZoneFallbackColor(state: 'held' | 'unheld' | 'contested' | 'target'): string {
  if (state === 'contested' || state === 'target') return paletteHex('team.hostile');
  if (state === 'unheld') return paletteHex('team.neutral');
  return paletteHex('vfx.tracer');
}

/**
 * Pixi's own `this.objectiveZoneState === 'held' ? 0.3 : 0.35 + 0.25 *
 * Math.sin(this.frameN * 0.09)` (`renderer.ts`'s objective-zone block) --
 * "held" sits at a fixed low alpha, anything else pulses. Returns exactly
 * the value Pixi's own local variable holds; the call site adds its own
 * `+ 0.25` for the stroke (mirroring Pixi's `pulse + 0.25`) and uses the bare
 * value for the fill, exactly as `renderer.ts` does.
 */
export function objectiveZonePulse(state: 'held' | 'unheld' | 'contested' | 'target', frameN: number): number {
  // Held and target are steady: nothing about them is changing under the
  // player's feet. Unheld and contested pulse, because they are.
  if (state === 'held' || state === 'target') return 0.3;
  return 0.35 + 0.25 * Math.sin(frameN * 0.09);
}

/** World-tile inset `pushPolygonStrokeWorld` uses for the objective zone's
 *  outline -- see that function's own doc comment for why this cannot be a
 *  literal screen-pixel width the way every anchor-based stroke in this file
 *  is. Derived from Pixi's own 2px stroke (`renderer.ts`'s `.stroke({width:
 *  2, ...})`) via `screenOffsetToWorld(2, 0)` -- the same "how far in tile
 *  space does N screen pixels of horizontal movement go" conversion
 *  `overlay-geometry.ts`'s `billboardPoint` is built from -- which resolves
 *  to about 0.044 tile units; rounded up slightly, to 0.05, so the outline
 *  reads as a visible line rather than vanishing at typical gameplay zoom. */
export const OBJECTIVE_ZONE_STROKE_INSET_TILES = 0.11;

/** The dark band the coloured outline sits inside. Added 2026-09-06 after the
 *  lead reported Umm Zeitoun II's hold zone "almost invisible": the unheld
 *  colour is `team.neutral`, a sand yellow, drawn two pixels wide on sand at
 *  gameplay zoom, and the fill was 0.05 alpha -- photographed at zoom 2.5 on
 *  the crest it read as a single faint line. A halo makes any state colour
 *  legible on any ground (arid sand, green basin, road) without changing
 *  which colour says what. Inset is in world tiles like the stroke's own,
 *  for the reason that constant's comment gives; the stroke itself doubled
 *  from 0.05 so the pair reads as a marked edge rather than a hairline. */
export const OBJECTIVE_ZONE_HALO_INSET_TILES = 0.2;
/** Palette key for the halo -- the one world halo (VR-35; it was `shadow.2`,
 *  the ramp's darkest step, one step off every other halo); `overlayColor`
 *  resolves it through the same `paletteColor` every other overlay key uses. */
export const OBJECTIVE_ZONE_HALO_COLOR_KEY = WORLD_HALO_COLOR_KEY;
export const OBJECTIVE_ZONE_HALO_FALLBACK = paletteHex(OBJECTIVE_ZONE_HALO_COLOR_KEY);

/** Palette key for an airborne unit's ground shadow -- Pixi's own `#0A0A08`
 *  (`renderer.ts`'s air-lift shadow ellipse), the same swatch `fog-mesh.ts`
 *  already names `shadow.2` for the identical literal. */
export const AIR_SHADOW_COLOR_KEY = 'shadow.2';

/** Ticks this many `frame()` calls a placed order marker survives -- Pixi's
 *  own `ttl: 80` (`renderer.ts`'s `addOrderMarker`). Counted in frames, not
 *  seconds: Pixi's own `frame()` runs at the display's refresh rate, not the
 *  sim's fixed 20 Hz tick, and this backend's `updateOverlays` decrements it
 *  on the identical cadence for the identical on-screen fade duration. */
export const ORDER_MARKER_TTL = 80;

/**
 * Crosshair half-length, in screen px, at fade fraction `a` (1 = just
 * placed, 0 = about to disappear) -- Pixi's own `s = 10 + (1 - a) * 6`
 * (`renderer.ts`'s order-marker loop): the crosshair grows slightly, from
 * 10px arms to 16px, as it fades out.
 */
export function orderMarkerSize(a: number): number {
  return 10 + (1 - a) * 6;
}

/** Pixi's own queued-route stroke and node literals (`renderer.ts`'s
 *  "Queued route for the selection" block): `stroke({ width: 1.5, alpha:
 *  0.35 })` per leg, `circle(bx, by, 3).fill({ alpha: 0.55 })` at each
 *  leg's end. The colour is `OVERLAY_ACCENT_COLOR_KEY`, the same swatch the
 *  order marker the route ends at already uses. */
export const ROUTE_LINE_WIDTH_PX = 1.5;
export const ROUTE_LINE_ALPHA = 0.35;
export const ROUTE_NODE_RADIUS_PX = 3;
export const ROUTE_NODE_ALPHA = 0.55;

/**
 * The points a selected unit's route runs through, in the order it will be
 * walked: where the unit is now, then its CURRENT goal, then every queued
 * waypoint. The one fact worth pinning is the middle one -- the sim's
 * waypoint queue holds the points AFTER the goal (`Sim.waypointAt`'s "0 =
 * next"), so a route drawn straight from the unit through the queue would
 * skip the leg it is on. Pixi's `legs` array (`renderer.ts`'s route block)
 * builds exactly this list; ported as a function so that order is a test,
 * not a comment. Never called for a halted unit: Pixi skips `moving === 0`
 * before building the list, and so does `ThreeRenderer.updateOverlays`.
 */
export function queuedRouteLegs(
  position: readonly [number, number],
  goal: readonly [number, number],
  waypoints: readonly (readonly [number, number])[]
): (readonly [number, number])[] {
  return [position, goal, ...waypoints];
}

// ---------------------------------------------------------------------------
// Phase D readiness: the six overlay passes the Phase C brief named out of
// scope (this file's own top comment) -- weapon envelopes, the shepherd
// radius, engagement reticles, building integrity + garrison pips, the
// demolition/tunnel-charge progress ring, and mobility/firepower-kill pips.
// Same split as everything above: palette-key policy here, GPU construction
// below the divide.
// ---------------------------------------------------------------------------

/** Palette key for the mobility-kill pip -- Pixi's own `#8E9491`
 *  (`renderer.ts`'s `if (st.mobilityKilled[i] === 1) g.circle(...).fill(
 *  '#8E9491')`), an EXACT match for `gunmetal.1`. */
export const MOBILITY_KILL_COLOR_KEY = 'gunmetal.1';

/**
 * Palette key for a building's integrity-bar FILL at a given HP ratio --
 * Pixi's own `ratio > 0.6 ? '#8E9491' : ratio > 0.3 ? '#E8C33A' : '#D93A2B'`
 * (`renderer.ts`'s building-status block), three EXACT matches:
 * `gunmetal.1`, `team.neutral`, `team.hostile`. A different threshold set
 * from `hpBarColorKey` above (0.6/0.3 here, 0.5/0.25 there) and a different
 * top colour (`gunmetal.1` here, `scrub.0` there) -- Pixi's own two ratio
 * bars are not the same formula, so this is deliberately its own function
 * rather than a shared one with different call-site thresholds.
 */
export function buildingIntegrityColorKey(ratio: number, friendly: boolean): string {
  if (ratio > 0.6) return MOBILITY_KILL_COLOR_KEY;
  // VR-03: the same rule as `hpBarColorKey` -- a building the player holds
  // (garrisoned by, or producing for, the viewer's side) never fills enemy red.
  if (ratio > 0.3 || friendly) return 'team.neutral';
  return 'team.hostile';
}

/** GH-707: the ring under the viewer's OWN down wounded -- amber, `vfx.fire` (the palette's one amber;
 *  the suppression bar wears it too, but that is a bar and this is a ground ring). Any other side's
 *  wounded wear their team colour: the hostile red, or the neutral. */
export const WOUND_OWN_COLOR_KEY = 'vfx.fire';

/** GH-707: the colour of the ring under a down wounded man of `side`, for `viewer`. The viewer's own wear
 *  `ownColor` (the resolved `WOUND_OWN_COLOR_KEY`); anyone else's wear their `teamColors` slot, so a
 *  wounded civilian (side 2) wears the cream civilian slot. The one place the renderer decides it, so a
 *  test (`tools/src/wounded_civ_ring.test.ts`) reads the colour the renderer draws, not a restated key. */
export function woundRingHex(side: number, viewer: number, ownColor: string, teamColors: readonly string[]): string {
  return isOwnSide(side, viewer) ? ownColor : teamColors[colorSlot(side, viewer)];
}

/** Palette key for the demolition/tunnel-charge progress ring's TRACK --
 *  Pixi's own `this.opts.resolveColor ? this.opts.resolveColor('gunmetal.2')
 *  : '#5C625F'` (`renderer.ts`'s charge-ring block) -- already resolved
 *  THROUGH a palette key on the Pixi side, so this is a direct port, not a
 *  derivation. */
export const CHARGE_RING_TRACK_COLOR_KEY = 'gunmetal.2';
/** Palette key for the progress ring's FILL -- Pixi's own
 *  `this.opts.resolveColor('vfx.ember')` fallback `'#E8541E'`, same block. */
export const CHARGE_RING_FILL_COLOR_KEY = 'vfx.ember';
/** `overlayColor(CHARGE_RING_FILL_COLOR_KEY, ...)`'s fallback -- Pixi's own
 *  literal, verbatim. */
export const CHARGE_RING_FILL_FALLBACK_COLOR = paletteHex(CHARGE_RING_FILL_COLOR_KEY);

/**
 * World-tile radius of a weapon envelope ring, expressed in ON-SCREEN
 * pixels for a fixed dimetric camera -- Pixi's own `ring()` closure
 * (`renderer.ts`'s weapon-envelope block): `g.ellipse(ex, ey, tiles *
 * TILE_W * ISO_K, tiles * TILE_H * ISO_K)`, where `ISO_K = Math.SQRT1_2`.
 * Algebraically the SAME formula the tutorial focus ring already uses
 * (`ThreeRenderer.updateOverlays`'s own tutorial-ring block, and its own
 * comment on why a world-tile-radius circle in 2:1 dimetric is an
 * axis-aligned ellipse of these two radii) -- pulled out once here so the
 * weapon envelope, the shepherd radius, and the tutorial ring all compute it
 * the identical way rather than three separately-typed copies of one
 * formula.
 */
export const ISO_K = Math.SQRT1_2;
export function tileRadiusToEllipsePx(tiles: number, tileWPx: number, tileHPx: number): { rightR: number; upR: number } {
  return { rightR: tiles * tileWPx * ISO_K, upR: tiles * tileHPx * ISO_K };
}

/**
 * GH-279: the refuge ring -- where fleeing families are running to, said on
 * the ground for three seconds when a flight line is emitted or the tracker's
 * "Show refuge" is pressed (`ThreeRenderer.pingRefuge`, envelope in
 * `./ground-ping.ts`). Approved as treatment A of the 2026-09-29 mock: a
 * dashed ring, no fill, 2.5 tiles, centred on the mission's refuge marker.
 *
 * 2.5 tiles, not the refuge's zone: the ring says "here", and the zone's
 * own objective outline already says "this ground".
 */
export const REFUGE_RING_TILES = 2.5;
/** `--good` in the UI (`theme.css`: `--good: var(--rl-scrub-0)`), the token
 *  the minimap's refuge cross already wears -- one colour for one place. */
export const REFUGE_RING_COLOR_KEY = 'scrub.0';
export const REFUGE_RING_FALLBACK_COLOR = paletteHex(REFUGE_RING_COLOR_KEY);
/** The one world halo (VR-35; it was `shadow.0`, the minimap cross's own
 *  `--mark-edge`, one step lighter than every other halo in the world).
 *  Measured on the mock (`03A-plain-no-understroke.png`): scrub.0 sits at
 *  nearly the luminance of the sand, and without this edge the ring is lost
 *  over shadowed ground and rooftops. */
export const REFUGE_RING_EDGE_COLOR_KEY = WORLD_HALO_COLOR_KEY;
export const REFUGE_RING_EDGE_FALLBACK_COLOR = paletteHex(REFUGE_RING_EDGE_COLOR_KEY);
/** The green dash: 7 on, 5 off, 2 wide -- the mock's numbers, in overlay
 *  pixels (they scale with zoom like every ring here). */
export const REFUGE_RING_STYLE: DashedRingStyle = { widthPx: 2, dashPx: 7, gapPx: 5 };
/** The under-stroke is this much wider than the dash, split evenly both
 *  sides AND both ends (`DashedRingStyle.extendPx`), at `REFUGE_RING_EDGE_ALPHA`
 *  times the ring's own envelope. */
export const REFUGE_RING_EDGE_EXTRA_PX = 2.5;
export const REFUGE_RING_EDGE_ALPHA = 0.6;
export const REFUGE_RING_EDGE_STYLE: DashedRingStyle = {
  widthPx: REFUGE_RING_STYLE.widthPx + REFUGE_RING_EDGE_EXTRA_PX,
  dashPx: REFUGE_RING_STYLE.dashPx,
  gapPx: REFUGE_RING_STYLE.gapPx,
  extendPx: REFUGE_RING_EDGE_EXTRA_PX / 2,
};

/**
 * GH-113: the strike footprint under the armed cursor -- the splash a precision
 * strike will cover, drawn only while the strike is armed (approved
 * 2026-10-11, decision 6 of `docs/polish/intel-moments.md`). `--hot` in the
 * UI (`theme.css`: `--hot: var(--rl-vfx-fire)`), the dashed ring the mock
 * showed, over the one world halo like the refuge ring, and static: no pulse,
 * so reduced motion has nothing to take away.
 */
export const AIM_FOOTPRINT_COLOR_KEY = 'vfx.fire';
export const AIM_FOOTPRINT_STYLE: DashedRingStyle = { widthPx: 2, dashPx: 5, gapPx: 3 };

/** One drawn aim ring: its radius in tiles, its dash, its palette key. The
 *  halo under it is `haloStyleOf(style)` in `REFUGE_RING_EDGE_COLOR_KEY`. */
export interface AimRingSpec {
  readonly radiusTiles: number;
  readonly style: DashedRingStyle;
  readonly colorKey: string;
}

/** What a fire-support call's armed preview is about (S-F Task 1). Mirrors
 *  `Renderer.aimFootprint.kind`; absent means `strike`, today's single ring. */
export type AimKind = 'strike' | 'barrage' | 'smoke';

/** The barrage's inner ring: the 1.5-tile scatter its rounds land inside
 *  (`ROUNDS.mortar_barrage.scatterFx`), `vfx.ember`, finer and tighter than the
 *  outer so it reads as a second, lesser boundary. Approved mock, ring C. */
export const AIM_SCATTER_COLOR_KEY = 'vfx.ember';
export const AIM_SCATTER_STYLE: DashedRingStyle = { widthPx: 1.5, dashPx: 3, gapPx: 3 };
/** The smoke screen's ring: today's geometry in the obscurant family's main
 *  (`limestone.0`, `--order-obscurant`), so the colour says smoke and no
 *  longer fire. Approved mock, smoke ring A. */
export const AIM_SMOKE_COLOR_KEY = 'limestone.0';

/** The halo that goes under a ring of this style: the same dash, widened. */
export function haloStyleOf(style: DashedRingStyle): DashedRingStyle {
  return {
    widthPx: style.widthPx + REFUGE_RING_EDGE_EXTRA_PX,
    dashPx: style.dashPx,
    gapPx: style.gapPx,
    extendPx: REFUGE_RING_EDGE_EXTRA_PX / 2,
  };
}

/**
 * Field works (#277, spec §6 treatment B): the footprint pad and the aura rings
 * under an armed works key, or round a hovered / selected works structure. An
 * ORDER PREVIEW, never a status mark -- drawn only while the app writes it.
 *
 * The pad is the tile grid as thin lines, flat, no fill and no volume. The
 * rings go through `dashedEllipseRing` and nothing else, each as its halo then
 * its dash (the refuge ring's recipe, measured necessary on sand). The tunnel
 * ring is dotted and sits `AURA_TUNNEL_RING_OFFSET_PX` outside, so a sensor
 * whose tunnel radius equals its sight (the approved 10/10) still shows both.
 */
export const AURA_RING_STYLE: DashedRingStyle = { widthPx: 2, dashPx: 7, gapPx: 5 };
export const AURA_RING_EDGE_STYLE: DashedRingStyle = haloStyleOf(AURA_RING_STYLE);
export const AURA_TUNNEL_RING_STYLE: DashedRingStyle = { widthPx: 2, dashPx: 2, gapPx: 4 };
export const AURA_TUNNEL_RING_EDGE_STYLE: DashedRingStyle = haloStyleOf(AURA_TUNNEL_RING_STYLE);
export const AURA_TUNNEL_RING_OFFSET_PX = 4;
export const AURA_RING_ALPHA = 0.7;
export const PAD_ALPHA = 0.38;
export const PAD_INVALID_ALPHA = 0.6;
export const PAD_LINE_WIDTH_PX = 1.5;
export const AURA_RING_COLOR_KEY = 'team.kedem';
export const AURA_TUNNEL_RING_COLOR_KEY = 'dust.6';
export const PAD_INVALID_COLOR_KEY = 'team.hostile';
export const AURA_RING_FALLBACK_COLOR = paletteHex(AURA_RING_COLOR_KEY);
export const AURA_TUNNEL_RING_FALLBACK_COLOR = paletteHex(AURA_TUNNEL_RING_COLOR_KEY);
export const PAD_INVALID_FALLBACK_COLOR = paletteHex(PAD_INVALID_COLOR_KEY);

/** The grid of a `w` x `h` tile footprint at tile (`x`, `y`) (top-left): `w+1`
 *  lines along one axis and `h+1` along the other, as `[x, 0, tileY]` world
 *  points. The caller sets each end's height from the ground under it. */
export function padGridLines(x: number, y: number, w: number, h: number): readonly [WorldPoint, WorldPoint][] {
  const lines: [WorldPoint, WorldPoint][] = [];
  for (let i = 0; i <= w; i++) lines.push([[x + i, 0, y], [x + i, 0, y + h]]);
  for (let j = 0; j <= h; j++) lines.push([[x, 0, y + j], [x + w, 0, y + j]]);
  return lines;
}

/** One aura ring: halo then dash, in the style its kind names. A `dotted`
 *  ring's radius grows by `AURA_TUNNEL_RING_OFFSET_PX` on both axes. */
export function drawAuraRing(
  batch: Pick<OverlayBatch, 'dashedEllipseRing'>,
  anchor: readonly [number, number, number],
  ring: { readonly radius: number; readonly style: 'dashed' | 'dotted' },
  tileWPx: number,
  tileHPx: number,
  colors: { readonly edge: string; readonly dashed: string; readonly dotted: string }
): void {
  const { rightR, upR } = tileRadiusToEllipsePx(ring.radius, tileWPx, tileHPx);
  if (ring.style === 'dotted') {
    const r = rightR + AURA_TUNNEL_RING_OFFSET_PX;
    const u = upR + AURA_TUNNEL_RING_OFFSET_PX;
    batch.dashedEllipseRing(anchor, r, u, AURA_TUNNEL_RING_EDGE_STYLE, colors.edge, REFUGE_RING_EDGE_ALPHA);
    batch.dashedEllipseRing(anchor, r, u, AURA_TUNNEL_RING_STYLE, colors.dotted, AURA_RING_ALPHA);
  } else {
    batch.dashedEllipseRing(anchor, rightR, upR, AURA_RING_EDGE_STYLE, colors.edge, REFUGE_RING_EDGE_ALPHA);
    batch.dashedEllipseRing(anchor, rightR, upR, AURA_RING_STYLE, colors.dashed, AURA_RING_ALPHA);
  }
}

/**
 * The rings an armed call draws, outermost first. Strike (and an absent kind):
 * one `vfx.fire` ring, unchanged. Barrage: that same ring at the footprint
 * radius plus an inner `vfx.ember` ring at `scatterTiles` -- only when it is a
 * real, smaller ring. Smoke screen: one ring, `limestone.0`.
 *
 * Every ring stays in the overlay band (4). A smoke-screen ring aimed into
 * STANDING smoke therefore draws under `SmokeMesh` (band 5), veiled by up to
 * 0.72 of it: recorded, not fixed -- a new band is out of scope (Q7), and the
 * `shadow.1` halo still carries the ring there.
 */
export function aimRingSpecs(
  kind: AimKind | undefined,
  radiusTiles: number,
  scatterTiles: number | undefined
): readonly AimRingSpec[] {
  switch (kind) {
    case 'smoke':
      return [{ radiusTiles, style: AIM_FOOTPRINT_STYLE, colorKey: AIM_SMOKE_COLOR_KEY }];
    case 'barrage': {
      const outer: AimRingSpec = { radiusTiles, style: AIM_FOOTPRINT_STYLE, colorKey: AIM_FOOTPRINT_COLOR_KEY };
      if (scatterTiles === undefined || !(scatterTiles > 0) || scatterTiles >= radiusTiles) return [outer];
      return [outer, { radiusTiles: scatterTiles, style: AIM_SCATTER_STYLE, colorKey: AIM_SCATTER_COLOR_KEY }];
    }
    default:
      return [{ radiusTiles, style: AIM_FOOTPRINT_STYLE, colorKey: AIM_FOOTPRINT_COLOR_KEY }];
  }
}

/** RGB triple, LINEAR, in 0..1, memoised -- the last step before a resolved
 *  palette hex becomes vertex colour, mirroring `fx.ts`'s own
 *  `cachedHexToLinear` (private there; this module needs its own for the
 *  identical reason: `writeParticleInstances`/`OverlayBatch` both convert a
 *  tiny, effectively fixed set of hex strings every frame, and a fresh
 *  `hexToLinear` parse per overlay per entity per frame would be the
 *  allocation churn that function's own doc comment already argues
 *  against). `OverlayBatch`'s `aColor` attribute reaches `gl_FragColor` with
 *  no shader-side colour-space transform of its own
 *  (`createOverlayMaterial`'s fragment shader below), so the value cached
 *  here must already be linear -- the composer's `OutputPass` is the only
 *  sRGB encode this colour gets (`terrain/shared.ts`'s own `srgbToLinear`
 *  doc comment, "spec §1"). */
const colorCache = new Map<string, OverlayColor>();
export function cachedHexToLinear(hex: string): OverlayColor {
  let rgb = colorCache.get(hex);
  if (!rgb) {
    rgb = hexToLinear(hex);
    colorCache.set(hex, rgb);
  }
  return rgb;
}

/** The range-ring fill's hex, memoised -- `cachedHexToLinear` above has the
 *  whole argument and this is the same one, one step earlier in the same
 *  pipeline. `ThreeRenderer`'s ring block calls `desaturateHex` once per
 *  drawn envelope per frame, and `desaturateHex` builds a STRING; the input
 *  set is the three team colours of whichever colour-vision variant is
 *  active, at one constant amount, so the cache is three entries for the
 *  life of the process and never grows with the selection. Keyed on the
 *  amount too, so a second caller at a different amount cannot silently
 *  collide with this one. */
const desaturateCache = new Map<string, string>();
export function cachedDesaturate(hex: string, amount: number): string {
  const key = `${hex}|${amount}`;
  let out = desaturateCache.get(key);
  if (out === undefined) {
    out = desaturateHex(hex, amount);
    desaturateCache.set(key, out);
  }
  return out;
}

// ---------------------------------------------------------------------------
// GPU-facing: everything below touches THREE.* GPU-side construction.
// ---------------------------------------------------------------------------

/**
 * Vertex-coloured, per-vertex-alpha material for `OverlayBatch` -- the
 * identical shape `fx.ts`'s own `createTracerMaterial` uses (`aColor`/
 * `aAlpha` attributes, flat passthrough shaders), `side: THREE.DoubleSide`
 * for the reason `overlay-geometry.ts`'s own top comment gives (no winding
 * to track per shape when a shape is never viewed edge-on), and
 * `depthTest: false` for the reason this file's own top comment gives (a
 * faithful port of Pixi's un-occluded `unitsG`, not a shortcut).
 */
function createOverlayMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    // GH-943 P3 (T1): the legacy name the node twin table and the census key it by (`material-names.ts`); no program moves.
    name: 'rl-overlay',
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aAlpha;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vColor = aColor;
        vAlpha = aAlpha;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        gl_FragColor = vec4(vColor, vAlpha);
      }
    `,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/** Distinct dashed-ring shapes `OverlayBatch` keeps a layout for before it
 *  starts over. A fixed-radius ring is one entry for the life of the batch;
 *  #277's aura rings add one per aura radius. */
const DASH_LAYOUT_MEMO_CAP = 32;

/**
 * Every overlay this phase draws except the badge numeral (see this file's
 * top comment for why that one is separate): one non-instanced
 * `THREE.Mesh`, rebuilt fully every frame from a `TriangleSoup`
 * (`overlay-geometry.ts`), exactly the `TracerBatch` shape.
 */
export class OverlayBatch {
  readonly mesh: THREE.Mesh;
  private readonly soup: TriangleSoup;
  private readonly positionAttr: THREE.BufferAttribute;
  private readonly colorAttr: THREE.BufferAttribute;
  private readonly alphaAttr: THREE.BufferAttribute;
  /** `dashedEllipseRing`'s layouts, by shape. */
  private readonly dashLayouts = new Map<string, EllipseDash[]>();
  /** GH-1152 (`batch-uploads.ts`): what `endFrame` marks for upload. */
  private uploads: BatchUploadsMode = 'capacity';

  constructor(vertexCapacity: number) {
    this.soup = createTriangleSoup(vertexCapacity);
    const geometry = new THREE.BufferGeometry();
    this.positionAttr = new THREE.BufferAttribute(this.soup.positions, 3);
    this.positionAttr.setUsage(THREE.DynamicDrawUsage);
    this.colorAttr = new THREE.BufferAttribute(this.soup.colors, 3);
    this.colorAttr.setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr = new THREE.BufferAttribute(this.soup.alphas, 1);
    this.alphaAttr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', this.positionAttr);
    geometry.setAttribute('aColor', this.colorAttr);
    geometry.setAttribute('aAlpha', this.alphaAttr);
    geometry.setDrawRange(0, 0);

    this.mesh = new THREE.Mesh(geometry, createOverlayMaterial());
    this.mesh.renderOrder = OVERLAY_RENDER_ORDER;
    // Overlays track every living/selected entity across the whole map,
    // exactly like UnitInstancer/ParticleInstancer/TracerBatch -- see
    // instances.ts's own identical `frustumCulled = false` and its comment
    // for why an origin-centred bounding sphere would be wrong here too.
    this.mesh.frustumCulled = false;
  }

  /** Clears last frame's triangles. Call once per `frame()`, before any
   *  push* call below. */
  beginFrame(): void {
    resetSoup(this.soup);
  }

  rect(
    anchor: readonly [number, number, number],
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    colorHex: string,
    alpha: number
  ): void {
    pushRectPx(this.soup, anchor, x0, y0, x1, y1, cachedHexToLinear(colorHex), alpha);
  }

  rectStroke(
    anchor: readonly [number, number, number],
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    strokeWidthPx: number,
    colorHex: string,
    alpha: number
  ): void {
    pushRectStrokePx(this.soup, anchor, x0, y0, x1, y1, strokeWidthPx, cachedHexToLinear(colorHex), alpha);
  }

  /** A stroked straight line segment -- see `pushLinePx`'s own doc comment
   *  (`overlay-geometry.ts`) for why this soup has no single-primitive
   *  equivalent to Pixi's `g.moveTo(...).lineTo(...).stroke(...)`. */
  line(
    anchor: readonly [number, number, number],
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    widthPx: number,
    colorHex: string,
    alpha: number
  ): void {
    pushLinePx(this.soup, anchor, x0, y0, x1, y1, widthPx, cachedHexToLinear(colorHex), alpha);
  }

  triangle(
    anchor: readonly [number, number, number],
    points: readonly (readonly [number, number])[],
    colorHex: string,
    alpha: number
  ): void {
    pushTrianglePx(this.soup, anchor, points, cachedHexToLinear(colorHex), alpha);
  }

  ellipseFan(
    anchor: readonly [number, number, number],
    rightR: number,
    upR: number,
    colorHex: string,
    alpha: number,
    segments: number = OVERLAY_RING_SEGMENTS
  ): void {
    pushEllipseFanPx(this.soup, anchor, rightR, upR, cachedHexToLinear(colorHex), alpha, segments);
  }

  ellipseRing(
    anchor: readonly [number, number, number],
    rightR: number,
    upR: number,
    strokeWidthPx: number,
    colorHex: string,
    alpha: number,
    segments: number = OVERLAY_RING_SEGMENTS,
    /** On the colour, as the ground rings' dusk gain is (GH-2846). At 1 the cached tuple goes in untouched. */
    gain: number = 1
  ): void {
    const c = cachedHexToLinear(colorHex);
    pushEllipseRingPx(this.soup, anchor, rightR, upR, strokeWidthPx, gain === 1 ? c : [c[0] * gain, c[1] * gain, c[2] * gain], alpha, segments);
  }

  /** A filled band between two concentric ellipses -- the range envelope's
   *  fill, from a weapon's minimum range to its effective range. A zero
   *  inner radius is a disc, so a weapon with no minimum range needs no
   *  branch at the call site (`pushEllipseAnnulusFillPx`'s own doc comment
   *  has why). */
  ellipseAnnulusFill(
    anchor: readonly [number, number, number],
    rIn: number,
    uIn: number,
    rOut: number,
    uOut: number,
    colorHex: string,
    alpha: number,
    segments: number = OVERLAY_RING_SEGMENTS
  ): void {
    pushEllipseAnnulusFillPx(this.soup, anchor, rIn, uIn, rOut, uOut, cachedHexToLinear(colorHex), alpha, segments);
  }

  /**
   * A dashed stroked ellipse, no fill -- the reusable primitive behind the
   * GH-279 refuge ring and #277's aura rings. Same `(rightR, upR)` and the
   * same straddled stroke as `ellipseRing`; `style` names dash, gap, width
   * and an optional end extension for an under-stroke
   * (`overlay-geometry.ts`'s `DashedRingStyle` has why every length is in
   * overlay pixels and therefore scales with zoom). Dashes are spaced by arc
   * length, so they are even all the way round a 2:1 ground ellipse.
   *
   * The layout is memoised by shape: a ring drawn every frame at a fixed
   * radius pays for its perimeter table once. The memo is small and flushed
   * whole when it fills, so a caller animating its radius costs one table
   * per frame rather than an unbounded map.
   */
  dashedEllipseRing(
    anchor: readonly [number, number, number],
    rightR: number,
    upR: number,
    style: DashedRingStyle,
    colorHex: string,
    alpha: number
  ): void {
    const key = `${rightR}|${upR}|${style.dashPx}|${style.gapPx}|${style.extendPx ?? 0}`;
    let dashes = this.dashLayouts.get(key);
    if (!dashes) {
      if (this.dashLayouts.size >= DASH_LAYOUT_MEMO_CAP) this.dashLayouts.clear();
      dashes = ellipseDashAngles(rightR, upR, style);
      this.dashLayouts.set(key, dashes);
    }
    pushDashedEllipseRingPx(this.soup, anchor, rightR, upR, style.widthPx, dashes, cachedHexToLinear(colorHex), alpha);
  }

  /** The objective zone's outline -- see `pushPolygonStrokeWorld`'s own doc
   *  comment for what `insetTiles` means and why it is not a literal
   *  screen-pixel width. */
  polygonStrokeWorld(
    points: readonly WorldPoint[],
    insetTiles: number,
    colorHex: string,
    alpha: number,
    dash?: readonly [number, number]
  ): void {
    pushPolygonStrokeWorld(this.soup, points, insetTiles, cachedHexToLinear(colorHex), alpha, dash);
  }

  /** The engagement-reticle duel line -- see `pushLineWorld`'s own doc
   *  comment for why two independent world points, not one shared anchor. */
  lineWorld(p0: WorldPoint, p1: WorldPoint, widthPx: number, colorHex: string, alpha: number): void {
    pushLineWorld(this.soup, p0, p1, widthPx, cachedHexToLinear(colorHex), alpha);
  }

  /** Uploads this frame's triangles and trims the draw range to what was
   *  actually pushed -- call once per `frame()`, after every push* call. */
  endFrame(): void {
    this.mesh.geometry.setDrawRange(0, this.soup.count);
    markFrameUpload([this.positionAttr, this.colorAttr, this.alphaAttr], this.soup.count, this.uploads);
  }

  /** GH-1152: `'drawn'` on a node boot (`RendererOptions.nodeDraw.batchUploads`); a legacy boot keeps `'capacity'`. */
  setUploads(mode: BatchUploadsMode): void {
    this.uploads = mode;
  }

  get uploadsMode(): BatchUploadsMode {
    return this.uploads;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/** Digits a control-group badge can ever carry -- groups run 1-9
 *  (`data/palette.json`'s own `reserved.group` has exactly nine entries,
 *  `g1`-`g9`, and `ThreeRenderer.unitGroup`/`opts.groupColors` both follow
 *  that range), so nine pre-rendered glyphs cover every real value; a
 *  caller passing anything else is silently skipped, mirroring `NumeralBatch
 *  .push`'s own bounds check below. */
const NUMERAL_DIGITS = 9;
/** Texture-space pixels per digit cell -- resolution of the pre-rendered
 *  glyph atlas, unrelated to the on-screen size a pushed quad ends up at
 *  (that is `widthPx`/`heightPx`, `NumeralBatch.push`'s own arguments). 64
 *  is comfortably sharp at any zoom this camera reaches. */
const NUMERAL_CELL_PX = 64;

/**
 * Builds the nine-digit glyph atlas `NumeralBatch` samples from -- one
 * canvas, `'1'`-`'9'` laid out left to right, `fillColorHex` already
 * resolved (this module's own "colour is looked up, never computed" rule:
 * the caller resolves the palette key, this function only paints with the
 * result).
 *
 * `flipY = false`, set explicitly rather than left at three.js's own
 * `Texture` default (`true`): a canvas's row 0 is visually its TOP, and
 * `NumeralBatch.push` assigns UV `v = 0` to its quad's own top edge
 * (`overlay-geometry.ts`'s Pixi y-down convention, same as everywhere else
 * in this file) -- with the default flip left on, three.js would sample the
 * atlas upside down, which for a digit is not a symmetric, invisible
 * mirroring the way `pushEllipseFanPx`'s own angle convention is: a `6`
 * flipped vertically reads as a `9`.
 */
function buildDigitTexture(fillColorHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = NUMERAL_CELL_PX * NUMERAL_DIGITS;
  canvas.height = NUMERAL_CELL_PX;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('overlays: 2D canvas context unavailable for badge numerals');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = fillColorHex;
  ctx.font = `bold ${Math.floor(NUMERAL_CELL_PX * 0.72)}px monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let d = 1; d <= NUMERAL_DIGITS; d++) {
    const cx = (d - 1) * NUMERAL_CELL_PX + NUMERAL_CELL_PX / 2;
    ctx.fillText(String(d), cx, NUMERAL_CELL_PX / 2 + 1);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  // The canvas holds an sRGB COLOUR (`fillColorHex`, `shadow.1`), so it is
  // decoded like every base-colour map in the game (CLAUDE.md's colour
  // pipeline). Left at three's default `NoColorSpace` (until WP-P4, PA-18),
  // the near-black ink was read as a linear value and encoded on the way
  // out, and the digit drew mid-grey on its pale disc.
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * The control-group badge's NUMERAL -- see this file's top comment for why
 * it is a second batch rather than folded into `OverlayBatch`. Same
 * non-instanced, rebuilt-every-frame shape, textured instead of vertex-
 * coloured: one quad per grouped, visible, living entity, UV-addressed into
 * `buildDigitTexture`'s nine-cell atlas by that entity's own group number.
 */
export class NumeralBatch {
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.MeshBasicMaterial;
  /** Built lazily, on the first digit actually pushed -- see `ensureTexture`'s
   *  own doc comment for why the constructor must not touch `document`. */
  private texture: THREE.CanvasTexture | null = null;
  private readonly fillColorHex: string;
  private readonly positions: Float32Array;
  private readonly uvs: Float32Array;
  private readonly positionAttr: THREE.BufferAttribute;
  private readonly uvAttr: THREE.BufferAttribute;
  private count = 0;

  /** `entityCapacity` quads' worth of room -- 6 vertices (2 triangles)
   *  each, matching every other non-indexed shape in this file. */
  constructor(entityCapacity: number, fillColorHex: string) {
    this.fillColorHex = fillColorHex;
    const vertexCapacity = entityCapacity * 6;
    this.positions = new Float32Array(vertexCapacity * 3);
    this.uvs = new Float32Array(vertexCapacity * 2);
    const geometry = new THREE.BufferGeometry();
    this.positionAttr = new THREE.BufferAttribute(this.positions, 3);
    this.positionAttr.setUsage(THREE.DynamicDrawUsage);
    this.uvAttr = new THREE.BufferAttribute(this.uvs, 2);
    this.uvAttr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', this.positionAttr);
    geometry.setAttribute('uv', this.uvAttr);
    geometry.setDrawRange(0, 0);

    // `map: null` here, not `buildDigitTexture(...)` -- see `ensureTexture`.
    this.material = new THREE.MeshBasicMaterial({
      map: null,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.renderOrder = BADGE_NUMERAL_RENDER_ORDER;
    this.mesh.frustumCulled = false;
  }

  /**
   * Builds `buildDigitTexture`'s canvas atlas on first use rather than in
   * the constructor. `ThreeRenderer` is constructed (and, in
   * `ThreeRenderer.test.ts`, disposed) under `environment: 'node'`, which
   * has no `document` at all -- unlike `new THREE.WebGLRenderer(...)`
   * (mocked in that suite for the identical reason), a `document.
   * createElement('canvas')` call has no such stand-in and would throw the
   * moment any mission with a control group constructed this class. Every
   * OTHER member this class's constructor builds (`BufferGeometry`,
   * `MeshBasicMaterial`, `Mesh`) is plain, GPU-free `THREE.*` JS-side
   * construction, exactly the shape `fx.test.ts`'s own top comment already
   * establishes as headless-safe -- this is the one exception, and this is
   * why it is deferred instead.
   */
  private ensureTexture(): void {
    if (this.texture) return;
    this.texture = buildDigitTexture(this.fillColorHex);
    this.material.map = this.texture;
    this.material.needsUpdate = true;
  }

  beginFrame(): void {
    this.count = 0;
  }

  /**
   * One digit quad, `widthPx` x `heightPx`, centred `centerRightPx`/
   * `centerUpPx` screen pixels from `anchor` (the same `billboardPoint`
   * convention every push* function in `overlay-geometry.ts` uses).
   * `digit` outside `1..9` (nothing to draw -- `unitGroup` reports 0 for
   * "no group") or past this batch's own capacity is silently skipped,
   * matching `TriangleSoup`'s own past-capacity behaviour.
   */
  push(
    anchor: readonly [number, number, number],
    centerRightPx: number,
    centerUpPx: number,
    widthPx: number,
    heightPx: number,
    digit: number
  ): void {
    if (digit < 1 || digit > NUMERAL_DIGITS) return;
    const vertexCapacity = this.positions.length / 3;
    if (this.count + 6 > vertexCapacity) return;
    this.ensureTexture();

    const x0 = centerRightPx - widthPx / 2;
    const x1 = centerRightPx + widthPx / 2;
    // Pixi y-down convention (overlay-geometry.ts's own): "up" is negative.
    const yTop = -centerUpPx - heightPx / 2;
    const yBot = -centerUpPx + heightPx / 2;
    const u0 = (digit - 1) / NUMERAL_DIGITS;
    const u1 = digit / NUMERAL_DIGITS;

    const corners: readonly [number, number, number, number][] = [
      [x0, yTop, u0, 0],
      [x1, yTop, u1, 0],
      [x1, yBot, u1, 1],
      [x0, yTop, u0, 0],
      [x1, yBot, u1, 1],
      [x0, yBot, u0, 1],
    ];
    for (const [xPx, yPx, u, v] of corners) {
      // billboardPoint's own upPx is positive-up; yPx above is Pixi's own
      // positive-down, so it negates going in -- identical convention to
      // pushVertexPx in overlay-geometry.ts.
      const [wx, wy, wz] = billboardPoint(anchor, xPx, -yPx);
      const i = this.count;
      this.positions[i * 3] = wx;
      this.positions[i * 3 + 1] = wy;
      this.positions[i * 3 + 2] = wz;
      this.uvs[i * 2] = u;
      this.uvs[i * 2 + 1] = v;
      this.count++;
    }
  }

  endFrame(): void {
    this.mesh.geometry.setDrawRange(0, this.count);
    this.positionAttr.needsUpdate = true;
    this.uvAttr.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.texture?.dispose();
  }
}

/** Texture-space pixels per chevron cell -- see `NUMERAL_CELL_PX`'s own doc
 *  comment; the same reasoning applies here, unrelated to on-screen size. */
const CHEVRON_CELL_PX = 64;
/** Stripe counts a veteran ever carries -- `sim.ts`'s own `spawn()` clamps
 *  `veterancy` to `0..3`, and 0 never reaches `ChevronBatch.push` at all
 *  (`ThreeRenderer`'s own `stripes > 0` guard at the call site), so three
 *  cells cover every value this batch is ever asked to draw. */
const CHEVRON_CELLS = 3;

/**
 * Builds the three-cell chevron glyph atlas `ChevronBatch` samples from --
 * one canvas, cell `n` (1-indexed) holding `n` chevrons ("^") stacked
 * vertically, `fillColorHex` already resolved (this module's own "colour is
 * looked up, never computed" rule -- see `buildDigitTexture`'s identical
 * comment). `flipY = false` for the identical reason `buildDigitTexture`
 * sets it: `ChevronBatch.push` assigns UV `v = 0` to its quad's own top
 * edge, and a chevron flipped vertically is not the same mark (it points
 * the other way), so leaving three.js's own default flip on would be wrong
 * here for the same reason it would turn a `6` into a `9`.
 */
function buildChevronTexture(fillColorHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = CHEVRON_CELL_PX * CHEVRON_CELLS;
  canvas.height = CHEVRON_CELL_PX;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('overlays: 2D canvas context unavailable for chevrons');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = fillColorHex;
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Cell n holds n chevrons stacked vertically, each a "^" 36 px wide and 14 px tall.
  for (let n = 1; n <= CHEVRON_CELLS; n++) {
    const cx = (n - 1) * CHEVRON_CELL_PX + CHEVRON_CELL_PX / 2;
    const total = n * 16;
    const top = CHEVRON_CELL_PX / 2 - total / 2;
    for (let k = 0; k < n; k++) {
      const y = top + k * 16 + 14;
      ctx.beginPath();
      ctx.moveTo(cx - 18, y);
      ctx.lineTo(cx, y - 14);
      ctx.lineTo(cx + 18, y);
      ctx.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * The veterancy chevron -- `NumeralBatch`'s structural twin (see this file's
 * top comment for why a textured quad is its own batch rather than folded
 * into `OverlayBatch`): one quad per living, visible entity of the viewer's side with
 * `sim.state.veterancy[i] > 0`, UV-addressed into `buildChevronTexture`'s
 * three-cell atlas by that entity's own stripe count. Drawn at the same
 * `BADGE_NUMERAL_RENDER_ORDER` band as the numeral -- both are textured,
 * both need to sit above the vertex-coloured overlay tier for the identical
 * reason (this file's top comment) -- at the unit's top-RIGHT corner,
 * opposite the group badge's top-left.
 */
export class ChevronBatch {
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.MeshBasicMaterial;
  /** Built lazily, on the first chevron actually pushed -- see
   *  `NumeralBatch.ensureTexture`'s own doc comment for why the constructor
   *  must not touch `document` (this class is constructed under the same
   *  `environment: 'node'` `ThreeRenderer.test.ts` suite). */
  private texture: THREE.CanvasTexture | null = null;
  private readonly fillColorHex: string;
  private readonly positions: Float32Array;
  private readonly uvs: Float32Array;
  private readonly positionAttr: THREE.BufferAttribute;
  private readonly uvAttr: THREE.BufferAttribute;
  private count = 0;

  /** `entityCapacity` quads' worth of room -- 6 vertices (2 triangles)
   *  each, matching `NumeralBatch` and every other non-indexed shape in
   *  this file. */
  constructor(entityCapacity: number, fillColorHex: string) {
    this.fillColorHex = fillColorHex;
    const vertexCapacity = entityCapacity * 6;
    this.positions = new Float32Array(vertexCapacity * 3);
    this.uvs = new Float32Array(vertexCapacity * 2);
    const geometry = new THREE.BufferGeometry();
    this.positionAttr = new THREE.BufferAttribute(this.positions, 3);
    this.positionAttr.setUsage(THREE.DynamicDrawUsage);
    this.uvAttr = new THREE.BufferAttribute(this.uvs, 2);
    this.uvAttr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', this.positionAttr);
    geometry.setAttribute('uv', this.uvAttr);
    geometry.setDrawRange(0, 0);

    // `map: null` here, not `buildChevronTexture(...)` -- see `ensureTexture`.
    this.material = new THREE.MeshBasicMaterial({
      map: null,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.renderOrder = BADGE_NUMERAL_RENDER_ORDER;
    this.mesh.frustumCulled = false;
  }

  /** Builds `buildChevronTexture`'s canvas atlas on first use rather than in
   *  the constructor -- see `NumeralBatch.ensureTexture`'s own doc comment
   *  for the full reason; identical here. */
  private ensureTexture(): void {
    if (this.texture) return;
    this.texture = buildChevronTexture(this.fillColorHex);
    this.material.map = this.texture;
    this.material.needsUpdate = true;
  }

  beginFrame(): void {
    this.count = 0;
  }

  /**
   * One chevron quad, `widthPx` x `heightPx`, centred `centerRightPx`/
   * `centerUpPx` screen pixels from `anchor` (the same `billboardPoint`
   * convention every push* function in `overlay-geometry.ts` uses, and
   * `NumeralBatch.push`'s own). `stripes` is `sim.state.veterancy[i]`
   * verbatim -- a plain `number` (a `Uint8Array` element), not a `1|2|3`
   * literal type, matching `NumeralBatch.push`'s own `digit: number` shape
   * so the call site needs no cast. Practically 1-3 (`sim.ts`'s `spawn()`
   * clamps `veterancy` to `0..3`, and the call site never pushes 0 -- see
   * `ThreeRenderer`'s own `stripes > 0` guard); anything outside `1..3`
   * (nothing to draw) or past this batch's own capacity is silently
   * skipped, matching `NumeralBatch.push`'s own bounds check.
   */
  push(
    anchor: readonly [number, number, number],
    centerRightPx: number,
    centerUpPx: number,
    widthPx: number,
    heightPx: number,
    stripes: number
  ): void {
    if (stripes < 1 || stripes > CHEVRON_CELLS) return;
    const vertexCapacity = this.positions.length / 3;
    if (this.count + 6 > vertexCapacity) return;
    this.ensureTexture();

    const x0 = centerRightPx - widthPx / 2;
    const x1 = centerRightPx + widthPx / 2;
    // Pixi y-down convention (overlay-geometry.ts's own): "up" is negative.
    const yTop = -centerUpPx - heightPx / 2;
    const yBot = -centerUpPx + heightPx / 2;
    const u0 = (stripes - 1) / CHEVRON_CELLS;
    const u1 = stripes / CHEVRON_CELLS;

    const corners: readonly [number, number, number, number][] = [
      [x0, yTop, u0, 0],
      [x1, yTop, u1, 0],
      [x1, yBot, u1, 1],
      [x0, yTop, u0, 0],
      [x1, yBot, u1, 1],
      [x0, yBot, u0, 1],
    ];
    for (const [xPx, yPx, u, v] of corners) {
      // billboardPoint's own upPx is positive-up; yPx above is Pixi's own
      // positive-down, so it negates going in -- identical convention to
      // pushVertexPx in overlay-geometry.ts and to NumeralBatch.push.
      const [wx, wy, wz] = billboardPoint(anchor, xPx, -yPx);
      const i = this.count;
      this.positions[i * 3] = wx;
      this.positions[i * 3 + 1] = wy;
      this.positions[i * 3 + 2] = wz;
      this.uvs[i * 2] = u;
      this.uvs[i * 2 + 1] = v;
      this.count++;
    }
  }

  endFrame(): void {
    this.mesh.geometry.setDrawRange(0, this.count);
    this.positionAttr.needsUpdate = true;
    this.uvAttr.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.texture?.dispose();
  }
}

/**
 * A4 (GH-186): an HP bar draws only for a unit that is damaged, selected or
 * hovered. Q16.16 values are compared RAW: converting through `toNumber` and
 * adding a tolerance would hide the smallest hit, which is still damage.
 * Scalar arguments rather than an input object: it is called once per unit
 * per frame, and an object literal there is an allocation per unit per frame.
 */
/**
 * Pass C2/C4 (P4): the suppression bar draws only for a unit the player is
 * looking at -- selected, or hovered either way. Unlike the HP bar, damage
 * does not earn it one: suppression is read off the posture everywhere else.
 */
export function suppressionBarVisible(selected: boolean, hostileHover: boolean, friendlyHover: boolean): boolean {
  return selected || hostileHover || friendlyHover;
}

export function hpBarVisible(
  hpRaw: number,
  maxHpRaw: number,
  selected: boolean,
  hostileHover: boolean,
  friendlyHover: boolean
): boolean {
  return hpRaw < maxHpRaw || selected || hostileHover || friendlyHover;
}
