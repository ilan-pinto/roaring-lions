// The scripted winning plan for Khan Rafid IV, Second Floor (The Long Ground, town 3, the fourth mission). Side-effect free:
// exports a closure, runs nothing. `playtest.ts` runs it on the empty ledger beside the other Khan Rafid plans.
import { fx } from '@lions/sim';
import { maps } from '@lions/data/content';
import type { Plan } from '../playtest-run';

const M = (x: number, y: number) => ({ x: fx.from(x), y: fx.from(y) });

/** The three flagged zones, [x, y, w, h]: a strike billed by the tile it lands on (`houses_n`, `houses_w`, `houses_e`). */
const FLAGGED: readonly (readonly [number, number, number, number])[] = [
  [16, 3, 12, 4],
  [12, 7, 9, 13],
  [27, 7, 7, 12],
];

/**
 * KR IV. The two guards fire from the second floor and a man in a building cannot be shot at, so they can only be killed once
 * they have come down: the first shot at anything wakes them (`kr4_second_floor_comes_down`) and they walk out into the yard
 * and the lane. The people come out first, then the guards are drawn out and killed, so that the last primary to complete is
 * `take_out_the_guards` and the technical it brings in behind them (wave 2) arrives at a mission that is already won.
 *
 * 1. The people. A soldier on foot cannot get to the yard: the windows reach nine tiles, their fire pins whoever walks into it
 *    (two squads died four tiles short, in every seed tried). A jeep is immune to rifles (armour 10 against penetration 8), so the
 *    camp's first purchase, the jeep (317, affordable at 50 s), carries the breach team and the medics out to the lane with both
 *    seats full. A full carrier is boarded by nobody, so no person is ever left holding an order to climb into a hull that has
 *    been lost (the stranded-person latch, which this plan avoids and does not fix). From nine tiles out the two screen-layers
 *    aboard lay smoke on the lane (the house team's rocket is the only thing that kills a jeep) and the jeep runs to the one tile
 *    within four of both people. They break for the refuge on their own and walk the 33 tiles. The jeep goes straight home.
 * 2. A person who falls is carried out by the medic, and that counts (`counts_rescued`).
 * 3. The guards. With the people out, the jeep goes back up the lane under fresh smoke to draw the first shot, and stays: once
 *    they are down it is the best gun on the field against them (a pintle gun that rifles cannot answer), until they are dead,
 *    it is half gone, or 40 s have passed. One strike on the middle of the guards (Intel 250, landing outside the flagged houses
 *    and clear of every building) takes both when they stand within a tile of each other; where it cannot, the sniper takes them
 *    from a nest 11 to 13 tiles away, once the motorcyclists of the 150 s wave are dead, with the rifles beside him.
 */
