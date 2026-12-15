/**
 * The ONE table of HDR brightness gains for effects (Defilade T4, D2/D9).
 *
 * An effect's authored colour is still a palette key; its BRIGHTNESS may
 * exceed 1 as a gain on that (linear) colour. Phase 0 retired the per-pixel
 * palette rule (CLAUDE.md, "The colour pipeline"), and the PM ruled (D9,
 * reversible by the lead) that HDR gains are consistent with that. The gains
 * are what let an emitter cross the bloom pass's scene-referred threshold
 * (1.0, `../bloom.ts`) while sunlit sand (about 0.7 linear at most) does not.
 *
 * Where each is applied:
 *  - muzzle*   `muzzle-flash.ts` `setColors`, per zone role.
 *  - burst*    `explosion-burst.ts` `setColors`, per zone role.
 *  - bolt/arc  `fx.ts` `ShellBatch`'s tracer material `uHdr`: bolt for the
 *              depth-tested batch, arc for the other.
 *  - streakKind  `fx.ts` `writeShellInstances`, a per-kind factor on the
 *              vertex colour, relative to the bolt/arc gain above.
 *  - sparks    `fx.ts` `createParticleMaterial(_, hotCore=true)`. The missile
 *              core glow (`missile-fx.ts`) draws through that same hotCore
 *              material, so it gets this 4 -- the same number as burstMid;
 *              no separate role was added.
 *  - fireball  `flipbook-fx.ts`'s `uFireGain`: the fire type's hot phase
 *              (white_hot/fire for its first ~16% of life).
 *  - sunGlint  `sun-glint.ts`: the extra lobe on the sun's direct light, on unit glass and gunmetal clones (GH-1361).
 *  - sunGlintBarrel  the same lobe on a vehicle's gunmetal, the `barrel` tier (GH-2158): a thin line, not a rod.
 *  - waterGlitter  `terrain/mesh.ts`'s glitter on rain water (GH-2251, GH-1361 W): a gain on the sun's own (shadowed) colour.
 *  - beam*     `beam-batch.ts` (E6 chunk C), as a factor on the vertex colour of the
 *              core ribbon, the ember sheath and the lens/target glows.
 *
 * Known pre-existing HDR source NOT in this table: the tunnel x-ray
 * discovery beat is already above 1.0 on main and is accepted to glow.
 */
export const HDR_GAINS = Object.freeze({
  muzzleCore: 10,
  muzzleMid: 5,
  muzzleOuter: 2.2,
  burstCore: 8,
  burstMid: 4,
  burstOuter: 1.8,
  bolt: 4,
  arc: 3.5,
  sparks: 4,
  fireball: 2.6,
  // GH-1197: the white-hot leading edge of a blast's inner shock ring (`units/blast-ring.ts`), the approved mock's
  // emission 1.3 against the ring body's 1.0. At the held body alpha 0.6 x 1.6 the edge adds about 1.25 over the
  // ground, so it blooms faintly; the body (white_hot x 0.6) does not.
  shockRingEdge: 1.3,
  // E6 chunk C (units/beam-batch.ts): a laser carrier's beam. The core is a bolt-hot streak; the
  // ember sheath stays just over the bloom threshold, so the beam blooms from its core outward.
  beamCore: 4,
  beamSheath: 1.6,
  beamGlow: 2.4,
  // grenade: a DARK round (GH-709 P2): 3.5 (arc) x 0.06 keeps the ember
  // colour about 0.2 of itself, under the bloom threshold -- no glow.
  streakKind: Object.freeze({ rifle: 0.45, mg: 0.6, grenade: 0.06 }),
  // The grenade's GLINT (the lead, 22 Oct: "a faint glint so it reads at zoom
  // 1"): its HEAD segment only, at this gain on the same shell colour. 3.5 (arc)
  // x 0.4 = 1.4, so a full-red channel sits just over the bloom threshold: a
  // small bright point that blooms faintly, on a body that still does not.
  grenadeGlint: 0.4,
  // GH-941: the ceiling on `hostileStreakGain`. The ratio of the own tracer's
  // luminance to the hostile colour's is about 4.6 for the shipped palette and
  // about 3.7 in the colour-vision variants; 12 is a runaway guard for a
  // palette edit, not a look.
  hostileStreakMax: 12,
  // GH-1403 (the lead's ruling of 20 Nov 2026, option B): the faint TEAM ring (`readability.ts`'s `TEAM_RING`) under every
  // unselected unit, brighter at dusk. A gain on the ring's own team colour (linear), so friend and foe stay their palette
  // hues and only get louder; the ring's size, width, alpha and its zoom scaling are untouched. Bounded so a ring never
  // blooms: `TEAM_RING.coreAlpha` x the brightest team colour in any colour-vision variant x this stays under
  // `DUSK_RING_COMPOSITE_CEILING` (hdr-gains.test.ts), which leaves room for the dusk ground showing through the ring.
  duskTeamRing: 1.8,
  // GH-1361 slice 1 (lead ruling D5, 16 Nov 2026): the sun-glint lobe on unit glass and gunmetal (`units/sun-glint.ts`), a gain on the
  // sun's own (shadowed) colour. 2 puts a lined-up barrel's pre-bloom peak at about 4.3, over the 1.0 threshold: a small bloomed point.
  sunGlint: 2,
  // GH-2158 (option B with D, decided 8 Dec 2026 under the lead's delegation): the same lobe on a VEHICLE's gunmetal, at a 6-degree
  // cone. A lined-up barrel is a line, not a point. Measured on Metal at z3: the Lavi's pre-bloom peak 4.56 -> 1.49 (the done-when,
  // amended 8 Dec, is <= 1.5), the Eitan 3.92 -> 0.98. The decision's first estimate (about 0.97) took the whole peak as glint; the
  // barrel's own shading is about 0.6 of it. Glass and infantry weapons keep `sunGlint`.
  sunGlintBarrel: 0.45,
  // GH-2251 (GH-1361 W, the lead's ruling D3 of 16 Nov 2026: W at the recommendation, 2 % density, round dots, fog-gated, high only):
  // a raindrop's facet on rain water (`terrain/wet-shading.ts`, the glitter section), a gain on the sun's own (shadowed) colour, which
  // is the rain's sun (RAIN_SUN_SCALE 0.46). 3 is the design prototype's W gain (pre-bloom peak 2.03 to 2.04 on the marsh, the
  // sheet's "clear white sparkles"); at 1.5 the sparkles read dim. Read through the `glint` layer's flag (`waterGlitterGainNow`).
  waterGlitter: 3,
});

