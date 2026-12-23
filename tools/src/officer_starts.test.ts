// GH-2850 (officers S13, preparation): where an officer stands at tick 0, on every shipped mission the slot rule covers.
//
// The rule, from GH-2849's measurement: an officer who walks 3 tiles behind the first group in goes down far more than one
// behind the second or third. The player walks her after the start; only the start is ours, so she starts BEHIND the men and
// not in their rank. `officer_at` absent, she stands at the first `starting_force` placement, which is usually IN that rank.
//
// No shipped mission has a slot yet, so PLANNED holds the tile each will name. S13 gives a mission its slot, puts the tile
// on its map as a marker, names it in `officer_at`, and deletes the row here; from then on the mission's own marker is judged.
// Tiles are literals, found by a search over the open tiles and checked by booting the real runtime. That the ground takes a
// hull is validate_officers.mjs rule 5; that nobody and no device is on top of him is officer_save.test.ts.
import { describe, expect, it } from 'vitest';
import { missions } from '@lions/data/content';
import { MissionRuntime, type LedgerData, type MissionJson, type MissionOfficer, type StartFront } from '@lions/sim';
import { missionStage } from './mission-harness';

type Tile = readonly [number, number];
/** The mission's own slot and `officer_at`, as shipped. */
const AS_SHIPPED = 'as shipped';
/** A slot with no `officer_at`: the first `starting_force` placement. */
const DEFAULT = 'default';
type Start = Tile | typeof AS_SHIPPED | typeof DEFAULT;

/** The way her men face on the two missions laid out by hand, which author no `start_front`. Kept when their rows go. */
const HAND_LAID_FRONT: Readonly<Record<string, StartFront>> = { bir_tarsha_4_clearance: 'E', mina_sahil_4_clearance: 'W' };

const PLANNED: Readonly<Record<string, Tile | typeof DEFAULT>> = {
  beit_sahwan_2_foothold: [1, 23],
  beit_sahwan_3_clearance: [1, 20],
  bir_tarsha_2_foothold: DEFAULT,
  bir_tarsha_3_clearance: DEFAULT,
  bir_tarsha_4_clearance: [9, 14],
  deir_amun_2_foothold: [23, 46],
  ein_qasab_2_foothold: [23, 46],
  ein_qasab_3_buildup: [11, 46],
  jurf_nadi_2_foothold: [47, 38], // one map for II and III, so one marker
  jurf_nadi_3_clearance: [47, 38],
  khan_rafid_2_foothold: [25, 47],
  khan_rafid_3_clearance: DEFAULT,
  khan_rafid_4_clearance: [7, 45],
  mina_sahil_1_buildup: [47, 20],
  mina_sahil_2_clearance: [47, 21],
  mina_sahil_3_clearance: [33, 18],
  // The first placement is the cut-off forward group; she starts with the men on the Line, where the camera opens.
  mina_sahil_4_clearance: [34, 20],
  qarn_hadid_2_foothold: [24, 46],
  qarn_hadid_3_clearance: [24, 44],
  qasr_liwan_2_foothold: [47, 23],
  qasr_liwan_3_buildup: [44, 43],
  qasr_liwan_4_clearance: [27, 46],
  tel_marum_2_foothold: [24, 47],
  tel_marum_3_clearance: [24, 47],
  umm_zeitoun_2_buildup: [26, 47],
  umm_zeitoun_3_clearance: [24, 47],
  umm_zeitoun_4_clearance: [23, 47],
  wadi_halam_2_laager: [1, 22],
  wadi_halam_3_counterraid: [6, 23],
  wadi_halam_4_village: [6, 23],
  wadi_halam_5_depot: [5, 43],
};

/** One rank of the starting layout (data/layouts/assembly.json, `rank_depth` 2 for squads): level with a support team, or further back. */
const BEHIND = 2;
/** Maya's aura before any service. */
const AURA = 5;
/** A squad this near is one of the men she starts with; one further off is another group. */
const GROUP = 8;
/** She is on screen when the mission opens. */
const VIEW = 10;
const FM_CLASS_INFANTRY = 3;
const AHEAD: Readonly<Record<StartFront, Tile>> = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] };

