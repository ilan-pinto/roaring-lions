// The breach probe's own checks (N2 prerequisites, P6). The probe is report-only;
// what must not pass quietly is the counter and the swap it reads through. Each
// test below is seen red under a one-line mutation of versus-breach.ts (B1-B3 in
// its header; the commit message says which was run).
import { describe, expect, it } from 'vitest';
import type { MapId } from '@lions/data';
import { VERSUS_FAIR_MAPS } from '@lions/net';
import {
  effectOf, emptyActivity, garrisonControl, pairingsOn, pinWindow, playCamps, signTestP, spawnCamps, sameGame, type CampGame,
} from './versus-breach';
import { play, seedOf, world } from './versus-probe';
import { versusAnchors } from '../../../packages/app/src/net/versus-seats';
import { versusSpawns } from '../../../packages/app/src/net/versus-force';
import { roomReserved } from '../../../packages/app/src/net/versus-reserved';

// CPU-bound sim runs, several full games a test; see versus-probe.test.ts.
const FULL_GAMES_TIMEOUT_MS = 30_000;

describe('the normal arm is the room', () => {
  it("reproduces the mirror pins' worlds (seed 20260727, 200 idle ticks), with no breach in them", () => {
    // LITERALS, from versus-force.test.ts and match-world.test.ts: the helper world
    // (no tunnels) and the room's world (buildMatchWorld) for each pin map.
    // All four re-pinned when wounds opened to versus (23 Oct 2026). Was 3296182002 / 1108074073
    // (beit helper / room) and 1524988923 (tel, both).
    // beit's helper pin re-pinned 24 Oct 2026 for its seat 1 at (40,23) (GH-561). Was 2485993817.
    // Re-pinned 25 Oct 2026 for GH-421 Stage 2 (vehicle avoidance): the columns sepWait and sepLast join the hash and nothing else moved (with their hashArray lines removed the old values read back). Was 1732930723 (beit helper), 4047666552 (beit room), 792859212 (tel, both).
    // Re-pinned 28 Oct 2026 for beit's seat 0 at (4,22) (GH-560 Task 7B): the spawn moved and nothing else. Was 695551139 (helper) and 823410040 (room).
    // Re-pinned for GH-884 (5 Nov 2026): mbt_lavi gained hull.aps.reserve, so a room that registers the KDF roster turns apsStockLive on and folds its marker word and two columns; with that fold disabled the old values read back (watched). Was 4158212441 (beit helper), 1075203618 (beit room), 682632360 (tel, both).
    expect(pinWindow('beit_sahwan_outskirts', 'helper').hash).toBe(918580220);
    // beit's room pin re-pinned 24 Oct 2026 for its seat 1 at (40,23) (GH-561). Was 3227696674.
    // GH-1896: a room (annihilation) switches the aircraft-only end rule on and hash() folds it; the helper world never calls `setAirOnlyRule`, so only the room's pins moved. Was 981645109 (beit) and 3872557148 (tel, which equalled the helper's).
    expect(pinWindow('beit_sahwan_outskirts', 'room').hash).toBe(1503236578);
    // tel_marum re-pinned 2026-10-22 for its versus seat 0 at (24,46). Was 1260439781.
    // Re-pinned 24 Oct 2026 for its seat 0 at (27,45) (GH-774). Was 280818962.
    // tel_marum re-pinned for its seat 1 at (29,17) (GH-421 Stage 2 rebalance): the spawn moved. Was 52130380.
    // Was 2541694446 (helper and room) before GH-1360 S1 (placeOnOpen refuses occupied tiles; tel_marum spawn moved).
    // Re-pinned for GH-1360 S4: each end stands in the assembly layout, and the ROOM also keeps its camps and win-mode grounds clear, so tel_marum's helper (1645840476)
    // and room (1799587932) differ; beit's helper is 918580220 (was 3497186305), its room 981645109 (was 701662394). The spawn moved and nothing else.
    // Re-pinned again in the review of PR 1893: `spawnCamps` now keeps the room's reserved ground clear (`roomReserved`) as the room does, and the layout no longer writes the
    // sim's masks, so the helper and the room spawn the same bodies and read the SAME hash. Were helper 1645840476, room 1799587932.
    expect(pinWindow('tel_marum', 'helper').hash).toBe(3872557148);
    expect(pinWindow('tel_marum', 'room').hash).toBe(3967566699);
    for (const map of ['beit_sahwan_outskirts', 'tel_marum'] as const) {
      for (const how of ['helper', 'room'] as const) expect(pinWindow(map, how).activity.ticks).toEqual([0, 0]);
    }
  });
  it('plays the versus probe\'s own game, camp A as side 0', { timeout: FULL_GAMES_TIMEOUT_MS }, () => {
    for (const n of [0, 2]) {
      const p = play('milh_flats', ['kdf', 'kdf'], seedOf(n));
      // The room's table, as `play` reads it (`humanHeldOf('room')`): without it the camps
      // game is the single-player one, whose side 1 breaches walls, and the two only agreed
      // while no unit happened to reach a wall. Seed 2 does under 3-deep vehicle ranks
      // (GH-421): 2460 ticks by `play`, 2120 by the single-player table.
      const c = playCamps('milh_flats', ['kdf', 'kdf'], seedOf(n), 'normal', { humanHeld: [true, true] });
      expect({ winner: c.winnerCamp, by: c.by, ticks: c.ticks }).toEqual(p);
    }
  });
});