export const kr4Plan: Plan = (sim, rt, ids, at) => {
  const squads = ids('inf_squad');
  const breach = ids('breach_team');
  const sniper = ids('sniper_team');
  const medic = ids('inf_medic_squad');
  const alive = (l: number[]) => l.filter((i) => sim.state.alive[i] === 1);
  const ID = (i: number) => sim.unitTypes[sim.state.typeIdx[i]].id;
  const X = (i: number) => Number(sim.state.posX[i]) / 65536;
  const Y = (i: number) => Number(sim.state.posY[i]) / 65536;
  const civs = (): number[] => {
    const out: number[] = [];
    for (let i = 0; i < sim.entityCount; i++) if (sim.state.side[i] === 2 && sim.state.alive[i] === 1) out.push(i);
    return out;
  };
  const jeeps = (): number[] => alive(ids('jeep_shoded'));
  const motos = (): number[] => {
    const out: number[] = [];
    for (let i = 0; i < sim.entityCount; i++) if (sim.state.side[i] === 1 && ID(i) === 'moto_rpg') out.push(i);
    return out;
  };
  // The block's two cells, found where the mission spawns them (before they walk into the building).
  const guards: number[] = [];
  for (let i = 0; i < sim.entityCount; i++)
    if (sim.state.side[i] === 1 && ID(i) === 'militia_cell' && Math.hypot(X(i) - 23.5, Y(i) - 7.5) <= 2) guards.push(i);
  const rows = (maps as unknown as Record<string, { rows: string[] }>).khan_rafid_4.rows;

  // The rifle squads and the sniper stand off the south end of the lane, out of the corner's reach (7 tiles) and the house's (6).
  const STAGE: [number, number] = [20.5, 27.5];
  at(0, () => {
    sim.queueCommand({ kind: 'move', ids: alive(squads), ...M(STAGE[0], STAGE[1]) });
    sim.queueCommand({ kind: 'move', ids: alive(sniper), ...M(STAGE[0] + 1.5, STAGE[1] + 2) });
    sim.queueCommand({ kind: 'move', ids: alive(breach), ...M(8, 40) });
    sim.queueCommand({ kind: 'move', ids: alive(medic), ...M(9, 40) });
  });

  let bought = false;
  let loaded = false;
  let phase = 0;
  let tGo = 0;
  let tOut = -1;
  let baited = false;
  let tBait = 0;
  let retreated = false;
  for (let s = 1; s < 700; s += 1)
    at(s, () => {
      if (!bought) bought = rt.requestBuild('jeep_shoded');
      const j = jeeps();
      if (!loaded && j.length > 0) {
        loaded = true;
        sim.queueCommand({ kind: 'load', ids: alive([...breach, ...medic]), carrier: j[0] });
      }
      if (phase === 0 && loaded && j.length > 0 && s >= 62 && alive([...breach, ...medic]).every((i) => sim.state.carriedBy[i] === j[0])) {
        phase = 1;
        sim.queueCommand({ kind: 'move', ids: j, ...M(22.5, 24.8) });
      }
      // Nine tiles out the two screen-layers aboard lay smoke on the lane in front of the house, and the jeep goes in.
      if (phase === 1 && j.length > 0 && Math.hypot(X(j[0]) - 22.5, Y(j[0]) - 24.8) < 1.5) {
        phase = 2;
        tGo = s;
        sim.queueCommand({ kind: 'smoke', ids: alive(breach), ...M(22.5, 17.2) });
        sim.queueCommand({ kind: 'smoke', ids: alive(medic), ...M(24.8, 16.4) });
        sim.queueCommand({ kind: 'move', ids: j, ...M(24.0, 14.9) });
      }
      // One pass: the moment both people are on their feet, or after 20 s, the jeep comes home.
      if (phase === 2 && j.length > 0) {
        const c = civs();
        const out = c.filter((i) => Math.hypot(X(i) - 23.5, Y(i) - 11.5) > 2.5 || sim.state.moving[i] === 1).length;
        if ((c.length > 0 && out >= c.length) || s - tGo > 20) {
          phase = 3;
          sim.queueCommand({ kind: 'move', ids: j, ...M(21, 33) });
        }
      }
      // A person who has fallen lies where he fell until the medic reaches him; the medic carries him out and that counts.
      if (s % 3 === 0) {
        for (const c of civs()) {
          if (sim.state.woundState[c] !== 0 && sim.state.carriedBy[c] < 0 && alive(medic).length > 0) sim.queueCommand({ kind: 'rescue', ids: alive(medic), target: c });
        }
      }
      if (tOut < 0 && rt.objectiveStatus('bring_both_out') === 'complete') tOut = s;
      if (tOut < 0 || rt.objectiveStatus('take_out_the_guards') === 'complete') return;

      // The people are out. The jeep goes back up the lane with its two screen-layers' smoke in front of it: the guards are still
      // upstairs and the jeep draws the first shot (a man in the block cannot be shot at), and once they are down it is the best
      // gun on the field against them, with a pintle gun that rifles cannot answer. It stays until they are dead, or it is half
      // gone, or 40 s have passed.
      if (s - tOut >= 3 && !baited && j.length > 0) {
        baited = true;
        tBait = s;
        sim.queueCommand({ kind: 'smoke', ids: alive(breach), ...M(22.8, 17.8) });
        sim.queueCommand({ kind: 'smoke', ids: alive(medic), ...M(24.8, 17.0) });
        sim.queueCommand({ kind: 'move', ids: j, ...M(24.6, 17.8) });
      } else if (s - tOut >= 3 && !baited && alive(guards).some((i) => Y(i) < 11)) {
        baited = true;
        tBait = s;
        sim.queueCommand({ kind: 'move', ids: alive(breach), ...M(23.8, 16.2) });
      }
      if (baited && !retreated && j.length > 0 && (Number(sim.state.hp[j[0]]) / 65536 < 260 || s - tBait > 40)) {
        retreated = true;
        sim.queueCommand({ kind: 'move', ids: j, ...M(21, 33) });
      }

      // One strike on the middle of the guards who came down: a man at one tile from the impact takes 300 of the 600, a man at half a
      // tile 450, and a guard has 360. The runtime bills a strike by the tile it lands on (a flagged zone costs 5) and a building by
      // whether it falls (a house 6, a shed 2), so the aim tile stays out of the flagged zones and 2.4 tiles clear of every building.
      if (s - tOut >= 6 && s % 4 === 0 && rt.canSupport('air_strike')) {
        const g = alive(guards);
        if (g.length > 0) {
          let lead = g[0];
          let most = -1;
          for (const a of g) {
            const n = g.filter((b) => Math.hypot(X(a) - X(b), Y(a) - Y(b)) <= 1.2).length;
            if (n > most) {
              most = n;
              lead = a;
            }
          }
          const mates = g.filter((b) => Math.hypot(X(lead) - X(b), Y(lead) - Y(b)) <= 1.2);
          const ax = mates.reduce((sum, b) => sum + X(b), 0) / mates.length;
          const ay = mates.reduce((sum, b) => sum + Y(b), 0) / mates.length;
          // The impact scatters 0.3 of a tile: keep the aim 0.6 clear of every flagged rectangle, not just outside it.
          const flagged = FLAGGED.some(([zx, zy, zw, zh]) => ax >= zx - 0.6 && ax < zx + zw + 0.6 && ay >= zy - 0.6 && ay < zy + zh + 0.6);
          let nearBuilding = false;
          for (let ty = Math.floor(ay) - 3; ty <= Math.floor(ay) + 3; ty++)
            for (let tx = Math.floor(ax) - 3; tx <= Math.floor(ax) + 3; tx++) {
              const ch = rows[ty]?.[tx];
              if ((ch === 'h' || ch === 's' || ch === 'a' || ch === 'w') && Math.hypot(tx + 0.5 - ax, ty + 0.5 - ay) <= 2.4) nearBuilding = true;
            }
          if (!flagged && !nearBuilding) rt.requestSupport('air_strike', fx.from(ax), fx.from(ay));
        }
      }

      // The guards that are left (the strike takes both only when they stand within a tile of each other): the sniper takes them
      // from a nest 11 to 13 tiles from the nearer one, out of the house team's reach, the east cell's, the enemy mortar's and the
      // minder's, with the rifles beside him. Not while a motorcyclist is alive: the 150 s wave (135 s at Harder) carries a rocket
      // that one-shots a sniper, and the squads are the ones to meet it.
      if (s % 5 === 0 && !alive(motos()).length) {
        const g = alive(guards);
        const sn = alive(sniper);
        if (g.length > 0 && sn.length > 0) {
          const me = sn[0];
          const t = g.reduce((a2, b2) => (Math.hypot(X(b2) - X(me), Y(b2) - Y(me)) < Math.hypot(X(a2) - X(me), Y(a2) - Y(me)) ? b2 : a2));
          const d = Math.hypot(X(t) - X(me), Y(t) - Y(me));
          const danger: [number, number, number][] = [
            [20.2, 18.2, 7.2],
            [28, 8, 10.5],
            [34.5, 5.5, 17],
            [25, 13, 8.5],
          ];
          if (d > 13.2 || d < 8) {
            let best: [number, number] | null = null;
            let bestD = Infinity;
            for (let nx = 14; nx <= 34; nx += 0.5)
              for (let ny = 14; ny <= 34; ny += 0.5) {
                const dt = Math.hypot(nx - X(t), ny - Y(t));
                if (dt < 11 || dt > 13) continue;
                if (danger.some(([cx, cy, r]) => Math.hypot(nx - cx, ny - cy) < r)) continue;
                const dm = Math.hypot(nx - X(me), ny - Y(me));
                if (dm < bestD) {
                  bestD = dm;
                  best = [nx, ny];
                }
              }
            if (best !== null) {
              sim.queueCommand({ kind: 'move', ids: sn, ...M(best[0], best[1]) });
              sim.queueCommand({ kind: 'move', ids: alive(squads), ...M(best[0] + 1.5, best[1] + 1) });
            }
          } else {
            sim.queueCommand({ kind: 'attack', ids: sn, target: t });
          }
        }
      }
    });
};
