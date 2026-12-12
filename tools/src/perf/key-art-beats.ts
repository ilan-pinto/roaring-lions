/**
 * GH-2072 (key art): the pure half of `key-art-captures.ts`. No browser, no page: the plan's orders as data, the scout log's
 * shape, the beat picker that turns a scout log into ticks and cameras, and the refusals. `key-art-beats.test.ts` drives it
 * with literal logs.
 *
 * The mission is First Light (`beit_sahwan_breach`): a dawn compound defence on `marj_perimeter`, hold 300 s, bring two
 * families inside the wire. The lead's delegated ruling (GH-2072) names twelve beats and one valley panorama:
 *
 *   01 the compound at dawn before contact     07 the charge squad on the north-west face (wave at 120 s)
 *   02 the jeep leaving the gate               08 technicals and RPG teams (wave at 160 s)
 *   03 the first wave (18 s)                   09 an AT team killing a technical
 *   04 a firefight at the wire                 10 medics working
 *   05 a family running for the compound       11 the ring at its tightest (about 270 s)
 *   06 the family through the gate             12 the relief column, or the aftermath when no column is drawn
 *   hero: one 7680x2480 valley panorama
 *
 * Every beat's tick comes from the scout pass's own event log (the game's fixed seed, `firstLightPlan` driving it), never from
 * a wave's `at_seconds`: a wave spawns at the map edge, in fog, and the frame is taken where the player first SEES it.
 * A beat whose event never happened in the run is reported missing, not staged.
 */
import type { Plan } from '../backtest/playtest-run';

export const MISSION_ID = 'beit_sahwan_breach';
export const TICKS_PER_SECOND = 20;
const FX = 65536;

/** The player's camera range (`packages/app/src/ui/camera-input.ts`): the twelve stay inside it. */
export const PLAYER_ZOOM_MIN = 0.35;
export const PLAYER_ZOOM_MAX = 2.5;

/** The compound (`marj_perimeter`'s `compound` zone, x 18..31, y 17..30) and its fence line, one tile further out. */
export const COMPOUND = { x0: 18, y0: 17, x1: 31, y1: 30 } as const;
export const COMPOUND_CENTRE = { x: 24, y: 23 } as const;
const WIRE = { x0: 16, y0: 16, x1: 33, y1: 32 } as const;

// ------------------------------------------------------------------------------------------------------------ the plan ----

/** One order of the plan, as data: the tick it is queued BEFORE, the unit types it names, and the command body. */
export interface PlanOrder {
  readonly tick: number;
  /** The type ids whose side-0 living members at tick 0 the order names, in the order the plan asked for them. */
  readonly idsOf: readonly string[];
  readonly command: Readonly<Record<string, unknown>>;
}

/**
 * The plan's orders as data, from the imported plan object itself (never a hand copy): the plan is called with a recording
 * sim whose `ids(t)` hands back a token per type, and each `at(s, fn)` body is run once against a sim whose `queueCommand`
 * records the command. A plan that reads anything else off the sim throws here, by name.
 */
export function planOrders(plan: Plan): PlanOrder[] {
  const tokens = new Map<number, string>();
  let nextToken = -1_000_000;
  const ids = (t: string): number[] => {
    const tok = nextToken--;
    tokens.set(tok, t);
    return [tok];
  };
  const timed: { tick: number; fn: () => void }[] = [];
  const at = (s: number, fn: () => void): void => void timed.push({ tick: Math.round(s * TICKS_PER_SECOND), fn });
  const recorded: Record<string, unknown>[] = [];
  const recordingSim = new Proxy(
    {
      queueCommand: (c: Record<string, unknown>) => void recorded.push(c),
    },
    {
      get(target, prop) {
        if (prop in target) return (target as Record<string | symbol, unknown>)[prop];
        throw new Error(`planOrders: the plan read sim.${String(prop)}; only queueCommand can be turned into data`);
      },
    }
  );
  plan(recordingSim as never, null as never, ids, at);
  const out: PlanOrder[] = [];
  for (const { tick, fn } of timed) {
    recorded.length = 0;
    fn();
    for (const c of recorded) {
      const named = Array.isArray(c.ids) ? (c.ids as number[]).map((i) => tokens.get(i)) : [];
      if (named.some((n) => n === undefined)) throw new Error('planOrders: an order names an id that did not come from ids()');
      const command: Record<string, unknown> = { ...c };
      delete command.ids;
      out.push({ tick, idsOf: named as string[], command });
    }
  }
  return out.sort((a, b) => a.tick - b.tick);
}

