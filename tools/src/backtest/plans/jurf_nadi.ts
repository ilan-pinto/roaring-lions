// The scripted winning plans for Jurf Nadi (The Long Ground, Act IV town 1), one function per mission. Side-effect free: exports closures and constants, runs
// nothing. `playtest.ts` runs `JURF_NADI_PLANS` down the ledger chain.
import type { Plan } from '../playtest-run';
import { M, aliveOf, chain, dbgRows, foeAt, posOf, when } from './jurf_nadi_util';

/** I: two squads walk the east ground and shepherd both crowds in passing, the UGV runs the north pen, the zikit and the sniper read the cells from range. */
export const jn1Plan: Plan = (sim, rt, ids, at) => {
  const squads = ids('inf_squad');
  const medic = ids('inf_medic_squad');
  const ugv = ids('ugv_recon_dog');
  const sniper = ids('sniper_team');
  const zikit = ids('recon_zikit');
  const jeep = ids('jeep_shoded');
  const mv = (t: number, who: readonly number[], x: number, y: number): void => at(t, () => sim.queueCommand({ kind: 'move', ids: aliveOf(sim, who), ...M(x, y) }));
  const dead = (id: number): boolean => sim.state.alive[id] !== 1;
  let belts: number[] = [];
  at(0, () => {
    belts = [foeAt(sim, 'charge_squad', 31.5, 19.5), foeAt(sim, 'charge_squad', 20.5, 21.5), foeAt(sim, 'charge_squad', 19.5, 9.5)];
  });
  // The shepherds walk the east ground, eight tiles or more from the road belt.
  mv(0, [squads[0]], 37.5, 26.5);
  mv(0, [squads[1], ...medic], 43.0, 17.0);
  mv(22, [squads[1], ...medic], 38.5, 12.5);
  // The UGV runs the north pen by the east ground and the road's north end, out of every sight until it stands among the six. Each of the six is checked against the shepherd on its own, so it stays four seconds and goes back east; the takers see it, and the belts come for it.
  mv(0, ugv, 43.0, 17.0);
  mv(17, ugv, 35.0, 11.5);
  mv(24, ugv, 27.5, 4.5);
  mv(40, ugv, 36.5, 12.5);
  // The sniper takes the belts where they stand or where they gather: first the road belt from the east ground, then whatever is left from the road's east side, out of reach of the cells' sight.
  mv(0, sniper, 38.5, 22.5);
  mv(75, sniper, 36.5, 10.5);
  // GH-3293: the medic goes back to the east ground as the sniper comes up. A belt that has gathered in the north pen leaves a wounded man there, and
  // from (39.5, 12.5) the medic sets off to him on its own: two belts see it, and the sniper two tiles away is caught with it (top tier, seed 424242).
  mv(75, medic, 43.0, 17.0);
  when(at, 80, 400, () => belts.every(dead), () => sim.queueCommand({ kind: 'move', ids: aliveOf(sim, sniper), ...M(26.5, 10.5) }));
  mv(0, jeep, 41.5, 32.5);
  // The zikit reads the south and west of the quarter from outside the sight of anything in it: the patrol from the ring road, the south block's cell from the west edge, the west block's from the main lane's west end.
  mv(0, zikit, 31.5, 36.5);
  mv(50, zikit, 28.5, 40.5);
  mv(58, zikit, 0.5, 40.5);
  mv(100, zikit, 0.5, 28.5);
  mv(145, zikit, 6.5, 22.5);
  if (process.env.JN_DBG)
    for (const t of [10, 20, 30, 40, 60, 90, 120, 160, 200, 250, 300])
      at(t, () => console.log(`DBG t=${t} cells=${rt.objectiveStatus('find_the_cells')} out=${rt.objectiveStatus('residents_out')} north=${rt.objectiveStatus('the_north_families')} crew=${rt.objectiveStatus('find_the_crew')} ${dbgRows(sim, [0, 1])}`));
  
};
/** II: the sniper takes the marked belt and the two lane cells from the east along row 28, the camp buys rifle squads for the crossing, two squads and the medic walk the residents out from the square's north side (outside the muster yard), the Lavi and the missile team stand east of the crossing where their rounds land on the ring road and not in the quarter, and the engineers raise the outpost and the aid post as the purse allows. */
export const jn2Plan: Plan = (sim, rt, ids, at) => {
  const squads = ids('inf_squad');
  const medic = ids('inf_medic_squad');
  const demo = ids('demo_squad');
  const lavi = ids('mbt_lavi');
  const atTeam = ids('at_team');
  const mortar = ids('mortar_team');
  const sniper = ids('sniper_team');
  const shepherds = [...squads, ...medic];
  let belt = -1;
  let lanes: number[] = [];
  at(0, () => {
    belt = foeAt(sim, 'charge_squad', 31.5, 30.5);
    lanes = [foeAt(sim, 'militia_cell', 26.5, 28.5), foeAt(sim, 'militia_cell', 27.75, 28.5)];
    sim.queueCommand({ kind: 'move', ids: sniper, ...M(40.5, 28.5) });
    // The tube stays at the start line: its range is 18 and every round of it is billed where it lands.
    sim.queueCommand({ kind: 'move', ids: mortar, ...M(46.5, 41.5) });
    sim.queueCommand({ kind: 'move', ids: lavi, ...M(39.5, 37.5) });
    sim.queueCommand({ kind: 'move', ids: atTeam, ...M(39.5, 40.5) });
  });
  // The sniper's lane: from the east along row 28 it reaches the belt and the two cells of the lane without anything of ours entering the crossing.
  const clear = (): boolean => [belt, ...lanes].every((i) => i >= 0 && sim.state.alive[i] !== 1);
  const seen = new Set<number>(squads);
  let held = false;
  const take = (): void => {
    if (held) return;
    held = true;
    sim.queueCommand({ kind: 'move', ids: aliveOf(sim, sniper), ...M(36.5, 34.5) });
    sim.queueCommand({ kind: 'move', ids: aliveOf(sim, demo), ...M(34.5, 36.5) });
    sim.queueCommand({ kind: 'move', ids: aliveOf(sim, [...seen].filter((q) => !squads.includes(q))), ...M(31.5, 35.5) });
  };
  // Once the belt is down the sniper closes to eight tiles of the lane cells.
  when(at, 3, 100, () => belt >= 0 && sim.state.alive[belt] !== 1, () => sim.queueCommand({ kind: 'move', ids: aliveOf(sim, sniper), ...M(35.5, 28.5) }));
  when(at, 3, 100, clear, take);
  at(75, take);
  // The camp buys rifle squads for the crossing from the first second, then (the first time the purse allows) the outpost and the aid post, then squads again.
  let outpost = false;
  let aid = false;
  for (let s = 1; s < 500; s += 5)
    at(s, () => {
      const fresh: number[] = [];
      for (const q of ids('inf_squad')) if (!seen.has(q)) { seen.add(q); fresh.push(q); }
      if (fresh.length) sim.queueCommand({ kind: 'move', ids: fresh, ...(held ? M(31.5, 35.5) : M(38.5, 39.5)) });
      if (s < 60) rt.requestBuild('inf_squad');
      else if (!outpost) outpost = rt.requestConstruct('kdf_outpost', 33, 32, demo);
      else if (!aid) aid = rt.requestConstruct('kdf_aid_post', 35, 37, demo);
      else rt.requestBuild('inf_squad');
    });
  // Two squads and the medic walk the square's north side, outside the muster yard (its top edge is row 17), and stay out there: the Lavi and the gun do not want them in the crossing's fight.
  const go = (): void => {
    const square: [number, number][] = [[24.5, 13.5], [18.5, 14.5], [14.5, 14.5], [22.5, 14.5]];
    // GH-3293: sent at 100 s with a lane cell still alive, the shepherds do not walk up the order road past it. A cell hurt at the crossing
    // falls back to the lane's east houses, three to four tiles from that road (seed 1: to (27.6, 25.7)); it pins the first squad there, the
    // squad falls back and stands, and the walk, which goes on when its first squad reaches each point, never reaches the square. They go
    // north by the east ground instead, fourteen tiles from the lane, and come back the same way.
    const pts: [number, number][] = clear()
      ? [[30.5, 13.5], ...square, [30.5, 22.5], [36.5, 30.5]]
      : [[41.5, 14.5], [30.5, 13.5], ...square, [30.5, 13.5], [41.5, 14.5], [36.5, 30.5]];
    chain(sim, at, () => shepherds, pts, Math.ceil(Number(sim.tickCount) / 20), 500);
  };
  when(at, 3, 130, () => clear(), go);
  at(100, () => { if (!clear()) go(); });
  // Somebody of ours must stand in the zone for the hold to count: when nothing does, the shepherds and the camp's squads come back to it.
  const inZone = (i: number): boolean => {
    const p = posOf(sim, i);
    return p.x >= 27 && p.x < 35 && p.y >= 32 && p.y < 39;
  };
  // A man who is down holds nothing (GH-707), so he does not count: on seed 21 one lay in the zone from the first push on, and with
  // the crossing lost nobody was ever sent back to it (GH-3293). The shepherds are left to their walk until the residents are through: called
  // back in the middle of it, they never took it up again.
  for (let s = 120; s < 700; s += 5)
    at(s, () => {
      const mine: number[] = [];
      for (let i = 0; i < sim.entityCount; i++) if (sim.state.side[i] === 0 && sim.state.alive[i] === 1 && !sim.outOfFight(i) && !sim.unitTypes[sim.state.typeIdx[i]].isAir) mine.push(i);
      if (mine.some((i) => inZone(i) && sim.unitTypes[sim.state.typeIdx[i]].id !== 'jeep_shoded')) return;
      // The hull goes in with the rifles: nothing in the lane can hurt it, and its rounds on the ring road land outside the quarter.
      const walking = rt.objectiveStatus('residents_through') === 'active' ? shepherds : [];
      const back = aliveOf(sim, [...shepherds, ...seen, ...lavi]).filter((i) => !walking.includes(i));
      sim.queueCommand({ kind: 'move', ids: back, ...M(31.5, 35.5) });
    });
  if (process.env.JN_DBG)
    for (const t of [20, 40, 60, 90, 120, 140, 160, 180, 200, 220, 250, 300, 400, 500])
      at(t, () => console.log(`DBG2 t=${t} hold=${rt.objectiveStatus('hold_the_checkpoint')} through=${rt.objectiveStatus('residents_through')} orch=${rt.objectiveStatus('take_the_orchard_edge')} ${dbgRows(sim, [0, 1])} CIV ${dbgRows(sim, [2]).split(' ').filter((_, i) => i % 4 === 0).join(' ')}`));
};