type Shipped = MissionJson & { phase: string; officer_slots?: number; officer_at?: string };
const shipped = missions as unknown as Record<string, Shipped>;
/** The slot rule's phases (design section 3.1), and any mission that already has a slot. */
const eligible = Object.values(shipped).filter((m) => ['foothold', 'buildup', 'clearance'].includes(m.phase) || (m.officer_slots ?? 0) > 0);

/** The whole roster, and the thinnest: a ledger with nobody left fields one body a placement, so the ranks stand elsewhere. */
const ROSTERS: readonly (readonly [string, LedgerData])[] = [
  ['full roster', {}],
  ['thin roster', { 'roster.surviving_units': [] }],
];
const FOOT = ['officer_infantry', 'officer_fires', 'officer_engineer'];
const OFFICERS = [...FOOT, 'officer_armour'];

const gap = (a: Tile, b: Tile): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Everything wrong with where `unit` stands at tick 0; empty is a pass. */
function startFaults(id: string, unit: string, ledger: LedgerData, start: Start): string[] {
  const { mission, sim, context } = missionStage(id);
  const base = context(ledger);
  const planned = typeof start !== 'string';
  const ctx = planned ? { ...base, markers: { ...base.markers, planned_start: start } } : base;
  const m: MissionJson = start === AS_SHIPPED ? mission : { ...mission, officer_slots: 1, officer_at: planned ? 'planned_start' : undefined };
  const tank = unit === 'officer_armour' && (mission.starting_force ?? []).some((p) => p.unit === 'mbt_lavi' && p.tag === undefined && p.group === undefined);
  const officer: MissionOfficer = tank ? { unit, replaces: 'mbt_lavi' } : { unit };
  new MissionRuntime(sim, m, { ...ctx, officer }).start();

  const st = sim.state;
  const at = (e: number): Tile => [st.posX[e] / 65536, st.posY[e] / 65536];
  const type = (e: number) => sim.unitTypes[st.typeIdx[e]];
  const standing = [...Array(sim.entityCount).keys()].filter((e) => st.alive[e] === 1 && st.carriedBy[e] < 0 && st.tunnelIn[e] < 0);
  const me = standing.find((e) => type(e).id === unit);
  if (me === undefined) return ['is not on the field'];
  const her = at(me);
  const out: string[] = [];

  const front = (mission.start_front as StartFront | undefined) ?? HAND_LAID_FRONT[id];
  if (front === undefined) return ['no front to be behind: the mission authors none, and HAND_LAID_FRONT has none'];
  const [fx, fy] = AHEAD[front];
  const men = standing.filter((e) => st.side[e] === 0 && st.garrisonedIn[e] < 0 && type(e).fmClass === FM_CLASS_INFANTRY && e !== me).map(at);
  const hers = men.filter((p) => gap(p, her) <= GROUP);
  const near = hers.filter((p) => gap(p, her) <= AURA);
  if (near.length === 0) out.push(`no squad within ${AURA} tiles`);
  const back = Math.min(...hers.map((p) => (p[0] - her[0]) * fx + (p[1] - her[1]) * fy));
  if (hers.length > 0 && back < BEHIND) out.push(`${back.toFixed(1)} tiles behind the nearest rank of squads, not ${BEHIND}`);

  // Nearer to an enemy than every man she starts with: the front is wrong, or she is on the open side of them.
  const enemy = standing.filter((e) => st.side[e] === 1).map(at);
  const reach = (p: Tile): number => Math.min(...enemy.map((q) => gap(p, q)));
  if (enemy.length > 0 && hers.length > 0 && reach(her) < Math.min(...hers.map(reach))) out.push('nearer to an enemy than the men are');

  if (near.length > 0 && !walks(sim, her, near)) out.push(`no way to a squad inside ${GROUP} steps`);
  const open = (mission as Shipped).map.player_start;
  if (open !== undefined && gap(her, open as Tile) > VIEW) out.push(`more than ${VIEW} tiles from where the camera opens`);

  // A foot officer stands ON the marker. Moved off it, somebody else is there, and the marker is not where she starts.
  const mark = m.officer_at === undefined ? undefined : ctx.markers[m.officer_at];
  if (mark !== undefined && FOOT.includes(unit) && gap(her, [mark[0] + 0.5, mark[1] + 0.5]) > 0) out.push(`walked off the marker to ${her.join(', ')}`);
  return out;
}

