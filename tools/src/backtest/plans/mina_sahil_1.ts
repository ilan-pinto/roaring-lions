import type { Plan } from '../playtest-run';
import { fx } from '@lions/sim';
import { M, foesIn, foesOf, live as liveOf, pos, typeOf } from './mina_sahil_util';

/**
 * I: Held Ground. Two quarters to hold (cumulative, 240 s each), a firing line to level (15 works, 390 s) and a ceiling (12) in a flagged city edge.
 *  1. The rifles split between the quarters at once (two squads and the missile team east, two squads and the mortar team south), so each shaft's pair
 *     is met the moment it opens. The camp spends what it has on squads that join the nearer quarter.
 *  2. The Lavi, the Namer and the sniper stand off the firing line on the east side (the mortar reaches x 32.5 and no further) and take the missile and
 *     rocket teams the line sends out; nothing stands on the band while a missile team lives.
 *  3. The blade and the demo squad then take the nearest unclaimed work with an explicit `demolish` each, east edge first (berms included), never stopping
 *     within two tiles of a house.
 *  4. The Intel the mission opens with is exactly one drone sweep: laid at (22.5, 23.5) on the first second, it identifies both watch cells (the carry).
 *  5. GH-3293, keeping a quarter. A hold counts only while nothing of theirs stands within six tiles of a man of ours inside the quarter, so the plan
 *     now looks at what stands in each quarter, the way a player watches the hold clock:
 *     - a squad left standing off its post (it broke under the shaft's fire and its order went with it) is sent back to it, and an enemy in a quarter
 *       that has taken no hit for twenty seconds (a shaft cell left behind a house) is gone after by that quarter's squads;
 *     - when the second wave is called (210 s, a charge squad in it) the south squads leave the one street corner for posts of their own, further
 *       apart than one vest's blast (1.6 tiles), and every rifle that can takes the charge squad the moment it is identified;
 *     - the camp goes on building for as long as a hold is open, and once one quarter is held every new squad goes to the other.
 *  6. GH-3293, the Namer. Once the missile and rocket teams are down it follows the blade along the band's east edge (x 37), so its cannon is on the
 *     garrisoned works whose fire pins the blade; once the line is level it stands at the west end of the south quarter's street.
 */
