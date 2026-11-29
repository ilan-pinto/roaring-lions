// GH-1360 S4: the versus and free-play starting forces, as `versusSpawns` and `sandboxSpawns` lay them out (design
// docs/superpowers/specs/2026-11-15-unit-spacing-design.md, section 3.2 "Versus and free play" and the S4 row of section 7).
// The tables keep their membership and order; bodies stand in the assembly layout facing the other end. Bodies are the S0
// census's (`spacing-census.ts`): hulls are their GH-421 capsules, foot teams the spec's circles, a pair counts past 0.02 tile.
//
// What every start must show:
// - versus: 0 overlapping pairs in all 13 cells; each end faces the other end's anchor; the class rows run vehicles, then
//   infantry, then the rear rank, along the front (so a force laid out in the wrong order is caught); entity ids are
//   what the tables spawn; no body moved more than 17 tiles from its table offset (the measured 16.5, plus one);
// - free play: 0 overlapping pairs on every map but four named exemptions (below), each with its demotion check; the
//   player's force faces the opposition.
import { describe, expect, it } from 'vitest';
import { maps } from '@lions/data/content';
import { parseMap, versusRules } from '@lions/data';
import { startFaceOf, type StartFront } from '@lions/sim';
import { entriesOf, freePlayStart, overlaps, versusCells, versusStart, type Start } from './backtest/spacing-census';
import { versusAnchors } from '../../packages/app/src/net/versus-seats';
import { sandboxAnchors } from '../../packages/app/src/sandbox-anchors';
import { versusForceOf } from '../../packages/app/src/net/versus-force';
import { SANDBOX_KDF } from '../../packages/app/src/sandbox-force';
import { frontOf } from '../../packages/app/src/start-force-layout';
import { sidesOfFactions, validateConfig, type Faction, type MatchConfig } from '@lions/net';
import type { Sim } from '@lions/sim';
import { buildMatchWorld } from '../../packages/app/src/net/match-world';
import { reservedTiles } from '../../packages/app/src/net/versus-reserved';

/** The move ratchet for a versus end, tiles from the table's own offset (measured 16.5 on tel_marum kdf/sarim, plus one). */
const MAX_VERSUS_MOVE_TILES = 17.5;

const FACING_OF: Record<StartFront, [number, number]> = { N: [0, -1], S: [0, 1], W: [-1, 0], E: [1, 0] };

/** The five free-play starts that keep an overlapping pair, and why: the free spot (`Sim.freeSpotNear`) sees a foot team as a POINT until S5c gives foot
 *  their circles, and the opposition keeps `placeOnOpen`'s table positions (its bands are content, design 3.2), so a foot body beside a hull on the next tile
 *  stands inside the hull's body by up to the foot radius. `umm_zeitoun` and `umm_zeitoun_2` are the PLAYER's mortar team against the Lavi (the force stands
 *  against the southern ridge, so the rear rank overflows to the free spot: the same pair as `umm_zeitoun_1_recon` in `start_layout.test.ts`); the other three
 *  are the OPPOSITION's foot teams beside a gun truck or a technical on the map's edge rows. Each is `[unit, unit, depth in tiles]`. When S5c lands the pairs go,
 *  the demotion check below fails, and the entry is deleted. */
const FREE_PLAY_EXEMPT: Readonly<Record<string, readonly (readonly [string, string, number])[]>> = {
  umm_zeitoun: [['mbt_lavi', 'mortar_team', 0.26]],
  umm_zeitoun_2: [['mbt_lavi', 'mortar_team', 0.26]],
  bir_tarsha_5: [['militia_cell', 'gun_truck', 0.25], ['gun_truck', 'charge_squad', 0.2]],
  jurf_nadi_4: [['atgm_cell', 'technical', 0.13]],
  wadi_halam_3: [['militia_cell', 'gun_truck', 0.13]],
};

