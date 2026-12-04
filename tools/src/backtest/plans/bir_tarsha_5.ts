import type { Plan } from '../playtest-run';
import { M, foesIn } from './bir_tarsha_util';

/**
 * V: the squads and the Lavi sweep east along the Fence Road ahead of the engineers (the two charge squads walk into them at the corral, the buried cells
 * and the digger crew fall on the way). The Yahalom teams take the routes west to east, each only once nothing hostile stands within 12 tiles of its mouth.
 * The Hummer and the medic fetch the person from the chamber and walk them to the refuge; the wide route is held back until the person is out
 * (or 300 s), because the mission ends the moment the last charge goes.
 */
export const bt5Plan: Plan = (sim, rt, ids, at) => {
  const yah = ids('yahalom_squad');
  const front = [...ids('inf_squad'), ...ids('mbt_lavi')];
  const shep = [...ids('recon_zikit'), ...ids('inf_medic_squad')];
  const live = (a: number[]) => a.filter((i) => sim.state.alive[i] === 1);
  let k = -1;
  let staged = false;
  let staging = -1;
  const chargers = (): number => { let n = 0; for (let i = 0; i < sim.entityCount; i++) if (sim.state.side[i] === 1 && sim.state.alive[i] === 1 && sim.unitTypes[sim.state.typeIdx[i]].id === 'charge_squad') n++; return n; };
  const mouth: [number, number][] = [[8, 27], [19, 25], [29, 27], [34, 24], [40, 26]];
  const civ = () => { for (let i = 0; i < sim.entityCount; i++) if (sim.state.alive[i] === 1 && sim.state.side[i] === 2) return i; return -1; };
  at(0, () => {
    sim.queueCommand({ kind: 'attackMove', ids: front, ...M(28.5, 23.5) });
    // GH-2029: the engineers stay on their start tile until the two charge squads have spent themselves (a vest on the one Yahalom team ends the mission: seed 10); they used to walk out to (10.5,22.5) at once.
    sim.queueCommand({ kind: 'move', ids: yah, ...M(4.5, 15.5) });
    sim.queueCommand({ kind: 'move', ids: shep, ...M(43.5, 24.5) });
  });
  // The sniper (idle at the corral all mission) takes the cell buried at (19.5,16.5), which lies four tiles from the second route's vent: the team sent there is shot dead by it once the squads and the
  // Lavi move on east (the hunter variants at 45 s, seed 27). From (11.5,18.5) it is eight tiles from the cell, inside its fifteen.
  at(4, () => sim.queueCommand({ kind: 'move', ids: live(ids('sniper_team')), ...M(11.5, 18.5) }));
  for (let s = 6; s < 120; s += 2) at(s, () => {
    const cell = foesIn(sim, [14, 12, 11, 9]).filter((i) => sim.unitTypes[sim.state.typeIdx[i]].id === 'militia_cell')[0];
    const gun = live(ids('sniper_team'));
    if (cell !== undefined && gun.some((i) => sim.canFocus(i, cell))) sim.queueCommand({ kind: 'attack', ids: gun, target: cell });
  });
  // The engineers: the next standing route, ordered once (a re-order restarts the charge clock).
  for (let s = 10; s < 600; s += 2) at(s, () => {
    let n = 0;
    while (n < 5 && sim.tnAlive[n] === 0) n++;
    if (n >= 5 || n === k) return;
    if (chargers() > 0) return;
    // Then they walk to the road below the first mouth before the charge is ordered: ordered from the north a team goes to the NEAREST tile of the route, the vent, in the sight of the cell
    // buried at (19.5,16.5), which shot the one team dead there (seed 10).
    if (!staged) {
      if (staging < 0) { staging = s; sim.queueCommand({ kind: 'move', ids: live(yah), ...M(10.5, 22.5) }); }
      const there = live(yah).every((i) => Math.hypot(Number(sim.state.posX[i]) / 65536 - 10.5, Number(sim.state.posY[i]) / 65536 - 22.5) < 3);
      if (!there && s - staging < 40) return;
      staged = true;
    }
    const [mx, my] = mouth[n];
    if (n === 4 && rt.objectiveStatus('walk_the_person_out') === 'active' && s < 300) return;
    if (n >= 2 && foesIn(sim, [mx - 12, my - 12, 24, 24]).length > 0) return;
    k = n;
    sim.queueCommand({ kind: 'chargeTunnel', ids: live(yah), tunnel: n });
  });
  // The squads press on to the east end once the third route is down.
  let east = false;
  for (let s = 10; s < 600; s += 5) at(s, () => {
    if (east || sim.tnAlive[2] === 1) return;
    east = true;
    sim.queueCommand({ kind: 'attackMove', ids: live(front), ...M(38.5, 23.5) });
  });
  // The shepherds: once beside the person (inside four tiles) they walk home to the refuge and the person follows.
  let home = false;
  for (let s = 2; s < 600; s += 2) at(s, () => {
    if (home) return;
    const c = civ();
    if (c < 0) return;
    const cx = Number(sim.state.posX[c]) / 65536;
    const cy = Number(sim.state.posY[c]) / 65536;
    const d = live(shep).map((i) => Math.hypot(Number(sim.state.posX[i]) / 65536 - cx, Number(sim.state.posY[i]) / 65536 - cy));
    if (d.length > 0 && Math.min(...d) < 3.5) {
      home = true;
      sim.queueCommand({ kind: 'move', ids: live(shep), ...M(7.5, 17.5) });
    }
  });
};
