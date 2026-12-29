// The surrender counter (GH-3266) on a world whose answer is known by construction. Nine enemy cells and one casualty, each blind
// (sight 1) and broken by a sourceless shock, ten tiles apart, so no captor reaches a second cell:
//   A  its captor walks to 1.5 tiles and stays: surrender at 2 tiles, then sent to the rear;
//   B  its captor walks to 1.5 tiles, takes him and walks away; the gunner shoots him: a prisoner lost;
//   C  no captor: rallies;
//   D  its captor stands 3 tiles off and never moves: surrender at the rally, still held at the end;
//   E  no captor, and under hostile fire all along: rallies;
//   F  exempt from surrender, a man 3 tiles off: rallies;
//   G  nobody of ours ever identifies him; the man 3 tiles off is blind: rallies;
//   H  only a soft wheeled vehicle 3 tiles off: rallies, no captor;
//   I  only a pinned man 3 tiles off: rallies, no captor;
//   J  a casualty (role `wounded`, as `wounded_sarim`), no captor: the sim routs and rallies him too, counted apart.
// D is broken only after B has been killed: Conduct starts at 100 and cannot pass it, so A's and B's surrenders pay
// nothing, B's death takes 5, and D's surrender is the one gain the sim can pay.
// (With surrender off nobody dies, so D breaks at tick 900 instead.)
// The literals below are counted from that list, not from the counter.
import { describe, expect, it } from 'vitest';
import { MissionRuntime, Sim, fx, type MissionJson } from '@lions/sim';
import { SW_CAPTOR, SW_CELL, SW_GUNNER } from '../../../packages/sim/src/runtime-surrender-world.test-helper';
import { SurrenderCounter, surrenderOff, type SurrenderCounts } from './surrender-count';

const ROWS = [4, 14, 24, 34, 44, 54, 64, 74, 84, 94];
const BLIND = { ...SW_CAPTOR, id: 'sw_blind', sensors: { optics: 1, sight_tiles: 1, signature: 0.6 } };
const BODY = { ...SW_CELL, id: 'sw_body', role: 'wounded', weapons: [], mobility: { speed_tiles_s: 0.12, wheeled: false } };
const JEEP = { ...BLIND, id: 'sw_jeep', mobility: { speed_tiles_s: 0.9, wheeled: true } };
const TICKS = 1600;

function mission(): MissionJson {
  return {
    id: 'surrender_count_world',
    map: { file: 'none' },
    ledger: { requires: [], produces: [] },
    objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 900 }],
    starting_force: [
      { unit: SW_CAPTOR.id, count: 1, at: [13, ROWS[0]] },
      { unit: SW_CAPTOR.id, count: 1, at: [13, ROWS[1]] },
      { unit: SW_CAPTOR.id, count: 1, at: [13, ROWS[3]] },
      { unit: SW_GUNNER.id, count: 1, at: [44, ROWS[1]] },
      { unit: SW_CAPTOR.id, count: 1, at: [13, ROWS[5]] },
      { unit: BLIND.id, count: 1, at: [13, ROWS[6]] },
      { unit: JEEP.id, count: 1, at: [13, ROWS[7]] },
      { unit: SW_CAPTOR.id, count: 1, at: [13, ROWS[8]] },
      // A casualty of ours, far from everything: killing it is not a second loss.
      { unit: BODY.id, count: 1, at: [40, 90] },
    ],
    enemy: { garrison: ROWS.map((y, i) => ({ unit: i === 9 ? BODY.id : SW_CELL.id, count: 1, at: [16, y] })) },
  };
}