// -------------------------------------------------------------------------------------------------------- the scout log ----

/** One unit at one sample tick: id, type id, side, x and y in tiles. */
export type UnitSample = readonly [number, string, number, number, number];

export interface ScoutLog {
  readonly seed: number;
  /** The tick the frame loop froze at; the first order must come after it. */
  readonly frozeAt: number;
  /** Every `SAMPLE_EVERY` ticks: the living units. */
  readonly samples: readonly { readonly t: number; readonly units: readonly UnitSample[] }[];
  readonly fire: readonly { readonly t: number; readonly shooter: number; readonly target: number }[];
  readonly destroyed: readonly { readonly t: number; readonly entity: number; readonly by: number }[];
  /** First contact per enemy target seen by side 0. */
  readonly seen: readonly { readonly t: number; readonly target: number }[];
  readonly stabilised: readonly { readonly t: number; readonly entity: number; readonly medic: number }[];
  readonly woundCarried: readonly { readonly t: number; readonly entity: number; readonly carrier: number }[];
  readonly evacuated: readonly { readonly t: number; readonly entity: number }[];
  readonly gates: readonly { readonly t: number; readonly kind: 'gateOpened' | 'gateClosed'; readonly structure: number }[];
  /** id -> [type id, side], for every entity that ever lived. */
  readonly types: Readonly<Record<number, readonly [string, number]>>;
  readonly result: string;
  readonly resultTick: number;
  /** sim.hash() at every multiple of HASH_EVERY ticks: the capture pass must read the same. */
  readonly hashes: Readonly<Record<number, number>>;
}

export const SAMPLE_EVERY = 10;
export const HASH_EVERY = 200;

// ------------------------------------------------------------------------------------------------------------ the beats ----

export interface Beat {
  readonly slot: string;
  readonly id: string;
  readonly title: string;
  readonly tick: number;
  readonly camera: { readonly x: number; readonly y: number; readonly zoom: number };
  /** What picked the tick, in a sentence: the event and its numbers. */
  readonly why: string;
  /** Also photographed with the HUD on, at the same tick. */
  readonly hud: boolean;
}

export interface MissingBeat {
  readonly slot: string;
  readonly id: string;
  readonly title: string;
  readonly reason: string;
}

export interface BeatPlan {
  readonly beats: Beat[];
  readonly missing: MissingBeat[];
  readonly hero: Beat | null;
}

/** The six beats photographed again with the HUD on (the ruling asks for six). */
export const HUD_SLOTS = ['03', '04', '06', '07', '08', '11'] as const;

const SLOTS: readonly { slot: string; id: string; title: string }[] = [
  { slot: '01', id: 'dawn-compound', title: 'The compound at dawn, before contact' },
  { slot: '02', id: 'jeep-out', title: 'The jeep leaving the gate' },
  { slot: '03', id: 'first-wave', title: 'The first wave (18 s)' },
  { slot: '04', id: 'firefight-wire', title: 'A firefight at the wire' },
  { slot: '05', id: 'family-running', title: 'A family running for the compound' },
  { slot: '06', id: 'family-gate', title: 'The family through the gate' },
  { slot: '07', id: 'charge-squad', title: 'The charge squad on the north-west face (120 s)' },
  { slot: '08', id: 'technicals-rpg', title: 'Technicals and RPG teams (160 s)' },
  { slot: '09', id: 'at-kills-technical', title: 'An AT team killing a technical' },
  { slot: '10', id: 'medics', title: 'Medics working' },
  { slot: '11', id: 'ring-tightest', title: 'The ring at its tightest (about 270 s)' },
  { slot: '12', id: 'aftermath', title: 'The aftermath (no relief column is drawn)' },
];

