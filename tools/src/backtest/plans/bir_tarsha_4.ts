/**
 * IV: The Blade Line. The blades are the escort and the works are the job, so the plan keeps them out of the one thing that can hurt them
 * (missile teams: militia rifles do not mark a D9's plate) until it is dead, then lets them level the belt order by order.
 *  1. At once every vehicle leaves the lee missile teams' sight and the hamlet's line of fire (a gun round that misses a team at the lee's edge
 *     lands in the flagged houses, and a D9 halted beside a house levels it), and the weak teams keep out of the firing positions' seven tiles.
 *     The squads and the sniper (rifle-calibre fire costs the hamlet nothing) hunt the two lee teams.
 *  2. Lee teams down: the Lavi, the Namers and the sniper advance along the Fence Road in bounds, each taking the first barrier target the sim
 *     lets it focus; the sniper never stands within nine tiles of a garrison. The last missile team stands behind the T-wall and is seen
 *     only through the one-tile boulder gap: both tanks park on that line, at two slots off each other's approach, and fire by themselves.
 *  3. The blades take the nearest unclaimed work with an explicit `demolish` each (berms included; a garrison inside a firing position dies
 *     with it), at most to x 26 while the barrier lives and to x 33 while only the team behind the wall does.
 *  4. The Yahalom teams hold one route each, west and centre first, the east one once the barrier this side of the wall is down. A team walks
 *     clear of every open vent, is ordered to charge only from the road below the mouth, and is ordered again if a rout broke the job off.
 *  5. When the belt is level the blades drive through the cut wall to the far gate.
 *  The camp buys with what it has (a squad at once, a mortar team when the income allows); they stay at the camp, and the purse is spent rather than banked
 *  (`BANKING_OVER_30_MAX` in playtest.ts counts a plan that ends holding most of its logistics).
 */
import type { Plan } from '../playtest-run';
import { M, foesIn } from './bir_tarsha_util';

