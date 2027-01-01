// GH-1360 S3b: every shipped mission's starting force, as `MissionRuntime.start()` lays it out (design
// docs/superpowers/specs/2026-11-15-unit-spacing-design.md, section 3.2 and the S3b row of section 7).
//
// Each mission is started twice from the same stage: once as shipped, once with `start_layout` removed (today's SPREAD,
// the "before"). The two are compared index by index, so a body's move is measured against where the author put it,
// and the ids, types and sides are proven unchanged. Bodies are the S0 census's (`spacing-census.ts`): hulls are their
// GH-421 capsules, foot teams the spec's circles (r 0.25 to 0.45 per type), a pair counts past 0.02 tile, same side.
//
// What every shipped mission must show:
// - 0 overlapping side-0 pairs (one named exemption, below, with its demotion check);
// - 0 bodies off their own mask (a wheeled body on a boulder, anyone on a wall);
// - 0 ground bodies at the authored fallback in an assembly (the "no spot within 12 tiles" step, an authoring error at
//   the start); an aircraft has no body (spec 3.1), so its fallback is not a body's;
// - no body moved more than 11 tiles (the measured 10.1, plus one: a ratchet a scattering layout change fails);
// - every body of an assembly facing its front, and the front seeded from the enemy-centroid derivation (D2);
// - every body of a hand-laid (`authored`) start facing the enemy, with one named exemption (GH-3126).
import { describe, expect, it } from 'vitest';
import { missions } from '@lions/data/content';
import { MissionRuntime, startFaceOf, startFrontDerivations, type MissionJson, type StartFront, type StartPlacement } from '@lions/sim';
import { missionStage } from './mission-harness';
import { entriesOf, overlaps, type Entry } from './backtest/spacing-census';

/** The 11-tile move ratchet (spec 3.2). */
const MAX_MOVE_TILES = 11;
/** The mean-move ratchet: the measured 3.37 tiles plus 0.11. Was 3.5 (measured 3.39 over the 30 older missions; the five Qasr Liwan
 *  missions, 46 more laid bodies, bring the mean to 3.368, and the same 0.11 of headroom is 3.48). */
const MAX_MEAN_MOVE_TILES = 3.48;

/**
 * Missions that keep an overlapping pair, and why. None today: `umm_zeitoun_1_recon` was the one (its medic team stood 0.33 deep in the
 * jeep) until GH-3063 gave it an authored start, with the drone on the rim over the wells and the medic a tile clear of the jeep.
 */
const OVERLAP_EXEMPT: Readonly<Record<string, readonly [string, string]>> = {};

/** The exempt pair's measured depth, tiles. */
const OVERLAP_EXEMPT_DEPTH: Readonly<Record<string, number>> = {};

/** The one hand-laid start with no front to face, and why: the Breach is a compound the raid comes at from all eight points of the
 *  map's edge, so whichever way its men face, half of the raid is behind them. When its enemy comes from one side, delete this. */
const NO_FRONT = 'beit_sahwan_breach';
/** Degrees clockwise from east, as `facing_deg` is authored: literals, not the layout's own `startFaceOf`. */
const FRONT_DEG: Readonly<Record<string, number>> = { E: 0, S: 90, W: 180, N: 270 };
type Tile = readonly [number, number];

/** Every enemy body the mission file places above ground or sends in a wave, where it starts, as seen from where the camera opens. */
function enemiesSeen(mission: MissionJson, markers: Readonly<Record<string, Tile>>): Tile[] {
  const [px, py] = mission.map.player_start ?? [0, 0];
  const garrison = (mission.enemy?.garrison ?? []).filter((p) => p.in_tunnel === undefined).map((p) => ({ count: p.count, at: p.at, marker: p.marker }));
  const waves = (mission.enemy?.waves ?? []).flatMap((w) => w.units).map((u) => ({ count: u.count, at: undefined, marker: u.from }));
  return [...garrison, ...waves].flatMap(({ count, at, marker }) => {
    const from = at ?? (marker === undefined ? undefined : markers[marker]);
    return from === undefined ? [] : Array.from({ length: count }, (): Tile => [from[0] - px, from[1] - py]);
  });
}
const axis = ([x, y]: Tile): StartFront => (Math.abs(x) >= Math.abs(y) ? (x < 0 ? 'W' : 'E') : y < 0 ? 'N' : 'S');
const mean = (ps: readonly Tile[]): Tile => [ps.reduce((n, p) => n + p[0], 0) / ps.length, ps.reduce((n, p) => n + p[1], 0) / ps.length];