describe('the counter', () => {
  it('side 0 shelling a held building is not a breach; side 1 cutting walls on its way is (B1, B2)', { timeout: FULL_GAMES_TIMEOUT_MS }, () => {
    const g = garrisonControl();
    expect(g.ticks[0]).toBe(0); // B1: counting garrisonable structures too reads > 0 here
    expect(g.structureFire[0]).toBeGreaterThan(0); // the control engaged at all
    expect(g.ticks[1]).toBeGreaterThan(0); // B2: a counter that sees no breach reads 0 here
    expect(g.breachHp[1]).toBeGreaterThan(0);
  });
  it('in a game on the single-player seat table, side 0 reads 0 in both arms on milh_flats', { timeout: FULL_GAMES_TIMEOUT_MS }, () => {
    // GH-2031: seeds 1 and 2, not 0 and 2. On this single-player seat table a marching squad may shoot a wall for a second when its route passes one, and where it does depends on the
    // start front: with milh_flats' authored north/south fronts seed 0 reads 24 unit-ticks (one inf_squad, side 1), and on dev seed 3 reads 56 and 201. Seeds 1 and 2 read 0 on both builds.
    // GH-2962 / GH-2990: this test claimed 0 for side 1 as well (GH-1907: side 1 used to breach here, from units nobody had ordered), and held it by picking seeds on which no side-1
    // unit happened to stand by a wall. That is not this table's rule: a seat nobody holds cuts a wall in reach once it stands at its attack-move goal with no target, as dev does (the
    // reads above). With vehicles that hold off and drive round, seed 2 is another game (annihilation at tick 3000 where it ran to the cap), and in its last 10 ticks one side-1 Eitan at
    // its goal, a tile and a half from a wall, cuts it once its target is dead: 10 unit-ticks; the hold-off did not put it there. So the seeds stay and the side-1 claim moves to where the
    // rule under test lives: a versus room, under the room's table, below. GH-1907's own guards are the sim's (breach.test.ts and the idle-wall world).
    for (const n of [1, 2]) for (const arm of ['normal', 'swapped'] as const) {
      const g = playCamps('milh_flats', ['kdf', 'kdf'], seedOf(n), arm);
      expect(g.activity.ticks[0]).toBe(0);
    }
    // The counter itself is still seen to count: the constructed case above reads side 1's cut wall (B1, B2).
  });
});