export const bt4Plan: Plan = (sim, rt, ids, at) => {
  const ID = (i: number) => sim.unitTypes[sim.state.typeIdx[i]].id;
  const live = (l: number[]) => l.filter((i) => sim.state.alive[i] === 1 && !ID(i).startsWith('wounded'));
  const px = (i: number) => Number(sim.state.posX[i]) / 65536;
  const py = (i: number) => Number(sim.state.posY[i]) / 65536;
  // A squad costs 292 of the 300 the camp starts with; the income that follows buys a mortar team (209) around two minutes in (the recon dog is not on the camp's menu). Both stay at the camp.
  let squadBought = false;
  for (let s = 5; s < 400; s += 5) at(s, () => { if (!squadBought) squadBought = rt.requestBuild('inf_squad'); else rt.requestBuild('mortar_team'); });
  const blades = ids('dozer_d9');
  const namers = ids('ifv_namer');
  const lavis = ids('mbt_lavi');
  const squads = ids('inf_squad');
  const yah = ids('yahalom_squad');
  const snip = ids('sniper_team');
  const S = sim.structures;
  const stType = (s: number) => sim.structureTypes[S.typeIdx[s]].id;
  const works: number[] = [];
  let last = new Map<number, number>();
  /** Each shooter takes the first target the sim lets it focus (re-ordered only when it changes). */
  const focus = (shooters: number[], targets: number[]): boolean => {
    let any = false;
    for (const sh of live(shooters)) {
      const t = targets.find((x) => sim.canFocus(sh, x));
      if (t === undefined) continue;
      any = true;
      if (last.get(sh) !== t) { last.set(sh, t); sim.queueCommand({ kind: 'attack', ids: [sh], target: t }); }
    }
    return any;
  };

  at(0, () => {
    for (let s = 0; s < sim.structureCount; s++) {
      const x = S.minX[s];
      const y = S.minY[s];
      if (x >= 10 && x < 37 && y >= 20 && y < 30 && stType(s) !== 'fence') works.push(s);
    }
    // The vehicles leave the lee missile teams' sight and the hamlet's line of fire (a gun round that misses them lands in the flagged houses) at once.
    sim.queueCommand({ kind: 'move', ids: [blades[0]], ...M(5.5, 21.5) });
    sim.queueCommand({ kind: 'move', ids: [blades[1]], ...M(5.5, 24.5) });
    sim.queueCommand({ kind: 'move', ids: [blades[2]], ...M(7.5, 22.5) });
    sim.queueCommand({ kind: 'move', ids: [blades[3]], ...M(7.5, 25.5) });
    sim.queueCommand({ kind: 'move', ids: [lavis[0]], ...M(4.5, 14) });
    sim.queueCommand({ kind: 'move', ids: [lavis[1]], ...M(10, 23) });
    sim.queueCommand({ kind: 'move', ids: [namers[0]], ...M(6.5, 19.5) });
    sim.queueCommand({ kind: 'move', ids: [namers[1]], ...M(9.5, 26.5) });
    sim.queueCommand({ kind: 'move', ids: [yah[0]], ...M(3.5, 21.5) });
    sim.queueCommand({ kind: 'move', ids: [yah[1]], ...M(3.5, 23.5) });
    sim.queueCommand({ kind: 'move', ids: ids('inf_medic_squad'), ...M(4.5, 24.5) });
    sim.queueCommand({ kind: 'move', ids: ids('mortar_team'), ...M(3.5, 26.5) });
    sim.queueCommand({ kind: 'move', ids: ids('ugv_recon_dog'), ...M(6.5, 16.5) });
    sim.queueCommand({ kind: 'attackMove', ids: squads, ...M(16.5, 14.5) });
  });

  const lee = () => foesIn(sim, [8, 2, 34, 17], ['atgm_cell']).filter((i) => ID(i) === 'atgm_cell');
  const barrier = () => foesIn(sim, [28, 16, 20, 16], ['rpg_team', 'atgm_cell']).filter((i) => ['rpg_team', 'atgm_cell'].includes(ID(i)));
  let leeDead = false;
  let through = false;
  let stageX = 20;
  const claimed = new Map<number, number>(); // blade -> structure
  const claimedAt = new Map<number, number>();
  const banned = new Map<string, number>();
  const mid = (st: number) => ({ x: (S.minX[st] + S.maxX[st] + 1) / 2, y: (S.minY[st] + S.maxY[st] + 1) / 2 });
  const dist2 = (i: number, st: number) => (px(i) - mid(st).x) ** 2 + (py(i) - mid(st).y) ** 2;
  // The shafts: [mouth x, mouth y, the road point below the mouth x, y], and each open vent's tile centre.
  const MOUTH = [[14, 24, 12.5, 25.5], [24, 25, 22.5, 26.5], [31, 26, 29.5, 27.5]] as const;
  const VENT = [[14.5, 15.5], [24.5, 17.5], [33.5, 16.5]] as const;
  // Where the Yahalom teams wait: on the west road, outside the west firing position's reach (seven tiles and one for the window).
  const YAH_HOLD = [[2.5, 20.5], [2.5, 22.5]] as const;
  const job = new Map<number, number>(); // team -> route
  /** True when the straight walk from `a` to `b` keeps 6.5 tiles from every vent whose route still stands. */
  const clearOfVents = (a: readonly number[], b: readonly number[]): boolean =>
    VENT.every(([vx, vy], k) => {
      if (sim.tnAlive[k] === 0) return true;
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len2 = dx * dx + dy * dy;
      const u = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((vx - a[0]) * dx + (vy - a[1]) * dy) / len2));
      return Math.hypot(a[0] + u * dx - vx, a[1] + u * dy - vy) >= 6.5;
    });
  // The two places a tank sees the team behind the wall from: both lie on the line from that team (39.5, 23.5) through the middle of the
  // boulder gap (36.5, 25.5). The road slot is 6.3 tiles from the team, the notch 10.1 (the gun reaches 12).
  const GAP_SLOTS = [[33.5, 27.5], [31, 29]] as const;
  const slotOf = new Map<number, number>(); // tank -> slot
  let gapCleared = false;
  // The sniper keeps nine tiles from any garrison (a cell in a firing position reaches seven) and only follows the line as the blades clear them.
  const sniperSpot = (x: number): number => {
    let sx = x;
    while (sx > 8 && foesIn(sim, [sx - 9, 19, 18, 12]).length > 0) sx -= 1;
    return sx;
  };

  for (let s = 1; s < 840; s += 1) at(s, () => {
    const lk = lee();
    if (!leeDead && s >= 3 && lk.length === 0) {
      leeDead = true;
      sim.queueCommand({ kind: 'move', ids: live(squads), ...M(8.5, 24.5) });
    }
    if (!leeDead) {
      // The squads and the sniper hunt the lee missile teams (rifles and the rifle-calibre round cost the hamlet nothing); a team that is out of sight is walked towards.
      // GH-2649: once the squads are all down with a lee team still standing, the Namers and the Lavis take up the hunt (a round that misses
      // costs the hamlet Conduct, but a lee team left standing keeps the line from ever moving: the mission then fails on `clear_works`). On
      // T3's Easier seed 3 the town's earlier missions bring two squads here, not four, and both fall by 80 s. Never fires on dev's 30
      // Standard or 8 Easier seeds.
      const heavy = live(squads).length === 0 ? [...namers, ...lavis] : [];
      const shooters = [...squads, ...heavy, ...snip];
      if (!focus(shooters, lk) && s % 3 === 0 && lk.length > 0) {
        const t = lk[0];
        sim.queueCommand({ kind: 'move', ids: live(shooters), ...M(Math.max(12.5, px(t) - 6), 14.5) });
        last = new Map();
      }
    }
    const bar = barrier();
    const eastK = bar.filter((i) => px(i) > 37);
    const westBar = bar.filter((i) => px(i) <= 37);
    if (leeDead) {
      const strike = [...lavis, ...namers, ...snip];
      // The barrier this side of the wall is taken under `attack` orders (an order walks its unit into reach). The team behind the wall is
      // NOT: no vehicle can drive to it, so an order would walk the armour into the wall and leave it there with no line (see the gap below).
      focus(strike, westBar);
      const anyTarget = live(strike).some((sh) => westBar.some((t) => sim.canFocus(sh, t)));
      if (!anyTarget && s % 3 === 0 && stageX < 29) stageX += 1;
      const gap = stageX >= 29 && westBar.length === 0;
      if (gap && eastK.length > 0) {
        // Only the missile team behind the wall is left, and it is seen through the one-tile boulder gap alone. Both tanks park ON the line
        // from that team through the gap, at two slots that are not on each other's approach: the road slot (the nearer tank drives to it
        // along the road) and the notch between the hescos and the south firing position (the other turns in off the road behind it).
        // GH-3293: the slots were (31, 28.5) and (30, 27.5), 1.4 tiles apart for two-tile hulls, and only the first has the line. Whenever
        // the second tank got to its slot first it stood on the first one's approach, the first ended its leg against it two tiles short,
        // and nothing ever saw the team (seeds 9 and 25): `clear_works` then failed on its clock.
        // With both tanks down a Namer takes the road slot (its gun reaches from there: 7.2 tiles of its 10).
        const pool = live(lavis).length > 0 ? live(lavis) : live(namers);
        for (const g of [...slotOf.keys()]) if (!pool.includes(g)) slotOf.delete(g);
        for (let k = 0; k < GAP_SLOTS.length; k++) {
          if ([...slotOf.values()].includes(k)) continue;
          const free = pool.filter((g) => !slotOf.has(g));
          if (free.length === 0) break;
          free.sort((a, b) => Math.hypot(px(a) - GAP_SLOTS[k][0], py(a) - GAP_SLOTS[k][1]) - Math.hypot(px(b) - GAP_SLOTS[k][0], py(b) - GAP_SLOTS[k][1]));
          slotOf.set(free[0], k);
        }
        for (const [g, k] of slotOf) {
          const [gx, gy] = GAP_SLOTS[k];
          const parked = sim.state.moving[g] === 0 && Math.hypot(px(g) - gx, py(g) - gy) <= 0.75;
          if (!parked && (sim.state.moving[g] === 0 || s % 3 === 0)) sim.queueCommand({ kind: 'move', ids: [g], ...M(gx, gy) });
        }
        if (s % 3 === 0) {
          // everything else keeps off both approaches: the Namers north of the road, the sniper south of it and west of the notch
          const rest = pool === live(lavis) ? live(namers) : [];
          sim.queueCommand({ kind: 'move', ids: rest.slice(0, 1), ...M(28, 25.5) });
          sim.queueCommand({ kind: 'move', ids: rest.slice(1), ...M(27, 24.5) });
          sim.queueCommand({ kind: 'move', ids: live(snip), ...M(sniperSpot(27.5), 28.5) });
          last = new Map();
        }
      } else if (gap) {
        // The wall team is down: the tank on the road slot stands where the blades must work next (the sandbags and the wall), so it goes
        // back to the bound it came from; the one in the notch is out of the way where it is.
        if (!gapCleared) {
          gapCleared = true;
          for (const [g, k] of slotOf) if (k === 0 && sim.state.alive[g] === 1) sim.queueCommand({ kind: 'move', ids: [g], ...M(29, 26.5) });
        }
      } else if (s % 3 === 0 && !anyTarget) {
        sim.queueCommand({ kind: 'move', ids: live(lavis).slice(0, 1), ...M(stageX, 26.5) });
        sim.queueCommand({ kind: 'move', ids: live(lavis).slice(1), ...M(stageX - 1, 25.5) });
        sim.queueCommand({ kind: 'move', ids: live(namers), ...M(stageX - 3, 26.5) });
        sim.queueCommand({ kind: 'move', ids: live(snip), ...M(sniperSpot(stageX - 6), 27.5) });
        last = new Map();
      }
      // The shafts. Each Yahalom team holds one route until it is down, then takes the next (west, centre, east; the east one only when the
      // barrier this side of the wall is down). A team ordered onto a route walks to the NEAREST tile of it and works there, so where it is
      // ordered FROM decides where it works: from the road below the mouth that tile is the mouth, eight to ten tiles from the vent; from
      // anywhere north of the works it is the middle of the route, inside the reach of the cell buried at the vent (rifles, 5.5 tiles),
      // which comes up the moment a team stands there.
      // GH-3293: so a team is ordered only once it STANDS at the road point below its mouth, it walks there clear of every vent that is
      // still open, and a team that stands idle without a charge under way is ordered again. Before, "at the mouth" was five tiles from
      // it: a team coming down from the north was ordered two tiles into the works, four from the centre vent, was shot off the route,
      // and then stood four tiles from the mouth for the rest of the mission with nothing to order it again (seeds 8 and 28:
      // `drop_shafts` lost; the east route waited behind the centre one).
      for (const [t, k] of [...job]) if (sim.state.alive[t] !== 1 || sim.tnAlive[k] === 0) job.delete(t);
      for (const t of live(yah)) {
        if (job.has(t)) continue;
        const next = [0, 1, 2].find((k) => sim.tnAlive[k] === 1 && ![...job.values()].includes(k));
        if (next !== undefined) job.set(t, next);
      }
      for (const [team, k] of job) {
        if (sim.tunnelChargeProgress(team) > 0) continue; // the charge is being set: nothing to add
        const [mx, my, sx, sy] = MOUTH[k];
        const idle = sim.state.moving[team] === 0;
        // nothing hostile within nine tiles of the mouth (a cell in a firing position reaches seven), and for the east mouth no barrier team
        const open = foesIn(sim, [mx - 9, 19, 18, 12]).length === 0 && (k !== 2 || westBar.length === 0);
        // Level with the mouth or on the road side of it, and within five tiles of it: from there the mouth is the nearest tile of the route.
        // (Not "at the road point": a parked hull can cover that, and a walk to a covered point ends where the team meets the hull. Nor a
        // quarter tile below the mouth: on Easier, seed 1, the hull stopped the team 0.2 below it, for the rest of the mission.)
        const byRoad = py(team) >= my && Math.hypot(px(team) - mx - 0.5, py(team) - my - 0.5) <= 5;
        if (open && byRoad) {
          if (idle) sim.queueCommand({ kind: 'chargeTunnel', ids: [team], tunnel: k });
          continue;
        }
        if (!idle && s % 10 !== 0) continue;
        // Not there yet: along the road as far as nothing hostile stands within nine tiles (the hold on the west road until then).
        let tx = sx;
        while (!open && tx > 4 && foesIn(sim, [tx - 7.5, 19, 18, 12]).length > 0) tx -= 1;
        const to = !open && tx <= 4 ? YAH_HOLD[yah.indexOf(team) % 2] : [tx, sy];
        // Straight there if that line keeps 6.5 tiles from every open vent; otherwise round by the west road, which does.
        const from = [px(team), py(team)];
        if (!clearOfVents(from, to)) sim.queueCommand({ kind: 'move', ids: [team], ...M(YAH_HOLD[0][0], Math.min(YAH_HOLD[0][1], py(team))) });
        sim.queueCommand({ kind: 'move', ids: [team], ...M(to[0], to[1]), append: !clearOfVents(from, to) });
      }
      // blades: nearest unclaimed work, gated by the barrier. A blade that has not brought its work down in 25 s is jammed (armour on its approach):
      // it drops that work for 40 s and takes another.
      // GH-3293: dropping a work now RELEASES it. The claim used to stay with the jammed blade when it had no other work to take, and its
      // 40 s were renewed every second it still held the claim: the last work on the belt then belonged for good to a blade that could
      // not reach it, with two idle blades standing beside it (seed 16 once the tanks park elsewhere: a sandbag wall, `clear_works` lost).
      for (const b of live(blades)) {
        const cur = claimed.get(b);
        if (cur !== undefined && S.alive[cur] === 1) {
          if (s - (claimedAt.get(b) ?? s) < 25) continue;
          banned.set(`${b}:${cur}`, s + 40);
          claimed.delete(b);
        }
        const limit = bar.length === 0 ? 99 : westBar.length === 0 && eastK.length > 0 ? 33 : 26;
        const cand = works.filter((w) => S.alive[w] === 1 && (banned.get(`${b}:${w}`) ?? 0) <= s && ![...claimed.entries()].some(([k, v]) => v === w && k !== b && sim.state.alive[k] === 1 && S.alive[v] === 1) && S.minX[w] <= limit);
        cand.sort((a, c) => dist2(b, a) - dist2(b, c));
        if (cand.length > 0) { claimed.set(b, cand[0]); claimedAt.set(b, s); sim.queueCommand({ kind: 'demolish', ids: [b], structure: cand[0] }); }
      }
    }
    if (leeDead && !through && works.every((w) => S.alive[w] === 0)) {
      through = true;
      live(blades).forEach((b, k) => sim.queueCommand({ kind: 'move', ids: [b], ...M(41.5 + 2 * (k % 2), 24.5 + 2 * ((k >> 1) % 2)) }));
    }
  });
};