interface Reading {
  id: string;
  mission: MissionJson;
  /** Side-0 ground bodies, layout off and on. */
  before: Entry[];
  after: Entry[];
  placements: readonly StartPlacement[];
  /** Tiles each laid body moved, by entity id. */
  moved: Map<number, number>;
  airIds: Set<number>;
  facings: Map<number, number>;
  /** Laid bodies with no other within the 6-tile single link at their authored positions: one-body assemblies, which
   *  keep their authored position by design (spec 3.2), so their `authored` is not a fallback. */
  lone: Set<number>;
  derived: ReturnType<typeof startFrontDerivations>;
  enemies: Tile[];
}

function read(id: string): Reading {
  const start = (strip: boolean) => {
    const { mission, sim, context, map } = missionStage(id);
    const m: MissionJson = strip ? { ...mission, start_layout: undefined, start_front: undefined } : mission;
    let placements: readonly StartPlacement[] = [];
    new MissionRuntime(sim, m, context({})).start((p) => {
      placements = p;
    });
    return { mission, sim, map, placements };
  };
  const off = start(true);
  const on = start(false);
  const a = off.sim.state;
  const b = on.sim.state;
  // Ids, types, sides and spawn order: the layout writes positions and facings only.
  expect(on.sim.entityCount, `${id}: entity count`).toBe(off.sim.entityCount);
  for (let i = 0; i < on.sim.entityCount; i++) {
    expect([b.typeIdx[i], b.side[i]], `${id}: entity ${i}`).toEqual([a.typeIdx[i], a.side[i]]);
  }
  const moved = new Map<number, number>();
  const airIds = new Set<number>();
  const facings = new Map<number, number>();
  const force: [number, number][] = [];
  for (const p of on.placements) {
    const dx = (b.posX[p.id] - a.posX[p.id]) / 65536;
    const dy = (b.posY[p.id] - a.posY[p.id]) / 65536;
    moved.set(p.id, Math.hypot(dx, dy));
    if (on.sim.unitTypes[b.typeIdx[p.id]].isAir) airIds.add(p.id);
    facings.set(p.id, b.facing[p.id]);
    force.push([a.posX[p.id], a.posY[p.id]]);
  }
  const lone = new Set<number>();
  for (const p of on.placements) {
    const near = on.placements.some((q) => q.id !== p.id && Math.hypot((a.posX[q.id] - a.posX[p.id]) / 65536, (a.posY[q.id] - a.posY[p.id]) / 65536) <= 6);
    if (!near) lone.add(p.id);
  }
  const derived = startFrontDerivations(off.mission, { markers: off.map.markers, zones: off.map.zones }, off.sim.width, off.sim.height, force);
  const side0 = (es: Entry[]) => es.filter((e) => e.side === 0);
  return {
    id,
    mission: on.mission,
    before: side0(entriesOf(off.sim)),
    after: side0(entriesOf(on.sim)),
    placements: on.placements,
    moved,
    airIds,
    facings,
    lone,
    derived,
    enemies: enemiesSeen(on.mission, on.map.markers as Readonly<Record<string, Tile>>),
  };
}

const IDS = Object.keys(missions);
const READINGS = IDS.map(read);
const byId = new Map(READINGS.map((r) => [r.id, r]));