describe('the room table', () => {
  it("N2: under the room's table ([true, true]) neither side breaches on milh_flats, in either arm, on six seeds, one of which breaches on the single-player table", { timeout: FULL_GAMES_TIMEOUT_MS }, () => {
    // GH-2962 / GH-2990: seeds 0 to 5 (were 0 and 2), and the claim for side 1 that the single-player test above used to make. All 12 games read [0, 0], and so do the same 12 on dev's
    // movement. The control is the last line: on seed 2 the single-player table reads 10 side-1 unit-ticks (see above), so the room's 0 on that seed is the table's doing and not a wall
    // nobody came near. GH-3507 (faster missiles): that control now reads both arms, as the room's games do. In the normal arm none of the six breaches any more; in the swapped one
    // seed 3 does (65 side-1 unit-ticks), where the room reads 0. Seen red with `humanHeld` not handed on to the world in `playCamps` (the room games then are the single-player ones: [0, 10] on seed 2).
    const seeds = [0, 1, 2, 3, 4, 5];
    for (const n of seeds) for (const arm of ['normal', 'swapped'] as const) {
      const g = playCamps('milh_flats', ['kdf', 'kdf'], seedOf(n), arm, { humanHeld: [true, true] });
      expect(g.activity.ticks).toEqual([0, 0]);
    }
    const single = seeds.flatMap((n) => (['normal', 'swapped'] as const).map((arm) => playCamps('milh_flats', ['kdf', 'kdf'], seedOf(n), arm).activity.ticks[1]));
    expect(single.some((t) => t > 0)).toBe(true);
  });
});

describe('the swap', () => {
  it("normal arm IS the shipped versusSpawns, for every pairing the probe plays on every fair map", () => {
    let pairings = 0;
    for (const map of VERSUS_FAIR_MAPS as readonly MapId[]) {
      for (const fac of pairingsOn(map)) {
        pairings++;
        const shipped = world(map, seedOf(0));
        const bySide = versusSpawns(shipped.sim, shipped.typeOf, versusAnchors(shipped.map), fac, undefined, [undefined, undefined], roomReserved(shipped.map, fac)).bySide;
        const mine = world(map, seedOf(0));
        const camps = spawnCamps(mine.sim, mine.typeOf, versusAnchors(mine.map), fac, 'normal', roomReserved(mine.map, fac));
        expect(camps).toEqual(bySide);
        expect(mine.sim.entityCount).toBe(shipped.sim.entityCount);
        const read = (sim: typeof mine.sim) => Array.from({ length: sim.entityCount }, (_, i) => [
          sim.unitTypes[sim.state.typeIdx[i]].id, sim.state.side[i], sim.state.posX[i], sim.state.posY[i], sim.state.facing[i],
        ]);
        expect(read(mine.sim)).toEqual(read(shipped.sim));
      }
    }
    expect(pairings).toBe(14); // 8 mirrors (rujm_sawda from GH-913 L8, wadi_tarfan_l and milh_flats_l from GH-920 B7, long_crest from GH-2003) + 3 faction maps x 2 orders: the loop ran (was 12 before milh_flats_l, 9 before the large Wadi)
  });
  it('moves only the side labels: same tiles, same ids, camp A first', () => {
    const tiles = (arm: 'normal' | 'swapped') => {
      const { sim, typeOf, map } = world('milh_flats', seedOf(0));
      const camps = spawnCamps(sim, typeOf, versusAnchors(map), ['kdf', 'sarim'], arm, roomReserved(map, ['kdf', 'sarim']));
      return { camps, at: camps.flat().map((i) => [sim.state.posX[i], sim.state.posY[i], sim.state.facing[i]]), side: camps.map((c) => c.map((i) => sim.state.side[i])) };
    };
    const a = tiles('normal');
    const b = tiles('swapped');
    expect(b.camps).toEqual(a.camps);
    expect(b.at).toEqual(a.at);
    expect(a.side[0].every((s) => s === 0) && a.side[1].every((s) => s === 1)).toBe(true);
    expect(b.side[0].every((s) => s === 1) && b.side[1].every((s) => s === 0)).toBe(true);
  });
  it('a map with no wall reads the same game in both arms, camp for camp (B3)', { timeout: FULL_GAMES_TIMEOUT_MS }, () => {
    for (const n of [0, 1, 3]) {
      const nrm = playCamps('tel_marum', ['kdf', 'kdf'], seedOf(n), 'normal');
      const swp = playCamps('tel_marum', ['kdf', 'kdf'], seedOf(n), 'swapped');
      expect(sameGame(nrm, swp)).toBe(true);
    }
  });
});