/** Whether a man on foot gets from `from` to one of `to` in GROUP steps, four ways. */
function walks(sim: { width: number; height: number; blocked: Uint8Array }, from: Tile, to: readonly Tile[]): boolean {
  const tile = (p: Tile): number => Math.floor(p[1]) * sim.width + Math.floor(p[0]);
  const goals = new Set(to.map(tile));
  let edge = [tile(from)];
  const seen = new Set(edge);
  for (let step = 0; step <= GROUP; step++) {
    if (edge.some((t) => goals.has(t))) return true;
    const next: number[] = [];
    for (const t of edge) {
      const x = t % sim.width;
      for (const n of [t - sim.width, t + sim.width, x > 0 ? t - 1 : -1, x < sim.width - 1 ? t + 1 : -1]) {
        if (n < 0 || n >= sim.width * sim.height || sim.blocked[n] !== 0 || seen.has(n)) continue;
        seen.add(n);
        next.push(n);
      }
    }
    edge = next;
  }
  return false;
}

const faultsOf = (id: string, units: readonly string[], start: Start): string[] =>
  units.flatMap((unit) => ROSTERS.flatMap(([roster, ledger]) => startFaults(id, unit, ledger, start).map((f) => `${id}, ${unit}, ${roster}: ${f}`)));

describe('an officer starts behind the men (GH-2850)', () => {
  it('has a planned start for every mission the slot rule covers, and none for one that has its slot', () => {
    expect(eligible).toHaveLength(31);
    expect(Object.keys(PLANNED).sort()).toEqual(eligible.filter((m) => (m.officer_slots ?? 0) === 0).map((m) => m.id).sort());
  });

  it('each of the four, on every mission, with a full and a thin roster', () => {
    expect(eligible.flatMap((m) => faultsOf(m.id, OFFICERS, PLANNED[m.id] ?? AS_SHIPPED))).toEqual([]);
  });

  it('refuses a real tile that breaks each part of the rule', () => {
    const says = (id: string, start: Start): string[] => startFaults(id, 'officer_infantry', {}, start);
    expect(says('tel_marum_2_foothold', DEFAULT)).toEqual(['0.0 tiles behind the nearest rank of squads, not 2']);
    expect(says('bir_tarsha_4_clearance', DEFAULT)).toEqual(['no squad within 5 tiles']);
    expect(says('khan_rafid_2_foothold', [17, 46])).toEqual(['nearer to an enemy than the men are']);
    expect(says('ein_qasab_2_foothold', [27, 47])).toEqual(['no way to a squad inside 8 steps']);
    expect(says('mina_sahil_4_clearance', DEFAULT)).toContain('more than 10 tiles from where the camera opens');
    expect(says('tel_marum_2_foothold', [24, 46])).toContain('walked off the marker to 24.5, 45.5');
    // One fault, for the tank on a thin roster alone: what every other reading of this tile misses.
    expect(faultsOf('qasr_liwan_2_foothold', OFFICERS, [46, 23])).toEqual([
      'qasr_liwan_2_foothold, officer_armour, thin roster: nearer to an enemy than the men are',
    ]);
  });

  it('the default start passes on three of them, which is why the rest need a marker', () => {
    const ok = eligible.filter((m) => (m.officer_slots ?? 0) === 0 && faultsOf(m.id, OFFICERS, DEFAULT).length === 0).map((m) => m.id);
    expect(ok.sort()).toEqual(['bir_tarsha_2_foothold', 'bir_tarsha_3_clearance', 'khan_rafid_3_clearance']);
  });
});
