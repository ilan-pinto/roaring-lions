/**
 * GH-1918 (the lead, 30 Nov 2026: "the smoke should be more sharp and bursting 'star' shape rather than rounded"):
 * the first second of a ground burst as a crown of thin radial JETS of soil, a star from above, before the
 * fine dust relaxes into the softer drifting cloud.
 *
 * Physics (`.claude/skills/explosion-physics/references/physics.md` §4.5, §4.6): a burst in soil breaks into
 * discrete fingers that fly ballistically in a cone about 45-50° from the horizontal and land as rays; launch
 * speed falls steeply with launch radius, so a thin, fast, high core rises over a low, heavy skirt. Every
 * size scales with `W^(1/3)`: the class row's `jets.apex_tiles` is the tallest jet's apex, authored at 0.6x
 * the dense column `10 W^(1/3)` m (the craft cut the lead approves with the crops). The number of jets has
 * no source (dozens of real fingers; 8-16 drawn is a readable proxy, [estimate]).
 *
 * Each jet is a string of `puffs` DIRT billows launched along one heading at one elevation, at speeds from
 * `PUFF_SPEED_FROM` to 1 of the jet's: ballistic, so the string stretches from the crater to a fast tip, as
 * a real finger does, and falls back. Beside it, `sheath` SMOKE billows of dust along the same line, which
 * stop under drag and grow round: the thin plume the star relaxes into, at the row's `sheath.alpha` density.
 *
 * SEEDED PER IMPACT: everything here is a pure function of the impact's own data (`CraterImpact`: position,
 * class and the caller's salt, the same inputs as its crater) and the class row; no shared stream, no
 * `Math.random`. A replay draws the same star. Presentation only: the sim reads none of it (invariant 4).
 */
import { tileHash } from '../tile-hash';
import type { CraterImpact } from './crater-shape';
import type { FlipbookLayerSpec } from '../vfx/emitters';
import type { MunitionClassRow } from './munitions';
import { FLIP_DIRT, FLIP_SMOKE, FLIPBOOK_SMOKE_ALPHA, type FlipbookSpawn } from './units/flipbook-fx';

/** The flipbook's ballistic gravity for DIRT, tiles/s^2 (its vertex shader's `-4.9 age^2`). */
export const JET_GRAVITY = 9.8;
/** The smoke billow's drag, 1/s (its vertex shader's `exp(-age * 1.2)`): a sheath puff stops at `v / drag`. */
const SMOKE_DRAG = 1.2;
/** The slowest puff of a jet, as a fraction of its tip's speed: the jet's root, near the crater. */
export const PUFF_SPEED_FROM = 0.3;
/** Each jet's tip speed, as a fraction of the class's fastest: `apex` then goes as its square. */
export const JET_SPEED_RANGE: readonly [number, number] = [0.72, 1];
/** How far round the circle a jet's heading may stray from its even slot, as a fraction of a slot. */
export const JET_HEADING_JITTER = 0.7;
/** A shallow round's fan: headings close toward downrange by up to this fraction of the circle, and a
 *  downrange jet is up to `1 + FAN_REACH` as fast (physics §4.6: several times the mass downrange). */
export const FAN_CLOSE = 0.45;
export const FAN_REACH = 0.35;
/** A jet billow's scale is `puff_tiles * (a + b f^2)` at speed fraction f: the root thin, the tip full. */
export const JET_TAPER: readonly [number, number] = [0.35, 0.85];
/** A jet billow's alpha at its root (f = 0), rising to 1 at the tip. */
export const JET_ROOT_ALPHA = 0.5;
/** A jet billow's dirt tint: how far it stays the dark soil tone through its life (the flipbook's DIRT ramp). */
export const JET_DIRT_TINT = 0.85;
/** When a class throws jets, its round BODY (the dust column, the HE smoke; never the low skirt) keeps this share of its billows
 *  at this share of their size, waits this long more and draws at this share of its density: the star first, then the thinner
 *  plume it relaxes into. */
export const BODY_COUNT = 0.5;
export const BODY_SCALE = 0.75;
export const BODY_DELAY_MS = 300;
export const BODY_ALPHA = 0.6;
/** ...and trails this share of the way back to where it rose from (`stretch_s` < 0): a plume drawn up, not a ball. */
export const BODY_TRAIL = -0.6;
/** The fireball of a class with jets lives this share of its authored life: physics puts a fireball's visible life at about
 *  25-60% of `0.20 W^0.35` s (0.24-0.58 s for a Mk 82, explosion-physics §3.2), well under the shipped 0.7-1.1 s. */
export const FIREBALL_LIFE = 0.6;
/** Seconds of travel a jet billow is streaked along its flight (`flipbookStreakOps`): long, thin, tapering. */
export const JET_STRETCH_S = 0.2;
/** A fire lobe trails this share of the way back to the blast (`stretch_s` < 0): the lobes and the soot they turn to are spikes
 *  that hold their shape as they slow, not round blobs. */