describe('the sign test', () => {
  it('is the exact two-sided binomial at 1/2', () => {
    expect(signTestP(0, 0)).toBe(1);
    expect(signTestP(5, 10)).toBe(1);
    expect(signTestP(0, 5)).toBeCloseTo(2 / 32, 12);
    expect(signTestP(1, 10)).toBeCloseTo((2 * 11) / 1024, 12);
    expect(signTestP(9, 10)).toBeCloseTo((2 * 11) / 1024, 12);
    expect(signTestP(2, 20)).toBeCloseTo((2 * (1 + 20 + 190)) / 2 ** 20, 12);
  });

  it('stays a probability past n = 1023, where 2 ** n overflows a double', () => {
    for (const n of [1023, 1024, 1030, 3000]) {
      expect(signTestP(Math.floor(n / 2), n)).toBe(1);
      const lopsided = signTestP(Math.floor(n / 2) - 200, n);
      expect(Number.isFinite(lopsided)).toBe(true);
      expect(lopsided).toBeGreaterThanOrEqual(0);
      expect(lopsided).toBeLessThan(1e-6);
    }
    expect(signTestP(0, 1100)).toBe(0); // 2 * 2^-1100 underflows to 0, not NaN
  });
});

describe('effectOf', () => {
  // Hand-built pairs, literal expectations: the verdict's direction and the swap control.
  const cg = (winnerCamp: 0 | 1 | null, value: [number, number], ticks = 100, breach: [number, number] = [0, 0]): CampGame => {
    const activity = emptyActivity();
    activity.ticks = breach;
    return { winnerCamp, by: 'annihilation', ticks, value, activity };
  };
  it('counts better/worse, margin up/down, identical and unexplained', () => {
    const e = effectOf([
      // B wins carrying the rule, loses without it: better; margin 200 vs -200: up.
      [cg(1, [100, 300], 100, [0, 5]), cg(0, [300, 100])],
      // B loses carrying it, wins without: worse; margin -200 vs 200: down.
      [cg(0, [300, 100]), cg(1, [100, 300], 100, [0, 3])],
      // A draw carrying it against a loss without: better; margins level: neither.
      [cg(null, [200, 200], 100, [0, 1]), cg(0, [200, 200])],
      // The same game in both arms, nobody breached: identical, not unexplained.
      [cg(1, [100, 150]), cg(1, [100, 150])],
      // Different games, nobody breached in either arm: unexplained; margin 50 vs 20: up.
      [cg(1, [100, 150], 100), cg(1, [100, 120], 140)],
    ]);
    expect(e.n).toBe(5);
    expect(e.better).toBe(2);
    expect(e.worse).toBe(1);
    expect(e.marginUp).toBe(2);
    expect(e.marginDown).toBe(1);
    expect(e.identical).toBe(1);
    expect(e.unexplained).toBe(1);
    expect(e.bWinsNormal).toBe(3);
    expect(e.drawsNormal).toBe(1);
    expect(e.bWinsSwapped).toBe(3);
    expect(e.p).toBeCloseTo(1, 12); // 2 of 3
    expect(e.meanMarginNormal).toBeCloseTo((200 - 200 + 0 + 50 + 50) / 5, 9);
    expect(e.meanMarginSwapped).toBeCloseTo((-200 + 200 + 0 + 50 + 20) / 5, 9);
  });
});
