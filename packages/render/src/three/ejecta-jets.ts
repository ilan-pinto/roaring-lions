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
/** A jet billow's scale runs from `puff_tiles * JET_TAPER[0]` at the root to `* JET_TAPER[1]` at the tip: a thick branch tapering
 *  to a point (the lead, 30 Nov: "make each branch thicker"). The streak does the rest: a thin, fast tip billow is drawn several
 *  sizes long, a wide, slow root billow short. (Graettinger's buried charges carry their biggest lumps at the finger tips; the
 *  drawn thickness reads the dense curtain at the base instead, a stated craft choice.) */
export const JET_TAPER: readonly [number, number] = [1.6, 0.45];
/** A jet billow's alpha at its root, rising to 1 at the tip. */
export const JET_ROOT_ALPHA = 0.85;
/** The SECOND wave's billows are this share of the first's size: lower and wider, not fatter. */
export const SECOND_WAVE_SCALE = 0.8;
/** The base-surge billows trail this share of the way back to the crater (`stretch_s` < 0): a ring of radial dust streaks. */
export const SURGE_TRAIL = -0.35;
/** A base-surge billow's outward speed, as a share of its ring's reach: a rough edge, not a perfect circle. */
export const SURGE_SPREAD: readonly [number, number] = [0.75, 1];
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
/** GH-2887: a jet's fat lump is this fraction of the row's `clump_scale` at the least, up to the whole of it (each lump draws its own). */
export const CLUMP_SIZE_FROM = 0.55;
/** A fire lobe trails this share of the way back to the blast (`stretch_s` < 0): the lobes and the soot they turn to are spikes
 *  that hold their shape as they slow, not round blobs. */
export const LOBE_TRAIL = -0.5;
/** The lobes of a class with jets: at least this many, thrown evenly round (`ring`), at least this fast (tiles/s, before drag). */
export const LOBE_MIN_COUNT = 5;
export const LOBE_MIN_RADIAL = 3.5;
/** A jet's billows live this share of its TIP's flight: the tip is gone before it lands, so the star stays crisp. */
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
  sheath: { puffs: number; scale_tiles: number; life_ms: [number, number]; alpha: number; /** 0 soot, 1 dust (absent: 1, today's). */ tint?: number };
  /** GH-2887: how far a jet billow stays the dark soil tone (the flipbook's DIRT tint); absent is `JET_DIRT_TINT`. */
  tint?: number;
  /** GH-2887: how far a jet billow greys toward dark gunmetal (the flipbook's DIRT `white`); absent is none. */
  grey?: number;
  /** GH-2887, UNEVEN jets: each jet draws its own width and streak length from these ranges (multipliers), and `clump_share` of the jets carry
   *  one fat lump near the tip, `clump_scale` times a billow. Absent: today's even, tapering strings (every other class is byte for byte as before). */
  ragged?: { width: [number, number]; length: [number, number]; clump_share: number; clump_scale: number };
  /** The SECOND wave (the lead, 30 Nov: "create a secondary wave bursting as well"): `count_share` as many jets, between the first
   *  wave's, `apex_share` as tall, launched lower and `delay_ms` later. GH-2887: a share OVER 1 at a steeper elevation is a taller core
   *  (the roadside charge's: the soil goes up, not only out); its throw is still `4 x apex / tan(elevation)`, which the class's test holds in the sourced band. */
  secondary?: { count_share: number; apex_share: number; elevation_deg: [number, number]; delay_ms: [number, number] };
  /** The base surge: a low ring of dust billows rolling out along the ground to `reach_tiles`, `delay_ms` after the burst. */
  surge?: { billows: number; reach_tiles: number; scale_tiles: number; life_ms: [number, number]; delay_ms: number; alpha: number; /** 0 soot, 1 dust (absent: 1). */ tint?: number };
  /** GH-1962: this class's smoke BODY (`jetsBody`): its density (`alpha`, absolute, replacing `BODY_ALPHA`) and how far each billow trails
   *  back along its rise (`trail`, negative, replacing `BODY_TRAIL`). A class that omits it keeps the shipped body. */
  body?: { alpha?: number; trail?: number };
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
  /** 0 the first wave, 1 the second. */
  readonly wave: 0 | 1;
  /** Launched this long after the burst. */
  readonly delayMs: number;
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
    out.push(jetOf(facingRad + rel, elev, speed, 0, 0));
  }
  // The second wave draws from the same stream AFTER the first, so adding it moved no first-wave jet.
  const w2 = j.secondary;
  if (w2 !== undefined) {
    const m = Math.max(1, Math.round(n * w2.count_share));
    const vMax2 = Math.sqrt(2 * JET_GRAVITY * j.apex_tiles * w2.apex_share);
    for (let k = 0; k < m; k++) {
      // Between the first wave's slots (the half-slot offset), jittered, fanned like the first.
      let rel = turn + (2 * Math.PI * (k + 0.5 + JET_HEADING_JITTER * (rnd() - 0.5))) / m;
      rel = Math.atan2(Math.sin(rel), Math.cos(rel)) * (1 - FAN_CLOSE * fan);
      const elev = ((w2.elevation_deg[0] + (w2.elevation_deg[1] - w2.elevation_deg[0]) * rnd()) * Math.PI) / 180;
      const share = JET_SPEED_RANGE[0] + (JET_SPEED_RANGE[1] - JET_SPEED_RANGE[0]) * rnd();
      const speed = ((vMax2 / Math.sin(elev)) * share * (1 + FAN_REACH * fan * Math.max(0, Math.cos(rel)))) / (1 + FAN_REACH * fan);
      const delay = w2.delay_ms[0] + (w2.delay_ms[1] - w2.delay_ms[0]) * rnd();
      out.push(jetOf(facingRad + rel, elev, speed, 1, delay));
    }
  }
  return out;
}