describe('the starting layout on every shipped mission (GH-1360 S3b)', () => {
  it('walks all 49 missions and the same 444 side-0 ground bodies as the S0 census, with 67 pairs before', () => {
    // Literals, so a walk that silently lost a mission or a body cannot pass: S0's census (GH-1360, 15 Nov) read 271
    // ground bodies and 70 overlapping pairs for side 0 across the first 30 starts. Was 30 missions / 271 / 70 / 292 laid. The five Qasr Liwan
    // missions (GH-1438) add 44 ground bodies (315), 4 overlapping pairs before (74: II 2, III 1, IV 1) and 46 laid bodies with their aircraft (338). Bir Tarsha I, II, III and V (GH-1438) add 29 ground bodies (344), no overlapping pair before (74) and 29 laid bodies (367). Bir Tarsha IV (GH-1438) adds 18 ground bodies (362), no overlapping pair before (74) and 18 laid bodies (385).
    expect(IDS.length).toBe(49);
    expect(READINGS.reduce((n, r) => n + r.after.length, 0)).toBe(444); // Was 362 before Jurf Nadi I to IV (+38), the four Mina Sahil missions (+44) and Khan Rafid IV (+5); 449 before GH-1387 cut Tel Marum III's loan from 12 to 7 (-5)
    expect(READINGS.reduce((n, r) => n + r.before.length, 0)).toBe(444);
    expect(READINGS.reduce((n, r) => n + overlaps(r.before).length, 0)).toBe(67); // 71 before GH-1387 (the five loaned bodies Tel Marum III no longer fields overlapped four pairs). Was 75 before GH-3293 (a foot team's body is measured on its figures, and the spread keeps those bodies apart). Was 78 before GH-3063: the authored starts of Umm Zeitoun I (its old one had two before the layout) and Qarn Hadid I (one) have none. Was 74 before Jurf Nadi (+1) and the four Mina Sahil missions (+3): the spread (the layout off) overlaps three pairs the assembly lays apart
    // Every laid body: the census's ground bodies plus the force's aircraft.
    expect(READINGS.reduce((n, r) => n + r.placements.length, 0)).toBe(470); // Was 385 before Jurf Nadi I to IV (+39 laid bodies), the four Mina Sahil missions (+46 laid bodies) and Khan Rafid IV (+5); 475 before GH-1387 (-5)
  });

  it('every mission declares start_layout, and every assembly a start_front', () => {
    for (const r of READINGS) {
      expect(['assembly', 'authored'], r.id).toContain(r.mission.start_layout);
      if (r.mission.start_layout === 'assembly') expect(['N', 'E', 'S', 'W'], r.id).toContain(r.mission.start_front);
      // An assembly turns every body to its front, so a `facing_deg` there would be read by nothing (GH-3126).
      if (r.mission.start_layout === 'assembly') expect((r.mission.starting_force ?? []).filter((p) => p.facing_deg !== undefined), r.id).toEqual([]);
    }
  });

  it('no overlapping side-0 pair, but for the named exemption', () => {
    const found: string[] = [];
    for (const r of READINGS) {
      for (const o of overlaps(r.after)) {
        const pair = [r.after[o.a].unit, r.after[o.b].unit].sort().join('+');
        const ex = OVERLAP_EXEMPT[r.id];
        if (ex !== undefined && [...ex].sort().join('+') === pair) continue;
        found.push(`${r.id}: ${pair} ${o.depth.toFixed(2)} deep`);
      }
    }
    expect(found).toEqual([]);
  });

  it('the exemption still holds (demotion check: when this fails, delete the OVERLAP_EXEMPT entry)', () => {
    for (const [id, ex] of Object.entries(OVERLAP_EXEMPT)) {
      const r = byId.get(id);
      if (r === undefined) throw new Error(`exempt mission ${id} is not shipped`);
      const os = overlaps(r.after);
      const pairs = os.map((o) => [r.after[o.a].unit, r.after[o.b].unit].sort().join('+'));
      expect(pairs, id).toEqual([[...ex].sort().join('+')]);
      // And it may not deepen unnoticed: measured 0.33 tile (the medic 0.71 from the jeep's centre, r 0.45 against the
      // jeep's capsule). Any change to the free spot or the layout that moves this pair moves this number.
      expect(os[0].depth, `${id}: depth`).toBeCloseTo(OVERLAP_EXEMPT_DEPTH[id], 3);
    }
  });

  it('no body off its own mask', () => {
    const off: string[] = [];
    for (const r of READINGS) for (const e of r.after) if (e.onBlocked) off.push(`${r.id}: ${e.unit}#${e.id} at (${e.tx}, ${e.ty})`);
    expect(off).toEqual([]);
  });

  it('no ground body at the authored fallback in an assembly', () => {
    const fell: string[] = [];
    for (const r of READINGS) {
      if (r.mission.start_layout !== 'assembly') continue;
      for (const p of r.placements) if (p.how === 'authored' && !r.airIds.has(p.id) && !r.lone.has(p.id)) fell.push(`${r.id}: entity ${p.id}`);
    }
    expect(fell).toEqual([]);
    // The exclusions are exactly the tutorial's two lone bodies (umm_zeitoun_1_recon's drone was the third until GH-3063's authored start).
    const excused = READINGS.flatMap((r) => r.placements.filter((p) => p.how === 'authored' && r.mission.start_layout === 'assembly').map((p) => `${r.id}#${p.id}`));
    expect(excused).toEqual(['beit_sahwan_0_tutorial#0', 'beit_sahwan_0_tutorial#1']);
  });

  it(`no body moved more than ${MAX_MOVE_TILES} tiles`, () => {
    const far: string[] = [];
    let largest = 0;
    for (const r of READINGS) {
      for (const [id, d] of r.moved) {
        largest = Math.max(largest, d);
        if (d > MAX_MOVE_TILES) far.push(`${r.id}: entity ${id} moved ${d.toFixed(2)}`);
      }
    }
    expect(far).toEqual([]);
    // The measured largest (deir_amun_3_subterranean's apc_eitan): a move bound nobody approaches proves nothing.
    expect(largest).toBeGreaterThan(10);
  });

  it(`the mean body move stays under ${MAX_MEAN_MOVE_TILES} tiles`, () => {
    // A second ratchet, because the 11-tile one cannot see a layout that shifts every body: doubling the anchor's
    // half-depth shift (the spec's S3b mutation 4) moves the largest body only 10.07 -> 10.36 (the edge pull-back clamps
    // most starts), but the mean 3.39 -> 3.90 tiles. Measured 3.39 over the 292 laid bodies; the bound is that plus 0.11.
    let sum = 0;
    let n = 0;
    for (const r of READINGS) for (const d of r.moved.values()) {
      sum += d;
      n++;
    }
    expect(n).toBe(470); // Was 385 before Jurf Nadi I to IV (+39), the four Mina Sahil missions (+46) and Khan Rafid IV (+5); 475 before GH-1387 (-5)
    expect(sum / n).toBeLessThan(MAX_MEAN_MOVE_TILES);
  });

  it('every body of an assembly faces its front', () => {
    for (const r of READINGS) {
      if (r.mission.start_layout !== 'assembly') continue;
      const face = startFaceOf(r.mission.start_front as StartFront);
      for (const [id, f] of r.facings) expect(f, `${r.id}: entity ${id}`).toBe(face);
    }
  });

  it('every body of a hand-laid start faces the enemy, within an eighth-turn, but for the named exemption (GH-3126)', () => {
    const away: string[] = [];
    let read = 0;
    for (const r of READINGS) {
      if (r.mission.start_layout !== 'authored' || r.id === NO_FRONT) continue;
      const front = axis(mean(r.enemies));
      for (const [id, f] of r.facings) {
        read++;
        const off = Math.abs((((f / 65536) * 360 - FRONT_DEG[front] + 540) % 360) - 180);
        if (off > 45) away.push(`${r.id}: entity ${id} faces ${off} degrees off ${front}`);
      }
    }
    expect(away).toEqual([]);
    expect(read).toBe(43); // Bir Tarsha IV's 18 laid bodies, Mina Sahil IV's 10, and the 15 of GH-3063's two hand-laid starts (Qarn Hadid I and Umm Zeitoun I), which face their enemy too
  });

  it('the exemption still has no front (demotion check: when this fails, delete NO_FRONT)', () => {
    const r = byId.get(NO_FRONT);
    if (r === undefined) throw new Error(`exempt mission ${NO_FRONT} is not shipped`);
    expect(r.mission.start_layout).toBe('authored');
    // They come from all four sides, and no side sends half. Bir Tarsha IV's front has 10 of its 11, and Mina Sahil IV's 9 of 13.
    const from = (x: Reading): Record<string, number> => {
      const n: Record<string, number> = {};
      for (const e of x.enemies) n[axis(e)] = (n[axis(e)] ?? 0) + 1;
      return n;
    };
    expect(Object.keys(from(r)).sort()).toEqual(['E', 'N', 'S', 'W']);
    expect(Math.max(...Object.values(from(r)))).toBeLessThan(r.enemies.length / 2);
  });

  it('that reading of the enemy gives the authored front of every assembly but three, which lie on a diagonal', () => {
    const judged = READINGS.filter((r) => r.mission.start_layout === 'assembly' && r.enemies.length > 0);
    expect(judged).toHaveLength(43); // Was 45 before GH-3063 laid Qarn Hadid I and Umm Zeitoun I by hand
    expect(judged.filter((r) => axis(mean(r.enemies)) !== r.mission.start_front).map((r) => r.id).sort()).toEqual(['ein_qasab_1_recon', 'qasr_liwan_3_buildup', 'qasr_liwan_5_subterranean']);
  });

  it('every authored front is the enemy-centroid derivation (D2), and fifteen missions\' derivations disagree', () => {
    for (const r of READINGS) {
      if (r.mission.start_front === undefined) continue;
      expect(r.mission.start_front, r.id).toBe(r.derived.chosen);
    }
    // The missions a mission-author reviews (spec 3.2): enemy, objectives and map centre do not all agree.
    const disagree = READINGS.filter((r) => !(r.derived.enemy === r.derived.objectives && r.derived.objectives === r.derived.centre)).map((r) => r.id);
    expect(disagree.sort()).toEqual([
      'beit_sahwan_0_tutorial',
      'beit_sahwan_1_recon',
      'beit_sahwan_breach',
      'bir_tarsha_1_recon',
      'bir_tarsha_3_clearance',
      'ein_qasab_1_recon',
      'jurf_nadi_1_recon',
      'jurf_nadi_3_clearance',
      'khan_rafid_4_clearance',
      'mina_sahil_4_clearance',
      'qasr_liwan_1_recon',
      'qasr_liwan_3_buildup',
      'qasr_liwan_5_subterranean',
      'tel_marum_1_recon',
      'wadi_halam_5_depot',
    ]);
  });

  it('the authored missions keep every body where the author put it (none overlapped before)', () => {
    const authored = READINGS.filter((r) => r.mission.start_layout === 'authored');
    // Two literals, each a decision: the Breach (the original authored start) and Bir Tarsha IV (GH-1438), whose script puts the four blades at the west corral and
    // the force clear of the hamlet; the assembly re-lay put a dozer beside a hamlet house, which it levels for -6 Conduct at 2 s (ceiling 12). Mina Sahil IV (the last mission) is the third: its four forward posts stand where the Line's script puts them, and an assembly would re-lay each cluster in place. Any fourth is a new entry.
    expect(authored.map((r) => r.id)).toEqual(['beit_sahwan_breach', 'qarn_hadid_1_recon', 'umm_zeitoun_1_recon', 'bir_tarsha_4_clearance', 'mina_sahil_4_clearance']); // GH-3063: Umm Zeitoun I and Qarn Hadid I, one unit moved so the people the briefing names are in sight
    for (const r of authored) {
      expect(overlaps(r.before).length, r.id).toBe(0);
      for (const [id, d] of r.moved) expect(d, `${r.id}: entity ${id}`).toBe(0);
    }
  });
});