function play(): SurrenderCounts {
  const sim = new Sim({ seed: 0x3266, width: 48, height: 100, capacity: 24 });
  const ids = new Map<string, number>();
  for (const t of [SW_CAPTOR, SW_GUNNER, SW_CELL, BLIND, JEEP, BODY]) ids.set(t.id, sim.addUnitType(t));
  const rt = new MissionRuntime(sim, mission(), {
    typeIdOf: (u) => ids.get(u) as number,
    markers: {},
    zones: {},
    surrender: true,
  });
  rt.start();
  const st = sim.state;
  const [capA, capB, , gunner, , , jeep, capI, ownBody, ...cells] = Array.from({ length: 19 }, (_, i) => i);
  const [a, b, , d, e, f, g] = cells;
  sim.exemptFromSurrender(f);
  const broke = new Set<number>();
  const counter = new SurrenderCounter();
  counter.observe(sim, [], []);
  for (let t = 0; t < TICKS; t++) {
    // I's captor is pinned from the first tick and kept so.
    if (st.suppression[capI] < fx.from(0.75)) sim.debugSuppress(capI, fx.from(0.1));
    // E is under fire: the column the quiet rule reads is written, since a shot that really hit him would kill him.
    (sim as unknown as { lastHostileTick: Int32Array; tickCount: number }).lastHostileTick[e] = (sim as unknown as { tickCount: number }).tickCount;
    for (const cell of cells) {
      if (st.alive[cell] !== 1) continue;
      if (cell !== g) sim.identifyTo(0, cell);
      if (st.routed[cell] === 1) broke.add(cell);
      if (!broke.has(cell) && (cell !== d || st.alive[b] === 0 || t > 900)) sim.debugSuppress(cell, fx.from(2));
    }
    for (const [captor, cell] of [[capA, a], [capB, b]]) {
      if (st.routed[cell] === 1 && st.moving[captor] === 0 && st.posX[captor] < fx.from(14.9)) {
        sim.queueCommand({ kind: 'move', ids: [captor], x: fx.from(15), y: st.posY[cell] });
      }
    }
    if (sim.isPrisoner(b) && st.alive[b] === 1) {
      if (st.moving[capB] === 0 && st.posX[capB] > fx.from(11)) sim.queueCommand({ kind: 'move', ids: [capB], x: fx.from(4), y: st.posY[b] });
      if (st.focusTarget[gunner] !== b) sim.queueCommand({ kind: 'attack', ids: [gunner], target: b });
    }
    // H's vehicle and I's man, long after they have played their parts: the two losses on our side.
    if (t === 1500) for (const id of [jeep, capI, ownBody]) sim.debugKill(id);
    const evs = sim.tick();
    counter.observe(sim, evs, rt.step(evs));
  }
  return counter.counts();
}

describe('the surrender counter (GH-3266)', () => {
  it('counts every fate in the constructed world', () => {
    expect(play()).toEqual({
      casualties: 1,
      casualtyRouts: 1,
      casualtyRallies: 1,
      enemyFoot: 9,
      routs: 9,
      rallies: 6,
      routDeaths: 0,
      routedAtEnd: 0,
      surrenderClose: 2,
      surrenderRally: 1,
      rear: 1,
      prisonersKilled: 1,
      prisonersHeldAtEnd: 1,
      // A soft ground unit of ours, the design's measure: A and B within 2; D, F, G, H and I at 3.
      within2: 2,
      within4: 7,
      // A man who could take him, the rule's measure: not H's vehicle, not I's pinned man.
      captor2: 2,
      captor4: 5,
      soft4Vehicles: 1,
      soft4Pinned: 1,
      soft4Indoors: 0,
      soft4Carried: 0,
      // Why the six rallies were not surrenders: E fired on; C, H, I nobody; G unidentified; F cannot.
      rallyUnderFire: 1,
      rallyNoCaptor: 3,
      rallyUnidentified: 1,
      rallyHeld: 1,
      rallyAllMet: 0,
      ourLosses: 2,
      conductTaken: 2,
      conductKilled: 5,
    });
  });

  it('with surrender switched off, the same world has no surrender and every broken cell rallies', () => {
    const restore = surrenderOff();
    try {
      // A, B and D are the three the rule would have taken, so here they rally with every condition met.
      expect(play()).toMatchObject({ casualtyRouts: 1, routs: 9, rallies: 9, surrenderClose: 0, surrenderRally: 0, rear: 0, prisonersKilled: 0, conductTaken: 0, conductKilled: 0, rallyAllMet: 3, rallyNoCaptor: 3, rallyUnderFire: 1, rallyUnidentified: 1, rallyHeld: 1 });
    } finally {
      restore();
    }
    expect(play().surrenderClose).toBe(2);
  });
});