/** Which end a side stands at: the anchor nearer its centroid. */
function endOf(start: Start, side: number, anchors: { friendly: readonly number[]; hostile: readonly number[] }): 'friendly' | 'hostile' {
  const es = entriesOf(start.sim).filter((e) => e.side === side);
  const cx = es.reduce((s, e) => s + e.tx, 0) / es.length;
  const cy = es.reduce((s, e) => s + e.ty, 0) / es.length;
  const d = (a: readonly number[]): number => (a[0] - cx) ** 2 + (a[1] - cy) ** 2;
  return d(anchors.friendly) <= d(anchors.hostile) ? 'friendly' : 'hostile';
}

describe('versus cells: each end stands in the assembly layout (GH-1360 S4)', () => {
  const cells = versusCells();
  it('there are 13 cells', () => {
    expect(cells).toHaveLength(13);
  });
  for (const c of cells) {
    const name = `${c.map} ${c.arrangement.join('/')}`;
    it(`${name}: 0 overlapping pairs, each end faces the other, the rows run vehicles then infantry, ids are the tables'`, () => {
      const st = versusStart(c.map, c.arrangement);
      const sim = st.sim;
      const anchors = versusAnchors(parseMap(maps[c.map as keyof typeof maps]));
      expect(overlaps(entriesOf(sim)), `${name}: overlapping pairs`).toEqual([]);
      const es = entriesOf(sim);
      // Ids: friendly end first, each in table order (the order the tables spawn): the per-side type sequence is the table's.
      const fac = c.arrangement as readonly [Faction, Faction];
      const tableTypes = [versusForceOf(fac[0]).map(([id]) => id), versusForceOf(fac[1]).map(([id]) => id)];
      let at = 0;
      for (const e of [0, 1]) {
        const got: string[] = [];
        for (let k = 0; k < tableTypes[e].length; k++) got.push(sim.unitTypes[sim.state.typeIdx[at + k]].id);
        expect(got, `${name}: end ${e} entity ids ${at}..${at + tableTypes[e].length - 1} are the table in order`).toEqual(tableTypes[e]);
        at += tableTypes[e].length;
      }
      for (const side of [0, 1]) {
        const end = endOf(st, side, anchors);
        const front = end === 'friendly' ? frontOf(anchors.friendly, anchors.hostile) : frontOf(anchors.hostile, anchors.friendly);
        const face = startFaceOf(front);
        const mine = es.filter((e) => e.side === side);
        expect(mine.length).toBeGreaterThan(0);
        // Every body faces the front (an eighth-turn: 0, 90, 180 or 270 degrees), the OTHER end's way.
        for (const e of mine) expect(sim.state.facing[e.id], `${name}: side ${side} body ${e.id} (${e.unit}) facing`).toBe(face);
        // Rows: along the front, the hulls (armour, light vehicle, recon) stand ahead of every infantry team that has a row behind them.
        const [fxv, fyv] = FACING_OF[front];
        const ahead = (e: { tx: number; ty: number }): number => e.tx * fxv + e.ty * fyv;
        const hulls = mine.filter((e) => e.kind === 'vehicle' && e.cls !== 'aircraft');
        const feet = mine.filter((e) => e.kind === 'foot' && (e.cls === 'infantry' || e.cls === 'none'));
        if (hulls.length > 0 && feet.length > 0) {
          const hullMean = hulls.reduce((s, e) => s + ahead(e), 0) / hulls.length;
          const footMean = feet.reduce((s, e) => s + ahead(e), 0) / feet.length;
          expect(hullMean, `${name}: side ${side} hulls (mean ${hullMean.toFixed(1)}) stand ahead of infantry (mean ${footMean.toFixed(1)}) along ${front}`).toBeGreaterThan(footMean);
        }
        // The two ends face opposite ways.
      }
      const fronts = [0, 1].map((s) => sim.state.facing[es.find((e) => e.side === s)!.id]);
      expect(Math.abs(fronts[0] - fronts[1]), `${name}: the ends face opposite ways`).toBe(32768);
    });
    it(`${name}: no body stands more than ${MAX_VERSUS_MOVE_TILES} tiles from its table offset`, () => {
      const st = versusStart(c.map, c.arrangement);
      const sim = st.sim;
      const anchors = versusAnchors(parseMap(maps[c.map as keyof typeof maps]));
      let k = 0;
      let worst = 0;
      for (let e = 0; e < 2; e++) {
        const a = e === 0 ? anchors.friendly : anchors.hostile;
        for (const [, dx, dy] of versusForceOf(c.arrangement[e] as Faction)) {
          const id = k++;
          const tx = a[0] + (e === 0 ? dx : -dx);
          const ty = a[1] + (e === 0 ? dy : -dy);
          const d = Math.hypot((sim.state.posX[id] >> 16) - tx, (sim.state.posY[id] >> 16) - ty);
          if (d > worst) worst = d;
        }
      }
      expect(worst, `${name}: farthest body`).toBeLessThanOrEqual(MAX_VERSUS_MOVE_TILES);
    });
  }
});