const clampZoom = (z: number): number => Math.min(PLAYER_ZOOM_MAX, Math.max(PLAYER_ZOOM_MIN, z));
const inWire = (x: number, y: number, pad = 3): boolean =>
  x >= WIRE.x0 - pad && x <= WIRE.x1 + pad && y >= WIRE.y0 - pad && y <= WIRE.y1 + pad;
const insideCompound = (x: number, y: number): boolean => x >= COMPOUND.x0 && x <= COMPOUND.x1 && y >= COMPOUND.y0 && y <= COMPOUND.y1;

/** The sample at or just before `t`. */
function sampleAt(log: ScoutLog, t: number): ScoutLog['samples'][number] | undefined {
  let best: ScoutLog['samples'][number] | undefined;
  for (const s of log.samples) {
    if (s.t > t) break;
    best = s;
  }
  return best;
}

function posOf(log: ScoutLog, id: number, t: number): { x: number; y: number } | null {
  const s = sampleAt(log, t);
  const u = s?.units.find((v) => v[0] === id);
  return u === undefined ? null : { x: u[3], y: u[4] };
}

function centroid(ps: readonly ({ x: number; y: number } | null)[]): { x: number; y: number } | null {
  const real = ps.filter((p): p is { x: number; y: number } => p !== null);
  if (real.length === 0) return null;
  return { x: real.reduce((a, p) => a + p.x, 0) / real.length, y: real.reduce((a, p) => a + p.y, 0) / real.length };
}

const typeOf = (log: ScoutLog, id: number): string | undefined => log.types[id]?.[0];
const sideOf = (log: ScoutLog, id: number): number | undefined => log.types[id]?.[1];

/** The busiest one-second window of `fire` events passing `keep`, as [start tick, count, centroid]. */
function busiestFire(
  log: ScoutLog,
  keep: (f: ScoutLog['fire'][number]) => boolean,
  from = 0,
  to = Number.POSITIVE_INFINITY
): { t: number; n: number; at: { x: number; y: number } } | null {
  const fs = log.fire.filter((f) => f.t >= from && f.t <= to && keep(f));
  if (fs.length === 0) return null;
  let best = { i: 0, n: 0 };
  let j = 0;
  for (let i = 0; i < fs.length; i++) {
    while (fs[i].t - fs[j].t >= TICKS_PER_SECOND) j++;
    if (i - j + 1 > best.n) best = { i, n: i - j + 1 };
  }
  const window = fs.slice(best.i - best.n + 1, best.i + 1);
  const t = window[window.length - 1].t;
  const at = centroid(window.flatMap((f) => [posOf(log, f.shooter, t), posOf(log, f.target, t)]));
  return at === null ? null : { t, n: best.n, at };
}

/**
 * The beats, from a scout log. Pure: the same log gives the same plan. Each rule names the event it used in `why`, so the
 * manifest says what the frame is evidence of.
 */