/** III: the long road. The sniper takes the east door's belt from the road's east side and then the crew's charge squad from the road's north end; the force walks up the east ground and the order road's north end and west along the north lane (never within twelve tiles of an occupied lane house, so the Lavi's gun has nothing to answer), the Lavi takes the firing position from the lane, the engineers level the eight structures one order each, and the squads take the square once the workshop is down. */
export const jn3Plan: Plan = (sim, rt, ids, at) => {
  const squads = ids('inf_squad');
  const demo = ids('demo_squad');
  const lavi = ids('mbt_lavi');
  const sniper = ids('sniper_team');
  const feet = [...squads, ...ids('breach_team'), ...ids('inf_medic_squad'), ...ids('ugv_recon_dog')];
  let doorBelt = -1;
  let crewBelt = -1;
  let crew: number[] = [];
  at(0, () => {
    doorBelt = foeAt(sim, 'charge_squad', 24.5, 21.5);
    crewBelt = foeAt(sim, 'charge_squad', 18.5, 11.5);
    crew = [foeAt(sim, 'militia_cell', 16.5, 8.5), foeAt(sim, 'militia_cell', 17.8, 8.5)];
    sim.queueCommand({ kind: 'move', ids: sniper, ...M(35.5, 22.5) });
    sim.queueCommand({ kind: 'move', ids: [...feet, ...demo], ...M(41.5, 30.5) });
  });
  const dead = (i: number): boolean => i >= 0 && sim.state.alive[i] !== 1;
  const all = (): number[] => aliveOf(sim, [...feet, ...demo]);
  // The hull goes first, by the east ground, at once: a vest on it is a fifth of its hit points, and it is the only thing of ours that can start on the firing position's crew from the lane.
  chain(sim, at, () => lavi, [[41.5, 22.5], [41.5, 14.5], [34.5, 7.5], [28.5, 5.5], [17.5, 5.5]], 0, 400, 2.5);
  // The east door's belt is eleven tiles from the sniper's stand; once it is down the road north is clear for the rest. The column keeps to the east ground, out of reach of the occupied houses.
  when(at, 5, 300, () => dead(doorBelt), () => {
    sim.queueCommand({ kind: 'move', ids: aliveOf(sim, sniper), ...M(30.5, 10.5) });
    chain(sim, at, all, [[41.5, 14.5], [34.5, 7.5], [29.5, 5.5]], Math.ceil(Number(sim.tickCount) / 20), 400, 2.5);
  });
  // Latched: the hull has been in the lane once it has stood west of x 20.
  let inLane = false;
  const west = (): boolean => (inLane = inLane || posOf(sim, lavi[0]).x < 20);
  // The camp buys a mortar crew and a missile team for the crew's firing position, and rifles after them; each stands on the lane's east end, fourteen tiles from the garrison.
  const gunners = new Set<number>();
  const buys = ['mortar_team', 'at_team', 'inf_squad', 'inf_squad', 'inf_squad'];
  let nextBuy = 0;
  for (let s = 1; s < 400; s += 5)
    at(s, () => {
      // Nothing the camp builds goes north until both belts on the road are down: a belt that sees a new unit sends all three after it.
      if (dead(doorBelt) && dead(crewBelt))
        for (const u of ['mortar_team', 'at_team', 'inf_squad', 'inf_medic_squad']) for (const g of ids(u)) if (!gunners.has(g) && !squads.includes(g) && !feet.includes(g)) { gunners.add(g); chain(sim, at, () => [g], [[41.5, 14.5], [34.5, 7.5], [29.5, 6.5]], s, 400, 2.5); }
      if (nextBuy < buys.length && rt.requestBuild(buys[nextBuy])) nextBuy++;
    });
  // The Lavi's gun on the crew in the firing position: a named target, cell by cell.
  for (let s = 10; s < 400; s += 4)
    at(s, () => {
      if (!west()) return;
      const live = crew.filter((i) => !dead(i));
      if (live.length > 0) sim.queueCommand({ kind: 'attack', ids: aliveOf(sim, lavi), target: live[0] });
    });
  // The works, one order each: the engineers take the first two still standing, nearest the lane first, once the crew in the firing position is dead.
  const works: [number, number][] = [[16, 8], [19, 7], [21, 10], [13, 7], [19, 10], [20, 10], [13, 10], [14, 10]];
  // Smoke on the firing position the moment the hull is in the lane, and the engineers go for the firing position FIRST: the collapse takes the garrison with it.
  let smoked = false;
  const mineOf = new Map<number, number>();
  for (let s = 20; s < 500; s += 3)
    at(s, () => {
      if (!west()) return;
      if (!smoked) {
        smoked = true;
        sim.queueCommand({ kind: 'smoke', ids: aliveOf(sim, lavi), ...M(17.5, 8.5) });
        return;
      }
      if (!all().length) return;
      // The engineers wait with the rifles on the north lane's east end until they stand on it: a diagonal across the middle meets the south lane's rifles.
      if (aliveOf(sim, demo).some((d) => posOf(sim, d).y > 9 && posOf(sim, d).x > 31)) return;
      const standing = works.map(([x, y]) => sim.structureAt(x, y)).filter((st) => st >= 0);
      // One order each, and left alone while its structure stands: a new order every three seconds, with the list shifting as works fall, sends an engineer back to the start of its walk.
      const taken = new Set<number>();
      for (const d of aliveOf(sim, demo)) {
        const own = mineOf.get(d);
        if (own !== undefined && standing.includes(own)) taken.add(own);
      }
      for (const d of aliveOf(sim, demo)) {
        const own = mineOf.get(d);
        if (own !== undefined && standing.includes(own)) {
          // GH-3507: a squad that broke has lost its order, and once it rallies with none it levels the house it stands beside (six Conduct of the ten).
          if (sim.state.moving[d] === 0 && sim.state.demoTarget[d] !== own) sim.queueCommand({ kind: 'demolish', ids: [d], structure: own });
          continue;
        }
        const next = standing.find((st) => !taken.has(st));
        if (next === undefined) continue;
        taken.add(next);
        mineOf.set(d, next);
        sim.queueCommand({ kind: 'demolish', ids: [d], structure: next });
      }
    });
  // GH-3293: the mortar's work is the firing position and the yard. With the workshop down it goes back to the east ground: left on the lane's east end
  // at top tier it opens fire by itself on an occupied house of the main lane, and one round there is five Conduct of the ten (seed 424242).
  when(at, 20, 500, () => rt.objectiveStatus('bring_the_workshop_down') === 'complete', () => sim.queueCommand({ kind: 'move', ids: aliveOf(sim, ids('mortar_team')), ...M(41.5, 14.5) }));
  // The workshop down, the rifles take the square from the north. The hull stays where it is, on the north lane: the second push's two vests run at the nearest thing of ours they can see, and from (10,3) that is the hull, not the rifles in the square; from the lane its gun is out of reach of every occupied house.
  // Re-ordered every ten seconds, for the ones short of the square (the camp's squads arrive one by one, and a squad that stopped to fight does not always go on).
  for (let s = 20; s < 700; s += 10)
    at(s, () => {
      if (rt.objectiveStatus('bring_the_workshop_down') !== 'complete') return;
      const short = aliveOf(sim, [...squads, ...ids('inf_squad'), ...ids('breach_team'), ...ids('inf_medic_squad')]).filter((i) => Math.hypot(posOf(sim, i).x - 18.5, posOf(sim, i).y - 13.5) > 2.5);
      if (short.length > 0) sim.queueCommand({ kind: 'attackMove', ids: short, ...M(18.5, 13.5) });
    });
  if (process.env.JN_DBG)
    for (const t of [20, 40, 60, 90, 120, 140, 160, 180, 200, 220, 250, 300, 400])
      at(t, () => console.log(`DBG3 t=${t} sq=${rt.objectiveStatus('take_the_square')} wk=${rt.objectiveStatus('bring_the_workshop_down')} lane=${rt.objectiveStatus('keep_the_lane')} chief=${rt.objectiveStatus('the_charge_chief')} works=${works.map(([x, y]) => (sim.structureAt(x, y) >= 0 ? 1 : 0)).join('')} ${dbgRows(sim, [0, 1])}`));
};