/** The most a dusk team ring's own contribution (core alpha x colour luminance x gain) may add to a pixel, in linear
 *  luminance: under the bloom threshold (1.0) by the dusk ground behind it (at most about 40% of day's 0.7 sunlit sand,
 *  x the 0.45 the ring lets through, about 0.13), with margin. */
export const DUSK_RING_COMPOSITE_CEILING = 0.8;

/**
 * GH-1403: the gain the team ring's colour is multiplied by under the light `tod` resolves to. `duskTeamRing` at dusk
 * (`night` is dusk, D10, resolved by the caller) when `enabled`, and EXACTLY 1 everywhere else, which the renderer reads
 * as "do not touch the colour": the ring pushes `cachedHexToLinear`'s own tuple, as before this gain existed.
 */
export function teamRingGain(tod: 'dawn' | 'day' | 'dusk', enabled = true): number {
  return enabled && tod === 'dusk' ? HDR_GAINS.duskTeamRing : 1;
}

export type HdrZoneRole = 'core' | 'mid' | 'outer';

export function muzzleGain(role: HdrZoneRole): number {
  return role === 'core' ? HDR_GAINS.muzzleCore : role === 'mid' ? HDR_GAINS.muzzleMid : HDR_GAINS.muzzleOuter;
}

export function burstGain(role: HdrZoneRole): number {
  return role === 'core' ? HDR_GAINS.burstCore : role === 'mid' ? HDR_GAINS.burstMid : HDR_GAINS.burstOuter;
}

/** The factor on the HEAD segment of a shell streak: the grenade's glint, and
 *  the kind's own `streakKindGain` for every other kind (no glint). */
export function streakHeadGain(kind: string): number {
  return kind === 'grenade' ? HDR_GAINS.grenadeGlint : streakKindGain(kind);
}

/** Per-kind factor on a shell streak's colour (1 for every other kind). */
export function streakKindGain(kind: string): number {
  if (kind === 'rifle') return HDR_GAINS.streakKind.rifle;
  if (kind === 'mg') return HDR_GAINS.streakKind.mg;
  if (kind === 'grenade') return HDR_GAINS.streakKind.grenade;
  return 1;
}

/**
 * GH-941: the gain a HOSTILE direct streak's colour (bolt, rifle, mg) is multiplied
 * by so it blooms as much as the own side's of the SAME kind. The kind gain
 * (`streakKindGain`) multiplies both sides afterwards and the luminance is linear,
 * so one ratio matches every kind to its own kind's own-side tracer: a hostile mg
 * is matched to the own mg, not to the bolt.
 *
 * Bloom thresholds LINEAR LUMINANCE (`../bloom.ts`, `BLOOM_THRESHOLD` 1.0), not
 * a channel. The own tracer, `vfx.tracer` lime, is luminous (about 0.82 linear)
 * and the bolt's 4x gain takes it to 3.3, so it throws a halo. A red is not: the
 * hostile team colour is about 0.18, and 4x takes it to 0.7, under the
 * threshold, so the same autocannon round drew with no glow at all on the enemy
 * side. Scaling the hostile colour by `ownLuminance / hostileLuminance` puts both
 * streaks at the same pre-bloom luminance, and therefore the same halo energy;
 * only the hue differs, which is what the lead asked for. Both arguments are the
 * LINEAR luminance of the streak colour BEFORE any gain (`linearLuminance`).
 * Capped at `HDR_GAINS.hostileStreakMax`; a non-positive luminance gives 1.
 */
export function hostileStreakGain(ownLuminance: number, hostileLuminance: number): number {
  if (!(ownLuminance > 0) || !(hostileLuminance > 0)) return 1;
  return Math.min(HDR_GAINS.hostileStreakMax, Math.max(1, ownLuminance / hostileLuminance));
}
