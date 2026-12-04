import type { Plan } from '../playtest-run';
import { M, typeOf, pos, foesIn, foesOf, makeFocus, dist, live } from './mina_sahil_util';

/**
 * II: The City Edge. The north cluster (the missile team, the mortar, the two firing positions, the watch) is the Lavi's: its front is 700 and its active
 * protection takes a missile, so it walks west to the cluster while the rifles wait east of the junction (their sight is 8 and the missile team's reach
 * is 14). The three squads go south together to the barricade and the crowds, and the first of them takes the middle crowd across the Cut the moment
 * it is there; the sniper (sight 16) takes what the Lavi and the drone find in reach.
 */
export const ms2Plan: Plan = (sim, rt, ids, at) => {
  const squads = ids('inf_squad');
  const at_ = ids('at_team');
  const lavi = ids('mbt_lavi');
  const eitan = ids('apc_eitan');
  const snip = ids('sniper_team');
  const demo = ids('demo_squad');
  const medic = ids('inf_medic_squad');
  const drone = ids('recon_drone');
  const [s1, s2, s3] = squads;
  // The purse becomes squads that stay at the camp (a plan that banks most of it is counted by `BANKING_OVER_30_MAX`).
  // GH-2029: with the squads sent at once the win comes about 55 s sooner and a camp that only buys squads ends holding 48% of the purse
  // (`BANKING_OVER_30_MAX`): every third buy is a sniper team, which stays at the camp too (a missile team there lost seed 16).
  for (let t = 5; t < 400; t += 5) at(t, () => { rt.requestBuild(t % 15 === 0 ? 'sniper_team' : 'inf_squad'); });
  const dbg = process.env.MS_DBG2 !== undefined;
  const fmt = (i: number) => `#${i}${typeOf(sim, i).slice(0, 5)}@${pos(sim, i).x.toFixed(0)},${pos(sim, i).y.toFixed(0)}`;
  const focus = makeFocus(sim, new Map());
  const LPS: Record<string, number[][]> = { A: [[23, 26.5], [20, 27.5], [17.5, 26.5], [15, 26.5]], D: [[25.5, 23.5], [22.5, 26.5], [19.5, 26.5], [16.5, 26.5]], A2: [[26, 23.5], [26, 23.5], [26, 23.5], [26, 23.5]], B: [[24.5, 20.5], [20.5, 20.5], [17.5, 20.5], [15, 20.5]], C: [[24.5, 17.5], [21, 17.5], [18, 17.5], [15, 17.5]] };
  const LP = LPS[process.env.MS2_P ?? 'A'];
  at(0, () => {
    sim.queueCommand({ kind: 'move', ids: lavi, ...M(LP[0][0], LP[0][1]) });
    sim.queueCommand({ kind: 'move', ids: [...demo, ...medic], ...M(31, 25.5) });
    // the missile team's rounds are billed wherever they land in the south of the city: it stays out of reach of it
    sim.queueCommand({ kind: 'move', ids: at_, ...M(37, 20) });
    sim.queueCommand({ kind: 'move', ids: snip, ...M(36.5, 36) });
    // the drone is the Lavi's eye on the missile team (sight 16) from just outside its reach
    sim.queueCommand({ kind: 'move', ids: drone, ...M(31.5, 26) });
    sim.queueCommand({ kind: 'move', ids: [s1, s2, s3], ...M(31, 34.5) });
    sim.queueCommand({ kind: 'move', ids: eitan, ...M(34, 31) });
  });
  let ph = 0;
  let phS = 0;
  let lw = 0;
  const lastK = new Map<number, number>();
  let restrained = false;
  let gone = false;
  let back = false;
  let mortarDone = false;
  let hunting = false;
  const MX = 19;
  for (let s = 1; s < 700; s++) at(s, () => {
    const kornet = foesOf(sim, ['atgm_cell']);
    const north = foesIn(sim, [0, 0, 48, 29.5]);
    if (ph === 0 && s > 20 && kornet.length === 0) {
      ph = 1;
      if (dbg) console.log(`kornet down at ${s}`);
      sim.queueCommand({ kind: 'attackMove', ids: lavi, ...M(LP[1][0], LP[1][1]) });
      sim.queueCommand({ kind: 'attackMove', ids: [...demo, ...medic], ...M(26, 26.5) });
    }
    // a Kornet the Lavi cannot see: walk on west, a few tiles at a time, while it stands still
    if (ph === 0 && s > 40 && s % 20 === 0 && kornet.length > 0 && lavi.some((l) => sim.state.moving[l] === 0) && lw < 3) {
      lw++;
      sim.queueCommand({ kind: 'attackMove', ids: lavi, ...M(LP[lw + 0][0], LP[lw + 0][1]) });
    }
    // the north cluster gone, the Lavi leaves the south of the city to the rifles for a while (every round it fires there is billed), and goes in only if
    // the squads have not finished it by 200 s
    if (ph === 1 && !gone && north.filter((i) => ['atgm_cell', 'mortar_crew', 'militia_cell', 'rpg_team'].includes(typeOf(sim, i))).length === 0) { gone = true; sim.queueCommand({ kind: 'move', ids: lavi, ...M(30, 23.5) }); if (dbg) console.log(`lavi stands off at ${s}`); }
    if (gone && !back && s >= 200 && foesIn(sim, [0, 29.5, 48, 18]).length > 0) { back = true; sim.queueCommand({ kind: 'attackMove', ids: lavi, ...M(24, 33.5) }); if (dbg) console.log(`lavi goes south at ${s}`); }
    // the missile team first, by an explicit order, the moment the sim lets the Lavi focus it (an attack-move stops at the first firing position it meets)
    if (ph === 0 && s % 2 === 0) for (const k of kornet) for (const l of lavi) if (sim.state.alive[l] === 1 && sim.canFocus(l, k) && dist(sim, l, k) <= 11.5 && lastK.get(l) !== k) { lastK.set(l, k); sim.queueCommand({ kind: 'attack', ids: [l], target: k }); }
    // Conduct is the second score: below 76 the Lavi stands off for good and the rifles finish
    if (!restrained && rt.roeScore < 76) { restrained = true; gone = true; back = true; sim.queueCommand({ kind: 'move', ids: lavi, ...M(33, 24.5) }); if (dbg) console.log(`lavi restrained at ${s}`); }
    // GH-2029: the mortar in the open stays alive unless the Lavi's gun is on it, and it kills the squads at the barricade: the Lavi finishes it by an
    // explicit order, from the north side, and only then stands off
    if (restrained && !mortarDone && s % 2 === 0) {
      const m = foesOf(sim, ['mortar_crew']);
      if (m.length === 0) { mortarDone = true; sim.queueCommand({ kind: 'move', ids: [...lavi, ...drone], ...M(33, 24.5) }); if (dbg) console.log(`mortar down at ${s}`); }
      else if (!hunting) { hunting = true; sim.queueCommand({ kind: 'move', ids: lavi, ...M(MX, 23.5) }); sim.queueCommand({ kind: 'move', ids: drone, ...M(MX + 3, 23) }); }
      else focus(lavi, m);
    }
    focus(snip, foesIn(sim, [0, 0, 48, 48]).filter((t) => snip.some((sh) => dist(sim, sh, t) <= 14.9)));
    // GH-2029: the Lavi's gun now slews (30 degrees a second) and holds its shot for the swing, so the north cluster takes it longer and every extra round
    // it fires at the barricade is billed. The squads therefore go to the barricade at once (the edge watch springs on them, not on the Lavi's gun), and a
    // squad that has stopped short of the barricade is sent on at 170 s rather than waiting at (21, 36.5) for the second wave to come to it.
    if (phS === 0 && s === 1) { phS = 1; sim.queueCommand({ kind: 'attackMove', ids: [s1, s2, s3], ...M(25, 36) }); }
    if (phS === 1 && s === 120) { phS = 2; sim.queueCommand({ kind: 'attackMove', ids: [s1, s2, s3], ...M(21, 36.5) }); }
    if (phS === 2 && s === 170) { phS = 3; sim.queueCommand({ kind: 'attackMove', ids: [s1, s2, s3], ...M(19.5, 36.5) }); }
    // the squads that have stopped with the barricade behind them go on to whatever is left standing, nearest first, and then to the junction itself
    if (phS === 3 && s >= 200 && s % 10 === 0) {
      const sq = live(sim, [s1, s2, s3]);
      if (sq.length > 0 && sq.every((q) => sim.state.moving[q] === 0)) {
        const foes = foesIn(sim, [0, 0, 48, 48]).filter((f) => !['atgm_cell'].includes(typeOf(sim, f)));
        const cx = sq.reduce((a, q) => a + pos(sim, q).x, 0) / sq.length;
        const cy = sq.reduce((a, q) => a + pos(sim, q).y, 0) / sq.length;
        const d = (f: number) => Math.hypot(pos(sim, f).x - cx, pos(sim, f).y - cy);
        const near = foes.sort((a, b) => d(a) - d(b))[0];
        const to = near === undefined ? { x: 19, y: 29.5 } : pos(sim, near);
        sim.queueCommand({ kind: 'attackMove', ids: sq, ...M(to.x, to.y) });
        if (dbg) console.log(`squads on to ${to.x.toFixed(0)},${to.y.toFixed(0)} at ${s}`);
      }
    }
    if (dbg && s % 40 === 0) console.log(`t=${s} ph${ph}${phS} foes ${foesIn(sim, [0, 0, 48, 48]).map(fmt).join(' ')} | mine ${[...squads, ...lavi].filter((i) => sim.state.alive[i] === 1).map(fmt).join(' ')}`);
  });
};