export function pickBeats(log: ScoutLog): BeatPlan {
  const beats: Beat[] = [];
  const missing: MissingBeat[] = [];
  const slot = (n: string) => SLOTS.find((s) => s.slot === n) as (typeof SLOTS)[number];
  const put = (n: string, tick: number, at: { x: number; y: number }, zoom: number, why: string): void => {
    const s = slot(n);
    beats.push({ ...s, tick, camera: { x: at.x, y: at.y, zoom: clampZoom(zoom) }, why, hud: (HUD_SLOTS as readonly string[]).includes(n) });
  };
  const miss = (n: string, reason: string): void => void missing.push({ ...slot(n), reason });
  const enemy = (id: number): boolean => sideOf(log, id) === 1;
  const ofType = (id: number, ...t: string[]): boolean => t.includes(typeOf(log, id) ?? '');

  // 01: before anything moves. The first order is the jeep's; the frame is half-way to it, framed on the yard.
  put('01', 60, COMPOUND_CENTRE, 1.1, 'tick 60 (3 s), before the first order and before any contact');

  // 02: the jeep crossing the fence line on its way out.
  {
    let hit: { t: number; p: { x: number; y: number } } | null = null;
    for (const s of log.samples) {
      const j = s.units.find((u) => u[1] === 'jeep_shoded' && u[2] === 0);
      if (j !== undefined && s.t > 100 && !inWire(j[3], j[4], -1)) {
        hit = { t: s.t, p: { x: j[3], y: j[4] } };
        break;
      }
    }
    if (hit === null) miss('02', 'the jeep never left the wire in this run');
    else put('02', Math.max(0, hit.t - 20), hit.p, 1.7, `the jeep is outside the fence line at tick ${hit.t}; framed 1 s earlier, at the gate`);
  }

  // 03: the first enemy side 0 sees, a little after so more of the wave is in view.
  {
    const first = log.seen.find((s) => enemy(s.target));
    if (first === undefined) miss('03', 'side 0 never saw an enemy');
    else {
      const t = first.t + 2 * TICKS_PER_SECOND;
      const group = log.seen.filter((s) => enemy(s.target) && s.t <= t).map((s) => posOf(log, s.target, t));
      const at = centroid(group) ?? COMPOUND_CENTRE;
      put('03', t, centroid([at, COMPOUND_CENTRE]) ?? at, 1.0, `first enemy seen at tick ${first.t} (entity ${first.target}); framed 2 s on, ${group.length} seen by then`);
    }
  }

  // 04: the busiest second of fire with the shooter or the target at the wire.
  {
    const near = (id: number, t: number): boolean => {
      const p = posOf(log, id, t);
      return p !== null && inWire(p.x, p.y, 2) && !insideCompound(p.x, p.y);
    };
    const w = busiestFire(log, (f) => near(f.shooter, f.t) || near(f.target, f.t), 0, 115 * TICKS_PER_SECOND);
    if (w === null) miss('04', 'no fire at the wire before the charge squad');
    else put('04', w.t, w.at, 1.5, `${w.n} fire events in the second ending at tick ${w.t}, at the wire, before 115 s`);
  }

  // 05 and 06: a family. 06 is the first sample with a civilian inside the fence line. 05 follows THAT civilian back to the
  // sample where it first moved off its tick-0 spot (a family runs once one of ours is within four tiles, or under fire) and is
  // framed half-way between the start of its run and the gate. The villages sit within six tiles of the wire, so distance
  // alone cannot tell a running family from a waiting one.
  {
    let through: { t: number; id: number; at: { x: number; y: number } } | null = null;
    for (const s of log.samples) {
      const inside = s.units.filter((u) => u[1] === 'civilians' && inWire(u[3], u[4], -1));
      if (inside.length > 0) {
        through = { t: s.t, id: inside[0][0], at: centroid(inside.map((u) => ({ x: u[3], y: u[4] }))) as { x: number; y: number } };
        break;
      }
    }
    if (through === null) {
      miss('05', 'no civilian came inside the wire, so no run to the gate to frame');
      miss('06', 'no civilian came inside the wire');
    } else {
      const home = posOf(log, through.id, 0);
      let started: number | null = null;
      if (home !== null) {
        for (const s of log.samples) {
          if (s.t > through.t) break;
          const u = s.units.find((v) => v[0] === through.id);
          if (u !== undefined && Math.hypot(u[3] - home.x, u[4] - home.y) > 1) {
            started = s.t;
            break;
          }
        }
      }
      if (started === null) miss('05', `civilian ${through.id} reached the wire at tick ${through.t} with no recorded start of its run`);
      else {
        const t = Math.round((started + through.t) / 2 / SAMPLE_EVERY) * SAMPLE_EVERY;
        const p = posOf(log, through.id, t) ?? through.at;
        put('05', t, p, 1.8, `civilian ${through.id} left its spot at tick ${started} and crossed the wire at tick ${through.t}; framed half-way, tick ${t}`);
      }
      put('06', through.t, through.at, 1.8, `the first civilian inside the fence line at tick ${through.t}`);
    }
  }

  // 07: the charge squad, when side 0 first sees it, framed a little after.
  {
    const s = log.seen.find((v) => ofType(v.target, 'charge_squad'));
    if (s === undefined) miss('07', 'side 0 never saw the charge squad');
    else {
      const t = s.t + 3 * TICKS_PER_SECOND;
      const p = posOf(log, s.target, t) ?? posOf(log, s.target, s.t);
      if (p === null) miss('07', `the charge squad (entity ${s.target}) was seen at tick ${s.t} but no sample holds it`);
      else put('07', t, centroid([p, p, { x: 20, y: 17 }]) ?? p, 1.4, `charge squad (entity ${s.target}) first seen at tick ${s.t}; framed 3 s on`);
    }
  }

  // 08: the busiest second of fire involving a technical or an RPG team.
  {
    const w = busiestFire(log, (f) => ofType(f.shooter, 'technical', 'rpg_team') || ofType(f.target, 'technical', 'rpg_team'));
    if (w === null) {
      const s = log.seen.find((v) => ofType(v.target, 'technical', 'rpg_team'));
      if (s === undefined) miss('08', 'side 0 never saw a technical or an RPG team');
      else {
        const p = posOf(log, s.target, s.t);
        if (p === null) miss('08', 'a technical was seen but no sample holds it');
        else put('08', s.t + TICKS_PER_SECOND, p, 1.3, `no fire involved them; first seen at tick ${s.t}`);
      }
    } else put('08', w.t, w.at, 1.3, `${w.n} fire events involving a technical or RPG team in the second ending at tick ${w.t}`);
  }

  // 09: a technical destroyed BY an AT team. The frame is the kill's own tick plus a few frames (the hit, not the wreck later).
  {
    const k = log.destroyed.find((d) => ofType(d.entity, 'technical') && ofType(d.by, 'at_team'));
    if (k === undefined) {
      const any = log.destroyed.filter((d) => ofType(d.entity, 'technical')).map((d) => `by ${typeOf(log, d.by) ?? d.by}`);
      miss('09', `no technical was destroyed by an AT team in this run (technicals destroyed: ${any.length ? any.join(', ') : 'none'})`);
    } else {
      const at = centroid([posOf(log, k.entity, k.t - 1), posOf(log, k.by, k.t)]) ?? COMPOUND_CENTRE;
      put('09', k.t + 3, at, 1.6, `technical ${k.entity} destroyed by AT team ${k.by} at tick ${k.t}; framed 3 ticks on`);
    }
  }

  // 10: a medic of the loaned team at work. Of the wounds the medic team stabilises, the one with the least fire within two
  // seconds (a treatment in the thick of a firefight reads as a firefight, under its dust), framed 1 s before the stabilise, on
  // the wounded man.
  {
    const quiet = (t: number): number => log.fire.filter((f) => Math.abs(f.t - t) < 2 * TICKS_PER_SECOND).length;
    const byTeam = log.stabilised.filter((s) => ofType(s.medic, 'inf_medic_squad'));
    const pool = byTeam.length > 0 ? byTeam : log.stabilised;
    const m = [...pool].sort((x, y) => quiet(x.t) - quiet(y.t) || x.t - y.t)[0];
    const c = log.woundCarried.find((w) => ofType(w.carrier, 'inf_medic_squad'));
    if (m !== undefined) {
      const at = posOf(log, m.entity, m.t) ?? posOf(log, m.medic, m.t) ?? COMPOUND_CENTRE;
      put('10', Math.max(0, m.t - TICKS_PER_SECOND), at, 2.2, `wound ${m.entity} stabilised by medic ${m.medic} (${typeOf(log, m.medic)}) at tick ${m.t}, the quietest of ${pool.length} (${quiet(m.t)} fire events within 2 s); framed 1 s before`);
    } else if (c !== undefined) {
      const at = posOf(log, c.carrier, c.t) ?? COMPOUND_CENTRE;
      put('10', c.t, at, 2.2, `wound ${c.entity} carried by medic ${c.carrier} at tick ${c.t}`);
    } else miss('10', 'no wound was stabilised or carried in this run');
  }

  // 11: between 250 s and 290 s, the sample where the living enemy stands closest to the compound centre on average.
  {
    let best: { t: number; d: number; n: number } | null = null;
    for (const s of log.samples) {
      if (s.t < 250 * TICKS_PER_SECOND || s.t > 290 * TICKS_PER_SECOND) continue;
      const es = s.units.filter((u) => u[2] === 1);
      if (es.length < 3) continue;
      const d = es.reduce((a, u) => a + Math.hypot(u[3] - COMPOUND_CENTRE.x, u[4] - COMPOUND_CENTRE.y), 0) / es.length;
      if (best === null || d < best.d) best = { t: s.t, d, n: es.length };
    }
    if (best === null) miss('11', 'fewer than three enemies alive between 250 s and 290 s');
    else put('11', best.t, COMPOUND_CENTRE, 0.9, `${best.n} enemies alive, mean ${best.d.toFixed(1)} tiles from the compound centre, the closest between 250 s and 290 s`);
  }

  // 12: no relief column exists in the mission (its five triggers are four commits and a remove), so the aftermath: three
  // seconds after the result, on the yard.
  if (log.result !== 'victory') miss('12', `the run ended "${log.result}" at tick ${log.resultTick}, not in victory`);
  else put('12', log.resultTick + 3 * TICKS_PER_SECOND, COMPOUND_CENTRE, 1.0, `victory at tick ${log.resultTick}; the mission draws no relief column, so the aftermath 3 s on`);

  beats.sort((a, b) => a.slot.localeCompare(b.slot));
  const ring = beats.find((b) => b.slot === '11');
  const hero: Beat | null =
    ring === undefined
      ? null
      : { slot: 'hero', id: 'valley-panorama', title: 'The valley at the ring\'s tightest (7680x2480)', tick: ring.tick, camera: { ...COMPOUND_CENTRE, zoom: 0 }, why: `beat 11's tick; zoom set so the map fills the frame`, hud: false };
  return { beats, missing, hero };
}