describe('free play: the player force stands in the assembly layout, facing the opposition (GH-1360 S4)', () => {
  const ids = Object.keys(maps);
  for (const m of ids) {
    it(`${m}: ${FREE_PLAY_EXEMPT[m] === undefined ? '0 overlapping pairs' : 'exactly the named pairs'}, the player's ids are the table's, and it faces the hostile anchor`, () => {
      const st = freePlayStart(m);
      const sim = st.sim;
      const es = entriesOf(sim);
      const os = overlaps(es);
      const exempt = FREE_PLAY_EXEMPT[m];
      if (exempt === undefined) {
        expect(os, `${m}: overlapping pairs`).toEqual([]);
      } else {
        // Demotion: the named pairs must all still be there; when one is gone its entry is deleted.
        expect(os, `${m}: a named pair has gone (or a new one stands), update its FREE_PLAY_EXEMPT entry`).toHaveLength(exempt.length);
        const got = os.map((o) => [[es[o.a].unit, es[o.b].unit].sort().join('+'), o.depth] as const).sort((x, y) => (x[0] < y[0] ? -1 : 1));
        const want = exempt.map(([u, v, d]) => [[u, v].sort().join('+'), d] as const).sort((x, y) => (x[0] < y[0] ? -1 : 1));
        expect(got.map((g) => g[0])).toEqual(want.map((w) => w[0]));
        got.forEach((g, i) => expect(g[1], `${m} ${g[0]} depth`).toBeLessThanOrEqual(want[i][1] + 0.01));
      }
      // Ids: the player's force is entities 0..13 in table order (the tables are SANDBOX_KDF; no extras by default).
      for (let k = 0; k < SANDBOX_KDF.length; k++) expect(sim.unitTypes[sim.state.typeIdx[k]].id, `${m}: entity ${k}`).toBe(SANDBOX_KDF[k][0]);
      const anchors = sandboxAnchors(parseMap(maps[m as keyof typeof maps]));
      const face = startFaceOf(frontOf(anchors.friendly, anchors.hostile));
      for (let k = 0; k < SANDBOX_KDF.length; k++) expect(sim.state.facing[k], `${m}: entity ${k} facing`).toBe(face);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// The room's REAL spawn (`buildMatchWorld`), which is what two machines build. The review of PR 1893 found that the probe, the twin test and `spawnCamps` had
// each been spawning WITHOUT the reserved ground `buildMatchWorld` passes, so every fairness claim was about a world no room builds: on milh_flats the room's
// two ends were not half-turn twins (all 30 bodies off, side 1 about 2 tiles from its twin, the ifv and dozer slots swapped) while the probe's were.
// ---------------------------------------------------------------------------------------------------------------------
function roomConfig(map: string, factions: readonly [Faction, Faction], seed = 1234): MatchConfig {
  const sides = sidesOfFactions([factions[0], factions[1]]);
  const seat = (s: 0 | 1) => ({ seat: s, side: sides[s], faction: factions[s], kit: 'matched', tiers: {}, unlocks: [], player: `p${s}`, callsign: `c${s}`, kind: 'human' });
  const c = validateConfig({ matchId: 'M', code: 'ABCDEF', seed, map, mode: 'versus', seats: [seat(0), seat(1)], pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0 });
  if (c === null) throw new Error('bad room fixture');
  return c;
}

/** Every living ground body of `side`, in id (spawn) order, as [tx, ty, facing, type id]. */
function groundOf(sim: Sim, side: number): [number, number, number, string][] {
  const out: [number, number, number, string][] = [];
  for (let i = 0; i < sim.entityCount; i++) {
    const t = sim.unitTypes[sim.state.typeIdx[i]];
    if (sim.state.alive[i] !== 1 || sim.state.side[i] !== side || t.isAir) continue;
    out.push([sim.state.posX[i] >> 16, sim.state.posY[i] >> 16, sim.state.facing[i], t.id]);
  }
  return out;
}

describe("the room's real spawn: buildMatchWorld (GH-1360 S4, review of PR 1893)", () => {
  const SYMMETRIC = ['wadi_tarfan', 'milh_flats', 'rujm_sawda', 'wadi_tarfan_l', 'milh_flats_l'] as const;
  it.each(SYMMETRIC)("%s: the mirror room's two ends are exact half-turn twins, body for body, and face opposite ways", (id) => {
    const w = buildMatchWorld(roomConfig(id, ['kdf', 'kdf']));
    const a = groundOf(w.sim, 0);
    const b = groundOf(w.sim, 1);
    expect(a.length).toBeGreaterThan(10);
    expect(b.length).toBe(a.length);
    const W = w.sim.width;
    const H = w.sim.height;
    const off = a.flatMap(([x, y, , type], k) => {
      const [bx, by, , btype] = b[k];
      return bx === W - 1 - x && by === H - 1 - y && btype === type ? [] : [`#${k} ${type} at ${x},${y} wants its twin at ${W - 1 - x},${H - 1 - y}, side 1 stands ${btype} at ${bx},${by}`];
    });
    expect(off).toEqual([]);
    for (let k = 0; k < a.length; k++) expect(Math.abs(a[k][2] - b[k][2]), `#${k} facing`).toBe(32768);
  });
  const ROOMS: readonly (readonly [string, readonly [Faction, Faction]])[] = versusCells().map((c) => [c.map, c.arrangement] as const);
  it.each(ROOMS)("%s %s: no ground body of the room's world starts on a reserved tile (its camps, and its modes' grounds or its income zones)", (id, factions) => {
    const w = buildMatchWorld(roomConfig(id, factions));
    const json = maps[id as keyof typeof maps];
    const reserved = reservedTiles(id, w.sim.width, w.sim.height, parseMap(json).zones, factions[0] !== factions[1]);
    expect(reserved.size).toBeGreaterThan(0);
    const on: string[] = [];
    for (const side of [0, 1]) for (const [x, y, , type] of groundOf(w.sim, side)) if (reserved.has(y * w.sim.width + x)) on.push(`side ${side} ${type} at ${x},${y}`);
    expect(on).toEqual([]);
  });
  it("an economy room's ground bodies start on none of the rules file's income zones, read straight from the file and the map (no reservedTiles in the oracle)", () => {
    let zonesChecked = 0;
    for (const c of versusCells().filter((x) => x.arrangement[0] !== x.arrangement[1])) {
      const w = buildMatchWorld(roomConfig(c.map, c.arrangement));
      const zones = parseMap(maps[c.map as keyof typeof maps]).zones;
      const rules = versusRules[c.map];
      for (const z of rules.income_zones ?? []) {
        const [x0, y0, zw, zh] = zones[z.zone];
        zonesChecked++;
        for (const side of [0, 1]) {
          for (const [x, y, , type] of groundOf(w.sim, side)) {
            expect(x >= x0 && x < x0 + zw && y >= y0 && y < y0 + zh, `${c.map} ${c.arrangement.join('/')}: side ${side} ${type} at ${x},${y} stands on income zone ${z.zone}`).toBe(false);
          }
        }
      }
    }
    expect(zonesChecked).toBeGreaterThanOrEqual(30);
  });
});