export const ms1Plan: Plan = (sim, rt, ids, at) => {
  const live = (l: number[]) => liveOf(sim, l);
  const squads = ids('inf_squad');
  const east = squads.slice(0, 2);
  const south = squads.slice(2);
  const at_ = ids('at_team');
  const mortar = ids('mortar_team');
  const lavi = ids('mbt_lavi');
  const namer = ids('ifv_namer');
  const snip = ids('sniper_team');
  const blade = ids('dozer_d9');
  const demo = ids('demo_squad');
  const medic = ids('inf_medic_squad');
  const S = sim.structures;
  const stType = (s: number) => sim.structureTypes[S.typeIdx[s]].id;
  const works: number[] = [];
  const dbg = process.env.MS_DBG !== undefined;
  // GH-3293: the two quarters (`held_east`, `held_south`) and who keeps each. The south posts are 3.4 tiles or more apart, so one vest (splash 1.6)
  // reaches one squad at most: two on the central street, three on the south lane the charge squad runs down, one in the north-east corner. Until the
  // second wave is called the south squads meet at (40, 35), as they always have: two squads arriving together is what beats the shaft's pair.
  const EAST_Q = [34, 4, 13, 11] as const;
  const SOUTH_Q = [34, 31, 13, 9] as const;
  const EAST_POST = [40, 9] as const;
  const SOUTH_POSTS = [[40, 35], [43.5, 35], [41.2, 38.5], [44.7, 38.5], [37.8, 38.5], [46.5, 31.8]] as const;
  const postOf = new Map<number, readonly [number, number]>();
  const eastMen: number[] = [...east];
  const southMen: number[] = [...south];
  const SOUTH_MEET = [40, 35] as const;
  // An enemy in a quarter that nobody has hit for this long is gone after. The first exchange with a shaft's pair takes 12 to 30 s and is left to play out.
  const STALE_S = 20;
  // Where the Namer stands once the line is level: the west end of the south quarter's street, the way the second and third waves walk in. Its reach
  // (10) ends at x 27.6 from there, 2.6 tiles short of the flagged city edge.
  const NAMER_SOUTH = [37.6, 34.8] as const;
  let spread = false;
  const freeSouthPost = (): readonly [number, number] => SOUTH_POSTS.find((q) => !live(southMen).some((i) => postOf.get(i) === q)) ?? SOUTH_POSTS[southMen.length % SOUTH_POSTS.length];

  at(0, () => {
    for (let s = 0; s < sim.structureCount; s++) {
      const x = S.minX[s];
      const y = S.minY[s];
      if (x >= 27 && x < 32 && y >= 13 && y < 38 && stType(s) !== 'camp') works.push(s);
    }
    sim.queueCommand({ kind: 'attackMove', ids: east, ...M(40, 9) });
    sim.queueCommand({ kind: 'attackMove', ids: at_, ...M(41, 11) });
    sim.queueCommand({ kind: 'attackMove', ids: south, ...M(40, 35) });
    for (const i of east) postOf.set(i, EAST_POST);
    for (const i of south) postOf.set(i, SOUTH_MEET);
    sim.queueCommand({ kind: 'attackMove', ids: mortar, ...M(46.5, 34.5) });
    sim.queueCommand({ kind: 'move', ids: lavi, ...M(38.5, 19.5) });
    sim.queueCommand({ kind: 'move', ids: namer, ...M(37, 25.5) });
    sim.queueCommand({ kind: 'move', ids: snip, ...M(41, 21.5) });
    sim.queueCommand({ kind: 'move', ids: [...blade, ...demo, ...medic], ...M(42, 19.5) });
  });
  // The carrying secondary: the Intel the mission opens with is exactly one drone sweep, laid between the two watch houses ((20,21) and (23,24), 4.2 apart).
  at(2, () => { rt.requestSweep(fx.from(22.5), fx.from(23.5)); });
  // The camp's purse becomes squads, sent to the quarter that has fewer.
  // GH-3293: for as long as a hold is open, and once one quarter is held every new squad goes to the other (it stopped at 400 s and alternated to the end,
  // so a south quarter lost with five seconds to count was never sent another man).
  let nextEast = false;
  const seenIds = new Set<number>(squads);
  const held = (id: string): boolean => rt.objectiveStatus(id) === 'complete';
  for (let s = 5; s < 840; s += 5)
    at(s, () => {
      if (s < 400 || !held('hold_east') || !held('hold_south')) rt.requestBuild('inf_squad');
      for (const i of ids('inf_squad')) {
        if (seenIds.has(i)) continue;
        seenIds.add(i);
        nextEast = held('hold_east') ? false : held('hold_south') ? true : !nextEast;
        if (nextEast) { eastMen.push(i); postOf.set(i, EAST_POST); }
        else { postOf.set(i, spread ? freeSouthPost() : SOUTH_MEET); southMen.push(i); }
        const q = postOf.get(i) as readonly [number, number];
        sim.queueCommand({ kind: 'attackMove', ids: [i], ...M(q[0], q[1]) });
      }
    });

  // GH-3293: keeping the quarters.
  const hitAt = new Map<number, { hp: number; s: number }>();
  const huntOf = new Map<number, { foe: number; s: number }>();
  const postedAt = new Map<number, number>();
  const keep = (s: number, zone: readonly number[], men: number[]): void => {
    const mine = live(men);
    // the charge squad first: every rifle the sim lets focus it
    for (const c of foesOf(sim, ['charge_squad']))
      for (const i of mine)
        if (sim.canFocus(i, c) && huntOf.get(i)?.foe !== c) { huntOf.set(i, { foe: c, s }); sim.queueCommand({ kind: 'attack', ids: [i], target: c }); }
    // what stands in the quarter and has taken no hit for STALE_S seconds
    const stale: number[] = [];
    for (const f of foesIn(sim, zone)) {
      const hp = sim.state.hp[f];
      const was = hitAt.get(f);
      if (was === undefined || hp < was.hp) hitAt.set(f, { hp, s });
      else {
        was.hp = hp; // it mends while nobody hits it
        if (s - was.s >= STALE_S) stale.push(f);
      }
    }
    for (const i of mine) {
      const h = huntOf.get(i);
      if (h !== undefined && sim.state.alive[h.foe] === 1 && typeOf(sim, h.foe) === 'charge_squad') continue;
      if (stale.length > 0) {
        const p = pos(sim, i);
        const f = [...stale].sort((a, b) => (pos(sim, a).x - p.x) ** 2 + (pos(sim, a).y - p.y) ** 2 - ((pos(sim, b).x - p.x) ** 2 + (pos(sim, b).y - p.y) ** 2))[0];
        if (h === undefined || h.foe !== f || s - h.s >= 10) {
          huntOf.set(i, { foe: f, s });
          if (sim.canFocus(i, f)) sim.queueCommand({ kind: 'attack', ids: [i], target: f });
          else sim.queueCommand({ kind: 'attackMove', ids: [i], ...M(pos(sim, f).x, pos(sim, f).y) });
          if (dbg) console.log(`t=${s} squad ${i} after ${f} (${typeOf(sim, f)}) at ${pos(sim, f).x.toFixed(1)},${pos(sim, f).y.toFixed(1)}`);
        }
        continue;
      }
      huntOf.delete(i);
      // nothing to go after: a squad left standing off its post (it broke, or its hunt is over) goes back to it
      const q = postOf.get(i);
      if (q === undefined || sim.state.moving[i] === 1 || s - (postedAt.get(i) ?? -99) < 6) continue;
      const p = pos(sim, i);
      if ((p.x - q[0]) ** 2 + (p.y - q[1]) ** 2 > (q === SOUTH_MEET || q === EAST_POST ? 2.5 : 1) ** 2) { postedAt.set(i, s); sim.queueCommand({ kind: 'attackMove', ids: [i], ...M(q[0], q[1]) }); }
    }
  };
  for (let s = 3; s < 840; s += 1)
    at(s, () => {
      // The second wave is called at 210 s with a charge squad in it: the south squads leave the one street corner they met on for posts of their own.
      if (s === 211) {
        spread = true;
        for (const i of live(southMen)) { postOf.delete(i); postOf.set(i, freeSouthPost()); }
      }
      if (!held('hold_east')) keep(s, EAST_Q, eastMen);
      if (!held('hold_south')) keep(s, SOUTH_Q, southMen);
    });

  const guns = () => foesIn(sim, [26, 12, 8, 27], ['atgm_cell', 'rpg_team']).filter((i) => typeOf(sim, i) === 'atgm_cell' || typeOf(sim, i) === 'rpg_team');
  let last = new Map<number, number>();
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
  let gunsDown = false;
  let namerSouth = false;
  const claimed = new Map<number, number>();
  const claimedAt = new Map<number, number>();
  const banned = new Map<string, number>();
  const mid = (st: number) => ({ x: (S.minX[st] + S.maxX[st] + 1) / 2, y: (S.minY[st] + S.maxY[st] + 1) / 2 });
  const d2 = (i: number, st: number) => (pos(sim, i).x - mid(st).x) ** 2 + (pos(sim, i).y - mid(st).y) ** 2;
  for (let s = 1; s < 600; s += 1)
    at(s, () => {
      const g = guns();
      if (!gunsDown && s >= 30) {
        // the vehicles and the sniper close on the line from the east edge and take the first team the sim lets them focus
        if (!focus([...lavi, ...namer, ...snip], g) && s % 4 === 0) {
          sim.queueCommand({ kind: 'attackMove', ids: live(lavi), ...M(38, 19.5) });
          sim.queueCommand({ kind: 'attackMove', ids: live(namer), ...M(37, 25.5) });
          sim.queueCommand({ kind: 'move', ids: live(snip), ...M(37, 21.5) });
          last = new Map();
        }
        if (s >= 40 && g.length === 0) {
          gunsDown = true;
          // The line is silent: the Lavi goes back to its station (38.5, 19.5). GH-1963: at 40 deg/s it comes to rest at (34.6, 19) after closing on the
          // line, which puts a flagged city-edge house inside its reach, and on seed 17 its gun shells it every 13 s (-3 Conduct each, past the 12 the mission
          // allows). From the station the same works are still in its reach and the house is not. (A retreat further east starves the razing on seeds 2, 20, 21: the
          // Lavi's rounds are part of the line coming down.)
          sim.queueCommand({ kind: 'move', ids: live(lavi), ...M(38.5, 19.5) });
          if (dbg) console.log(`guns down at ${s}`);
        }
      }
      // GH-3293: the Namer follows the blade. On the band the blade is pinned by the fire of the line's garrisons, and a pinned blade crawls and levels
      // nothing (seed 12: 0.4 tiles in the 75 s from 100 s, at (28.9, 23.1), with no body within 2.5 tiles of it; the firing position five tiles south of
      // it stands until 200 s). The Namer stood at (37, 25.5) with nothing to do once the two teams were down. It keeps to x 37, east of the band and of
      // the mortar's reach, abreast of the blade (a new order only when it is more than three tiles off), so its cannon is on the works around the
      // blade. Once the line is level it goes to stand in the south quarter.
      const level = works.every((w) => S.alive[w] === 0);
      if (gunsDown && !level && s % 5 === 0) {
        for (const b of live(blade)) for (const n of live(namer)) {
          const y = Math.max(15, Math.min(35, pos(sim, b).y));
          if (Math.abs(pos(sim, n).y - y) > 3) sim.queueCommand({ kind: 'move', ids: [n], ...M(37, y) });
        }
      }
      if (gunsDown && level && !namerSouth) { namerSouth = true; sim.queueCommand({ kind: 'move', ids: live(namer), ...M(NAMER_SOUTH[0], NAMER_SOUTH[1]) }); }
      if (gunsDown) {
        for (const b of [...live(blade), ...live(demo)]) {
          const cur = claimed.get(b);
          if (cur !== undefined && S.alive[cur] === 1) {
            if (s - (claimedAt.get(b) ?? s) < 25) continue;
            banned.set(`${b}:${cur}`, s + 40);
          }
          const cand = works.filter((w) => S.alive[w] === 1 && (banned.get(`${b}:${w}`) ?? 0) <= s && ![...claimed.entries()].some(([k, v]) => v === w && k !== b && sim.state.alive[k] === 1 && S.alive[v] === 1));
          cand.sort((a, c) => d2(b, a) - d2(b, c));
          if (cand.length > 0) { claimed.set(b, cand[0]); claimedAt.set(b, s); sim.queueCommand({ kind: 'demolish', ids: [b], structure: cand[0] }); }
        }
      }
      if (dbg && s % 30 === 0) console.log(`t=${s} works left ${works.filter((w) => S.alive[w] === 1).length} guns ${g.length}`);
    });
};