function jetOf(headingRad: number, elevationRad: number, speed: number, wave: 0 | 1, delayMs: number): EjectaJet {
  const vy = speed * Math.sin(elevationRad);
  const tApex = vy / JET_GRAVITY;
  return {
    headingRad,
    elevationRad,
    speed,
    apexTiles: (vy * vy) / (2 * JET_GRAVITY),
    reachAtApexTiles: speed * Math.cos(elevationRad) * tApex,
    wave,
    delayMs,
  };
}

/**
 * The base surge of one impact: a low ring of dust billows rolling out along the ground to the row's `surge.reach_tiles`, seeded
 * from the impact like its jets (its own stream, so it moves no jet). None for a class without a `surge`.
 */
export function ejectaSurgeSpawns(
  impact: Pick<CraterImpact, 'cls' | 'x' | 'y' | 'salt'>,
  row: Pick<MunitionClassRow, 'jets'>,
  x: number,
  groundY: number,
  z: number
): FlipbookSpawn[] {
  const s = row.jets?.surge;
  if (s === undefined) return [];
  const rnd = stream(jetSeed(impact) ^ 0x5e9e);
  const turn = rnd() * 2 * Math.PI;
  const out: FlipbookSpawn[] = [];
  for (let k = 0; k < s.billows; k++) {
    const a = turn + (2 * Math.PI * (k + JET_HEADING_JITTER * (rnd() - 0.5))) / s.billows;
    // A smoke billow comes to rest at `v / drag`: launched at `reach * drag`, scaled by its spread, it stops on the ring.
    const v = s.reach_tiles * SMOKE_DRAG * (SURGE_SPREAD[0] + (SURGE_SPREAD[1] - SURGE_SPREAD[0]) * rnd());
    out.push({
      x, y: groundY, z,
      vx: Math.cos(a) * v, vy: 0.05, vz: Math.sin(a) * v,
      delayMs: s.delay_ms,
      durationMs: s.life_ms[0] + (s.life_ms[1] - s.life_ms[0]) * rnd(),
      scale: s.scale_tiles,
      type: FLIP_SMOKE,
      tint: s.tint ?? 1,
      alpha: s.alpha / FLIPBOOK_SMOKE_ALPHA,
      stretch: SURGE_TRAIL,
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
    const size = jet.wave === 0 ? 1 : SECOND_WAVE_SCALE;
    // GH-2887: an UNEVEN jet (a class with `ragged`): its own width and streak length, and sometimes a fat lump near the tip. Drawn from a
    // stream of the jet's own numbers, so no other jet, impact or class moves.
    const rg = j.ragged;
    const rr = rg === undefined ? null : stream(Math.floor(jet.headingRad * 100000) ^ Math.floor(jet.speed * 1000) ^ (jet.wave * 0x2f1d));
    const widthK = rg === undefined || rr === null ? 1 : rg.width[0] + (rg.width[1] - rg.width[0]) * rr();
    const lengthK = rg === undefined || rr === null ? 1 : rg.length[0] + (rg.length[1] - rg.length[0]) * rr();
    const clump = rg !== undefined && rr !== null && rr() < rg.clump_share;
    for (let p = 0; p < j.puffs; p++) {
      const along = p / Math.max(1, j.puffs - 1);
      const f = PUFF_SPEED_FROM + (1 - PUFF_SPEED_FROM) * along;
      out.push({
        x, y: groundY, z,
        vx: cx * h * f, vy: v * f, vz: cz * h * f,
        delayMs: jet.delayMs,
        // The whole branch lives as long as its tip: its slow root billows settle at the crater as its wide base.
        durationMs: Math.max(250, JET_LIFE_OF_FLIGHT * flightMs),
        // A branch: thick at its root, tapering to a point at its tip.
        scale: j.puff_tiles * size * widthK * (JET_TAPER[0] + (JET_TAPER[1] - JET_TAPER[0]) * along),
        alpha: JET_ROOT_ALPHA + (1 - JET_ROOT_ALPHA) * along,
        type: FLIP_DIRT,
        tint: j.tint ?? JET_DIRT_TINT,
        white: j.grey,
        stretch: JET_STRETCH_S * lengthK,
      });
    }
    if (clump && rg !== undefined) {
      // The lump near the tip (Graettinger's biggest lumps ride the finger tips): short-streaked, fat, a touch slower than the tip.
      const f = 0.85;
      out.push({
        x, y: groundY, z,
        vx: cx * h * f, vy: v * f, vz: cz * h * f,
        delayMs: jet.delayMs,
        durationMs: Math.max(250, JET_LIFE_OF_FLIGHT * flightMs),
        // Each lump its own size and its own streak, so none reads as a petal of the same flower: 0.55 to 1 of the row's scale.
        scale: j.puff_tiles * size * rg.clump_scale * (CLUMP_SIZE_FROM + (1 - CLUMP_SIZE_FROM) * (rr?.() ?? 1)),
        alpha: 1,
        type: FLIP_DIRT,
        tint: j.tint ?? JET_DIRT_TINT,
        white: j.grey,
        stretch: JET_STRETCH_S * (0.25 + 0.5 * (rr?.() ?? 0.5)),
      });
    }
    const s = j.sheath;
    // Only the first wave carries a sheath: the second is low and short-lived, and the surge is its dust.
    for (let p = 0; p < (jet.wave === 0 ? s.puffs : 0); p++) {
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
        tint: s.tint ?? 1,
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
 * stays. The fireball lives `fireballLife` of its authored life (`FIREBALL_LIFE`) at the same size at `FIREBALL_ANCHOR_MS`, so the
 * 155's approved 1.2 t at 200 ms holds. Pure.
 */
/** A fire billow's drawn size factor at life fraction `t` (the flipbook's fire model, `flipbookMotionOps`). */
function fireSizeAt(t: number): number {
  return 0.6 + 0.6 * (1 - Math.pow(1 - Math.min(t * 4, 1), 3)) + 0.5 * t;
}
/** The moment a shortened fireball keeps its size at (GH-1197's fireball anchor: the 155's 1.2 t at 200 ms). */
export const FIREBALL_ANCHOR_MS = 200;

export function jetsBody(layers: readonly FlipbookLayerSpec[], fireballLife = FIREBALL_LIFE, body?: JetsRow['body']): FlipbookLayerSpec[] {
  const out: FlipbookLayerSpec[] = [];
  for (const l of layers) {
    if (l.type === 'dirt') continue;
    if (l.type === 'fire') {
      if (l.scale_from !== 'fireball') {
        // Shorter, and rescaled so it is the same size at FIREBALL_ANCHOR_MS: it fades sooner, it does not shrink.
        const d0 = l.duration_ms[0];
        const k = fireSizeAt(FIREBALL_ANCHOR_MS / d0) / fireSizeAt(FIREBALL_ANCHOR_MS / (d0 * fireballLife));
        out.push({
          ...l,
          soot_tail: false,
          duration_ms: [l.duration_ms[0] * fireballLife, l.duration_ms[1] * fireballLife],
          scale: { ...l.scale, base: l.scale.base * k, ...(l.scale.per_power !== undefined ? { per_power: l.scale.per_power * k } : {}) },
        });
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
        alpha: (l.alpha ?? 1) * (body?.alpha ?? BODY_ALPHA),
        stretch_s: body?.trail ?? BODY_TRAIL,
      });
      continue;
    }
    out.push(l);
  }
  return out;
}