export const LOBE_TRAIL = -0.8;
/** The lobes of a class with jets: at least this many, thrown evenly round (`ring`), at least this fast (tiles/s, before drag). */
export const LOBE_MIN_COUNT = 5;
export const LOBE_MIN_RADIAL = 3.5;
/** A jet billow lives this share of its flight: gone before it lands, so the star stays crisp. */
export const JET_LIFE_OF_FLIGHT = 0.75;

/** The fraction of a jet's line at which its sheath puffs come to rest. */
const SHEATH_AT: readonly number[] = [0.3, 0.55, 0.8];

export interface JetsRow {
  /** How many jets, `[min, max]` inclusive, seeded per impact. */
  count: [number, number];
  /** The tallest jet's apex, tiles. */
  apex_tiles: number;
  /** Launch elevation above the horizontal, degrees, seeded per jet. */
  elevation_deg: [number, number];
  /** Dirt billows along one jet. */
  puffs: number;
  /** A jet billow's scale, tiles (the flipbook's `scale`). */
  puff_tiles: number;
  sheath: { puffs: number; scale_tiles: number; life_ms: [number, number]; alpha: number };
}

export interface EjectaJet {
  readonly headingRad: number;
  readonly elevationRad: number;
  /** The tip's launch speed, tiles/s. */
  readonly speed: number;
  /** The tip's apex above the ground, tiles. */
  readonly apexTiles: number;
  /** Horizontal distance from the crater to the tip at its apex, tiles. */
  readonly reachAtApexTiles: number;
}