/** A frame must be after the freeze, in tick order is not required (the capture pass re-boots per frame). */
export function beatRefusal(b: Beat, frozeAt: number): string | null {
  if (!Number.isInteger(b.tick) || b.tick <= frozeAt) return `${b.slot}: tick ${b.tick} is not after the freeze at ${frozeAt}`;
  if (b.slot !== 'hero' && (b.camera.zoom < PLAYER_ZOOM_MIN || b.camera.zoom > PLAYER_ZOOM_MAX)) {
    return `${b.slot}: zoom ${b.camera.zoom} is outside the player's range ${PLAYER_ZOOM_MIN}..${PLAYER_ZOOM_MAX}`;
  }
  return null;
}

/** The first order must land after the frame loop froze, or the run is not the plan's. */
export function freezeRefusal(frozeAt: number, orders: readonly PlanOrder[]): string | null {
  const first = orders[0]?.tick;
  if (first === undefined) return 'the plan has no orders';
  return frozeAt < first ? null : `the frame loop froze at tick ${frozeAt}, at or after the plan's first order (tick ${first})`;
}

/** The capture pass must reproduce the scout pass: every hash both passes read must agree. */
export function hashRefusal(scout: Readonly<Record<number, number>>, capture: Readonly<Record<number, number>>): string | null {
  const shared = Object.keys(capture).filter((k) => k in scout);
  if (shared.length === 0) return 'the capture pass read no hash the scout pass also read';
  const bad = shared.filter((k) => scout[Number(k)] !== capture[Number(k)]);
  return bad.length === 0 ? null : `the capture pass diverged from the scout pass at tick(s) ${bad.join(', ')}`;
}

/** A PNG's size from its IHDR, so a frame of the wrong size is refused without decoding it. */
export function pngSize(buf: Uint8Array): { w: number; h: number } {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  return { w: v.getUint32(16), h: v.getUint32(20) };
}

export const FIXED_ONE = FX;