/** IV: the engineers take the three south routes (d, e, c) from the start line with the rifles beside them, then the two hamlet routes (b, a) with the rifles in front; the hull and the sniper work the yard from the spoil field, the blade and the demolition squad level the sixteen structures one order each once the garrison is quiet. */
export const jn4Plan: Plan = (sim, rt, ids, at) => {
  const yah = ids('yahalom_squad');
  const squads = ids('inf_squad');
  const medic = ids('inf_medic_squad');
  const lavi = ids('mbt_lavi');
  const d9 = ids('dozer_d9');
  const demo = ids('demo_squad');
  const sniper = ids('sniper_team');
  const gone = (r: number): boolean => sim.tnAlive[r] === 0;
  const foeCount = (): string => {
    const n = new Map<string, number>();
    for (let i = 0; i < sim.entityCount; i++) if (sim.state.side[i] === 1 && sim.state.alive[i] === 1) n.set(sim.unitTypes[sim.state.typeIdx[i]].id, (n.get(sim.unitTypes[sim.state.typeIdx[i]].id) ?? 0) + 1);
    return [...n].map(([k, v]) => `${k.replace('militia_cell', 'cell').replace('charge_squad', 'chg')}${v}`).join(' ');
  };
  const charge = (who: number, r: number): void => void sim.queueCommand({ kind: 'chargeTunnel', ids: aliveOf(sim, [who]), tunnel: r });
  // The rifles: the three squads and the medic, and whatever squads the camp adds.
  const added = new Set<number>();
  const foot = (): number[] => aliveOf(sim, [...squads, ...medic, ...added]);
  // The drone is the route-finder: a route is charged only once it has been found, and a drone over the vent finds it from the air (it stays out of the yard's zone, which would wake the lee).
  const drone = ids('recon_drone');
  at(0, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(30.5, 28.5) }));
  when(at, 3, 330, () => gone(2), () => sim.queueCommand({ kind: 'move', ids: aliveOf(sim, drone), ...M(22.5, 13.5) }));
  when(at, 3, 330, () => gone(1), () => sim.queueCommand({ kind: 'move', ids: aliveOf(sim, drone), ...M(21.5, 7.5) }));
  // The camp buys two more engineer squads at once: the first pair is spent on the south routes, and the hamlet's two are the far end of the map.
  const spare = new Set<number>();
  let tubeBought = false;
  for (let s = 1; s < 300; s += 6)
    at(s, () => {
      if (!tubeBought && rt.requestBuild('mortar_team')) tubeBought = true;
      // GH-3507: with the rifles down to one squad the next buy is rifles, once two engineer squads stand: engineers sent to the vents alone are shot there.
      else if (aliveOf(sim, [...squads, ...added]).length < 2 && aliveOf(sim, [...yah, ...spare]).length >= 2) rt.requestBuild('inf_squad');
      else if (aliveOf(sim, [...yah, ...spare]).length < 3) rt.requestBuild('yahalom_squad');
      else if (aliveOf(sim, [...squads, ...added]).length < 5 && rt.requestBuild('inf_squad')) void 0;
      for (const q of ids('inf_medic_squad')) if (!medic.includes(q)) added.add(q);
      for (const q of ids('inf_squad')) if (!squads.includes(q) && !added.has(q)) { added.add(q); sim.queueCommand({ kind: 'attackMove', ids: [q], ...M(28.5, 31.5) }); }
      for (const y of ids('yahalom_squad')) if (!yah.includes(y) && !spare.has(y)) { spare.add(y); sim.queueCommand({ kind: 'move', ids: [y], ...M(26.5, 38.5) }); }
    });
  const engineers = (): number[] => aliveOf(sim, [...yah, ...spare]);
  // The south routes: d and e from the start line with the rifles beside them, c as soon as both are down.
  at(0, () => {
    charge(yah[0], 3);
    charge(yah[1], 4);
    sim.queueCommand({ kind: 'move', ids: aliveOf(sim, yah.slice(2)), ...M(28.5, 38.5) });
    sim.queueCommand({ kind: 'attackMove', ids: foot(), ...M(27.5, 37.5) });
    // The hull works the yard's south from the road's east side: the missile team and the tube are inside its reach there and nothing of the hamlet is.
    sim.queueCommand({ kind: 'move', ids: aliveOf(sim, lavi), ...M(32.5, 32.5) });
    sim.queueCommand({ kind: 'move', ids: aliveOf(sim, [...d9, ...demo]), ...M(26.5, 40.5) });
    sim.queueCommand({ kind: 'move', ids: aliveOf(sim, sniper), ...M(33.5, 37.5) });
  });
  // The rifles go ON the vent: standing over it is what brings the stock up, and they are the ones to meet it.
  let cAt = 1e9;
  // GH-3293: but not under the tube. The hull is what silences it (by 26 to 39 s), and the vent is inside its reach. When the missile team's
  // first round has stopped the hull or put its gun out (seeds 8 and 25: at 10 s, at (32.0, 33.3), 12.06 tiles from the tube with a
  // twelve-tile gun), the tube stands until the camp's own tube has it (64 to 70 s), and two squads standing on the vent from 45 s were cut
  // to 237 and 79 before an engineer came up. With the hull out, the rifles wait at the start line, out of the tube's reach, until it is down.
  const hullUp = (): boolean => aliveOf(sim, lavi).some((h) => sim.state.mobilityKilled[h] === 0 && sim.state.firepowerKilled[h] === 0);
  when(at, 3, 300, () => gone(3) && gone(4) && (hullUp() || quietAtC()), () => {
    cAt = Math.ceil(Number(sim.tickCount) / 20);
    sim.queueCommand({ kind: 'attackMove', ids: foot(), ...M(30.5, 27.5) });
  });
  // Route c: whoever of the engineers is alive (the camp's two arrive after the first pair's orders were given) is told again every twelve seconds until it is down.
  // The stock on each vent is a rifle cell buried under it: it surfaces on the first thing that comes near and shoots the engineers first, so the rifles take it down before any engineer is sent.
  const stock: Record<string, number> = {};
  at(0, () => {
    stock.c = foeAt(sim, 'militia_cell', 30.5, 26.5);
    stock.b = foeAt(sim, 'militia_cell', 21.5, 12.5);
    stock.a1 = foeAt(sim, 'militia_cell', 20.5, 6.5);
    stock.a2 = foeAt(sim, 'rpg_team', 20.5, 6.5);
  });
  const down = (...k: string[]): boolean => k.every((x) => stock[x] >= 0 && sim.state.alive[stock[x]] !== 1);
  for (let s = 10; s < 330; s += 12)
    at(s, () => {
      if (gone(3) && gone(4) && !gone(2) && ((down('c') && quietAtC()) || s >= cAt + 90)) for (const y of engineers()) charge(y, 2);
    });
  // The house cell at (29.5, 21.5) and the tube both reach the vent: the hull is ordered onto them from the road's end (outside the yard's zone) until they are down.
  let house = -1;
  let tubeId = -1;
  at(0, () => { house = foeAt(sim, 'militia_cell', 29.5, 21.5); tubeId = foeAt(sim, 'mortar_crew', 34.5, 21.5); });
  const quietAtC = (): boolean => [tubeId].every((i) => i < 0 || sim.state.alive[i] !== 1);
  // The camp's own tube answers theirs: it walks to the spoil field's east end and fires on the tube the drone has found.
  const ours = ids('mortar_team');
  const myTubes = new Set<number>();
  for (let s = 2; s < 200; s += 3)
    at(s, () => {
      for (const q of ids('mortar_team')) if (!ours.includes(q) && !myTubes.has(q)) { myTubes.add(q); sim.queueCommand({ kind: 'move', ids: [q], ...M(32.5, 34.5) }); }
      if (tubeId >= 0 && sim.state.alive[tubeId] === 1) for (const q of aliveOf(sim, [...myTubes])) sim.queueCommand({ kind: 'attack', ids: [q], target: tubeId });
    });
  let advanced = false;
  for (let s = 14; s < 120; s += 4)
    at(s, () => {
      if (!(gone(3) && gone(4)) || gone(2)) return;
      const tgt = [house, tubeId].find((i) => i >= 0 && sim.state.alive[i] === 1);
      if (tgt === undefined) return;
      if (!advanced) {
        advanced = true;
        sim.queueCommand({ kind: 'move', ids: aliveOf(sim, lavi), ...M(33.5, 27.5) });
        sim.queueCommand({ kind: 'move', ids: aliveOf(sim, sniper), ...M(34.5, 32.5) });
      } else {
        sim.queueCommand({ kind: 'attack', ids: aliveOf(sim, lavi), target: tgt });
        sim.queueCommand({ kind: 'attack', ids: aliveOf(sim, sniper), target: tgt });
      }
    });
  // The hamlet's two routes: the rifles go first to the vents' south side, the engineers walk to the vent itself (a charge ordered from afar goes to the nearest tile of the route, and finds nothing), and charge b, then a.
  let lee: number[] = [];
  at(0, () => { lee = [foeAt(sim, 'militia_cell', 19.5, 15.5), foeAt(sim, 'militia_cell', 20.75, 15.5)]; });
  let bAt = 1e9;
  let aAt = 1e9;
  when(at, 3, 330, () => gone(2), () => {
    bAt = Math.ceil(Number(sim.tickCount) / 20);
    sim.queueCommand({ kind: 'attackMove', ids: foot(), ...M(21.5, 13.5) });
    sim.queueCommand({ kind: 'move', ids: aliveOf(sim, sniper), ...M(27.5, 22.5) });
  });
  when(at, 3, 330, () => gone(1), () => {
    aAt = Math.ceil(Number(sim.tickCount) / 20);
    sim.queueCommand({ kind: 'attackMove', ids: foot(), ...M(20.5, 7.5) });
  });
  // The camp's squads are bought one at a time and sent to the spoil field's east end: every ten seconds the ones still short of the push are sent on after it.
  for (let s = 103; s < 340; s += 10)
    at(s, () => {
      if (!gone(2) || (gone(0) && gone(1))) return;
      const [gx, gy] = gone(1) ? [20.5, 7.5] : [21.5, 13.5];
      sim.queueCommand({ kind: 'attackMove', ids: aliveOf(sim, lavi), ...M(22.5, 20.5) });
      const late = foot().filter((i) => Math.hypot(posOf(sim, i).x - gx, posOf(sim, i).y - gy) > 7);
      if (late.length > 0) sim.queueCommand({ kind: 'attackMove', ids: late, ...M(gx, gy) });
    });
  // Every five seconds each engineer still alive (the camp's arrive one at a time) is walked to the vent of the next route and, once there, told to charge it.
  const vents: [number, number, number][] = [[1, 21.5, 14.5], [0, 21.5, 8.5]];
  for (let s = 20; s < 340; s += 5)
    at(s, () => {
      if (!gone(2)) return;
      const next = vents.find(([r]) => !gone(r));
      if (next === undefined) return;
      const [r, vx, vy] = next;
      const t0 = r === 1 ? bAt : aAt;
      const stockDown = r === 1 ? down('b') : down('a1', 'a2');
      if ((r === 1 && s < t0 + 110 && !lee.every((i) => sim.state.alive[i] !== 1)) || !(stockDown || s >= t0 + 50)) {
        // Not yet: the engineers wait behind the rifles, out of the house cell's reach. GH-3494: for the last route that is beside the vent they
        // have just brought down, on the hamlet's side. Sent back south they crossed the north wave (Harder, seed 8: all three squads lost).
        const [hx, hy] = r === 1 ? [25.5, 32.5] : [20.5, 15.5];
        for (const e of engineers()) if (Math.hypot(posOf(sim, e).x - hx, posOf(sim, e).y - hy) > 3) sim.queueCommand({ kind: 'move', ids: [e], ...M(hx, hy) });
        return;
      }
      for (const e of engineers()) {
        const p = posOf(sim, e);
        if (Math.hypot(p.x - vx, p.y - vy) > 3) sim.queueCommand({ kind: 'move', ids: [e], ...M(vx, vy) });
        // GH-3494: until the charge is being set. A squad driven off the vent loses the order, and told once it stood there until the clock ran out.
        else if (sim.tunnelChargeProgress(e) === 0) charge(e, r);
      }
    });
  // The yard: the blade and the demolition squad take the structures one order each, hesco first (the row nearest the road), once the hull has been working the garrison for a minute.
  const works: [number, number][] = [[25, 23], [26, 23], [27, 23], [28, 23], [29, 21], [26, 20], [25, 15], [28, 17], [30, 14], [33, 15], [32, 19], [36, 18], [33, 23], [34, 23], [35, 23], [36, 23]];
  let atgm = -1;
  let tube = -1;
  // GH-2649: the first second the demolition loop below runs past its gate and finds the tube down (0 until then).
  let yardOpenAt = 0;
  at(0, () => { atgm = foeAt(sim, 'atgm_cell', 36.5, 24.5); tube = foeAt(sim, 'mortar_crew', 34.5, 21.5); });
  for (let s = 45; s < 360; s += 3)
    at(s, () => {
      // Nothing soft goes into the yard while the missile team or the tube stands.
      if (s < 100 && (atgm < 0 || sim.state.alive[atgm] === 1 || sim.state.alive[tube] === 1)) return;
      const standing = works.map(([x, y]) => sim.structureAt(x, y)).filter((st) => st >= 0);
      // GH-2649: the demolition squad dies at the house cell (dev seeds 16, 19 and 424242: 76 to 99 s), and the blade finishes the yard alone
      // before the north wave comes; the tube falls at 26 to 38 s there. With a turret that traverses (GH-1889) the hull is slower on it (70
      // and 79 s on seeds 16 and 19), and the wave catches the blade alone with works standing. So when the yard opened after 60 s, the squad
      // stays out of it until the house cell is down (or the blade is lost), and the blade starts alone. Over the 30 dev seeds this moves seed 15 only (4.8 -> 4.4 min).
      if (yardOpenAt === 0 && tube >= 0 && sim.state.alive[tube] !== 1) yardOpenAt = s;
      const holdDemo = yardOpenAt > 60 && house >= 0 && sim.state.alive[house] === 1 && aliveOf(sim, d9).length > 0;
      const hands = aliveOf(sim, [...d9, ...(holdDemo ? [] : demo)]);
      hands.forEach((d, k) => {
        if (standing.length > k) sim.queueCommand({ kind: 'demolish', ids: [d], structure: standing[k] });
      });
    });
  if (process.env.JN_DBG) {
    const seenGone = new Set<number>();
    for (let t = 1; t < 340; t++) at(t, () => { for (let r = 0; r < 5; r++) if (gone(r) && !seenGone.has(r)) { seenGone.add(r); console.log(`DBGT route ${r} down at ${t} s, foot at ${foot().map((i) => `${posOf(sim, i).x.toFixed(0)},${posOf(sim, i).y.toFixed(0)}`).join(' ')}`); } });
  }
  if (process.env.JN_DBG)
    for (const t of [20, 40, 60, 90, 120, 160, 200, 250, 300, 350])
      at(t, () => console.log(`DBG4 t=${t} routes=${rt.objectiveStatus('the_last_routes')} yard=${rt.objectiveStatus('the_complex')} hamlet=${rt.objectiveStatus('keep_the_hamlet')} cmd=${rt.objectiveStatus('the_complex_commander')} left=${works.filter(([x, y]) => sim.structureAt(x, y) >= 0).length} tn=${[0, 1, 2, 3, 4].map((r) => (gone(r) ? 0 : 1)).join('')} ${dbgRows(sim, [0]).split(' ').filter((r) => /yahalom|dozer|inf_squad|medic/.test(r)).join(' ').replace(/0:/g, '')} | foes ${foeCount()}`));
};

export const JURF_NADI_CHAIN = ['jurf_nadi_1_recon', 'jurf_nadi_2_foothold', 'jurf_nadi_3_clearance', 'jurf_nadi_4_subterranean'] as const;

export const JURF_NADI_PLANS: Record<(typeof JURF_NADI_CHAIN)[number], Plan> = {
  jurf_nadi_1_recon: jn1Plan,
  jurf_nadi_2_foothold: jn2Plan,
  jurf_nadi_3_clearance: jn3Plan,
  jurf_nadi_4_subterranean: jn4Plan,
};