/** A small deterministic stream from one seed (mulberry32): presentation only, never the sim. */
function stream(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The impact's own seed: its position at 1/64 tile, its class's name and its salt. */
export function jetSeed(impact: Pick<CraterImpact, 'cls' | 'x' | 'y' | 'salt'>): number {
  const h0 = tileHash(Math.round(impact.x * 64), Math.round(impact.y * 64));
  let c = 0;
  for (let i = 0; i < impact.cls.length; i++) c = (c * 31 + impact.cls.charCodeAt(i)) % 65521;
  return Math.floor(tileHash(Math.floor(h0 * 16777216) + 7907 * c, (impact.salt | 0) ^ 0x1918) * 4294967296);
}

/**
 * The jets of one impact: none for a class without a `jets` row. `facingRad` is the crater's (its line of
 * fire) and `fan` its downrange share (`craterShape`): 0 throws an even star, 1 a forward arrow.
 */
export function ejectaJets(
  impact: Pick<CraterImpact, 'cls' | 'x' | 'y' | 'salt'>,
  row: Pick<MunitionClassRow, 'jets'>,
  facingRad = 0,
  fan = 0
): EjectaJet[] {
  const j = row.jets;
  if (j === undefined) return [];
  const rnd = stream(jetSeed(impact));
  const n = j.count[0] + Math.min(j.count[1] - j.count[0], Math.floor(rnd() * (j.count[1] - j.count[0] + 1)));
  const vMax = Math.sqrt(2 * JET_GRAVITY * j.apex_tiles);
  const turn = rnd() * 2 * Math.PI;
  const out: EjectaJet[] = [];
  for (let k = 0; k < n; k++) {
    // An even slot, jittered, as an angle from downrange in (-pi, pi], then closed toward downrange by the fan.
    let rel = turn + (2 * Math.PI * (k + JET_HEADING_JITTER * (rnd() - 0.5))) / n;
    rel = Math.atan2(Math.sin(rel), Math.cos(rel)) * (1 - FAN_CLOSE * fan);
    const elev = ((j.elevation_deg[0] + (j.elevation_deg[1] - j.elevation_deg[0]) * rnd()) * Math.PI) / 180;
    const share = JET_SPEED_RANGE[0] + (JET_SPEED_RANGE[1] - JET_SPEED_RANGE[0]) * rnd();
    // `vMax / sin(elev)`: the fastest jet at its own elevation tops out at exactly `apex_tiles`.
    const speed = ((vMax / Math.sin(elev)) * share * (1 + FAN_REACH * fan * Math.max(0, Math.cos(rel)))) / (1 + FAN_REACH * fan);
    const vy = speed * Math.sin(elev);
    const tApex = vy / JET_GRAVITY;
    out.push({
      headingRad: facingRad + rel,
      elevationRad: elev,
      speed,
      apexTiles: (vy * vy) / (2 * JET_GRAVITY),
      reachAtApexTiles: speed * Math.cos(elev) * tApex,
    });
  }
  return out;
}

/**
 * The flipbook instances of `jets` launched from `(x, groundY, z)`: per jet, its dirt string (alive until
 * just before its tip would land) and its dust sheath. Pure: the renderer spawns them as they come.
 */
export function ejectaJetSpawns(jets: readonly EjectaJet[], row: Pick<MunitionClassRow, 'jets'>, x: number, groundY: number, z: number): FlipbookSpawn[] {
  const j = row.jets;
  if (j === undefined) return [];
  const out: FlipbookSpawn[] = [];
  for (const jet of jets) {
    const cx = Math.cos(jet.headingRad);
    const cz = Math.sin(jet.headingRad);
    const h = jet.speed * Math.cos(jet.elevationRad);
    const v = jet.speed * Math.sin(jet.elevationRad);
    const flightMs = ((2 * v) / JET_GRAVITY) * 1000;
    for (let p = 0; p < j.puffs; p++) {
      const f = PUFF_SPEED_FROM + ((1 - PUFF_SPEED_FROM) * p) / Math.max(1, j.puffs - 1);
      out.push({
        x, y: groundY, z,
        vx: cx * h * f, vy: v * f, vz: cz * h * f,
        delayMs: 0,
        durationMs: Math.max(250, JET_LIFE_OF_FLIGHT * flightMs * f),
        // A finger tapers: thin and thin-spread at its root, the biggest lumps at its tip (physics §4.6).
        scale: j.puff_tiles * (JET_TAPER[0] + JET_TAPER[1] * f * f),
        alpha: JET_ROOT_ALPHA + (1 - JET_ROOT_ALPHA) * f,
        type: FLIP_DIRT,
        tint: JET_DIRT_TINT,
        stretch: JET_STRETCH_S,
      });
    }
    const s = j.sheath;
    for (let p = 0; p < s.puffs; p++) {
      const g = SHEATH_AT[Math.min(p, SHEATH_AT.length - 1)];
      // At rest at fraction g of the line to the tip's apex: a smoke billow travels `v / drag`.
      const restH = g * jet.reachAtApexTiles;
      const restY = g * jet.apexTiles;
      out.push({
        x, y: groundY, z,
        vx: cx * restH * SMOKE_DRAG, vy: restY * SMOKE_DRAG, vz: cz * restH * SMOKE_DRAG,
        delayMs: 40 + 60 * p,
        durationMs: s.life_ms[0] + ((s.life_ms[1] - s.life_ms[0]) * p) / Math.max(1, s.puffs - 1),
        scale: s.scale_tiles,
        type: FLIP_SMOKE,
        tint: 1,
        alpha: s.alpha / FLIPBOOK_SMOKE_ALPHA,
      });
    }
  }
  return out;
}

/**
 * A blast recipe's BODY for a class that throws jets (the shell, barrage, air strike and class rows alike): its dirt clump goes
 * (the jets are its clods); its fireball cools and fades instead of leaving a round soot ball (`soot_tail: false`); its lobes, and
 * the soot they turn to, leave as streaks (`stretch_s`); its round smoke and dust column keep `BODY_COUNT` of their billows at
 * `BODY_SCALE`, `BODY_DELAY_MS` later and at `BODY_ALPHA` of their density, trailing (`BODY_TRAIL`). The low skirt (`at_ground`)
 * stays. The fireball lives `fireballLife` of its authored life (`FIREBALL_LIFE`; the class row passes 1, its 1.2 t at 200 ms being
 * an approved anchor). Pure.
 */
export function jetsBody(layers: readonly FlipbookLayerSpec[], fireballLife = FIREBALL_LIFE): FlipbookLayerSpec[] {
  const out: FlipbookLayerSpec[] = [];
  for (const l of layers) {
    if (l.type === 'dirt') continue;
    if (l.type === 'fire') {
      if (l.scale_from !== 'fireball') {
        out.push({ ...l, soot_tail: false, duration_ms: [l.duration_ms[0] * fireballLife, l.duration_ms[1] * fireballLife] });
        continue;
      }
      const v = l.velocity;
      out.push({
        ...l,
        count: Math.max(l.count, LOBE_MIN_COUNT),
        stretch_s: LOBE_TRAIL,
        velocity: { ...v, radial: [Math.max(v.radial[0], LOBE_MIN_RADIAL), Math.max(v.radial[1], LOBE_MIN_RADIAL)], ring: true, ring_jitter_rad: v.ring_jitter_rad ?? 0.6 },
      });
      continue;
    }
    if (l.type === 'smoke' && l.at_ground !== true) {
      out.push({
        ...l,
        count: Math.ceil(l.count * BODY_COUNT),
        scale: {
          ...l.scale,
          base: l.scale.base * BODY_SCALE,
          ...(l.scale.per_power !== undefined ? { per_power: l.scale.per_power * BODY_SCALE } : {}),
          ...(l.scale.rand !== undefined ? { rand: l.scale.rand * BODY_SCALE } : {}),
        },
        delay_ms: [l.delay_ms[0] + BODY_DELAY_MS, l.delay_ms[1]],
        alpha: (l.alpha ?? 1) * BODY_ALPHA,
        stretch_s: BODY_TRAIL,
      });
      continue;
    }
    out.push(l);
  }
  return out;
}
