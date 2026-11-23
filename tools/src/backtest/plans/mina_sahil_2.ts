import type { Plan } from '../playtest-run';
import { M, typeOf, pos, foesIn, foesOf, makeFocus, dist } from './mina_sahil_util';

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
  for (let t = 5; t < 400; t += 5) at(t, () => { rt.requestBuild('inf_squad'); });
  const dbg = process.env.MS_DBG2 !== undefined;
  const fmt = (i: number) => `${typeOf(sim, i).slice(0, 5)}@${pos(sim, i).x.toFixed(0)},${pos(sim, i).y.toFixed(0)}`;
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
    focus(snip, foesIn(sim, [0, 0, 48, 48]).filter((t) => snip.some((sh) => dist(sim, sh, t) <= 14.9)));
    if (phS === 0 && s === 40) { phS = 1; sim.queueCommand({ kind: 'attackMove', ids: [s1, s2, s3], ...M(27, 35.5) }); }
    if (phS === 1 && s === 120) { phS = 2; sim.queueCommand({ kind: 'attackMove', ids: [s1, s2, s3], ...M(21, 36.5) }); }
    if (dbg && s % 40 === 0) console.log(`t=${s} ph${ph}${phS} foes ${foesIn(sim, [0, 0, 48, 48]).map(fmt).join(' ')} | mine ${[...squads, ...lavi].filter((i) => sim.state.alive[i] === 1).map(fmt).join(' ')}`);
  });
};
