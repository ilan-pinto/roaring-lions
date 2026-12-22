import type { Plan } from '../playtest-run';
import { fx } from '@lions/sim';
import { M, foesIn, live as liveOf, pos, typeOf } from './mina_sahil_util';

/**
 * I: Held Ground. Two quarters to hold (cumulative, 240 s each), a firing line to level (15 works, 390 s) and a ceiling (12) in a flagged city edge.
 *  1. The rifles split between the quarters at once (two squads and the missile team east, two squads and the mortar team south), so each shaft's pair
 *     is met the moment it opens. The camp spends what it has on squads that join the nearer quarter.
 *  2. The Lavi, the Namer and the sniper stand off the firing line on the east side (the mortar reaches x 32.5 and no further) and take the missile and
 *     rocket teams the line sends out; nothing stands on the band while a missile team lives.
 *  3. The blade and the demo squad then take the nearest unclaimed work with an explicit `demolish` each, east edge first (berms included), never stopping
 *     within two tiles of a house.
 *  4. The Intel the mission opens with is exactly one drone sweep: laid at (22.5, 23.5) on the first second, it identifies both watch cells (the carry).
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

  // GH-3021: the kurkar ridge on x 34-36 (y 15-28) hides the firing line from everything east of it, so the vehicles' stations are ON its crest, x 35.5: from
  // the old stations (38.5, 19.5) and (37, 25.5) neither the Lavi nor the Namer sees the line's guns, and the scripted plan loses on every seed. The sniper
  // stays east until the first gun is called in, because on the crest it was shot dead on seed 20 before the engineers had a house to hide behind.
  at(0, () => {
    for (let s = 0; s < sim.structureCount; s++) {
      const x = S.minX[s];
      const y = S.minY[s];
      if (x >= 27 && x < 32 && y >= 13 && y < 38 && stType(s) !== 'camp') works.push(s);
    }
    sim.queueCommand({ kind: 'attackMove', ids: east, ...M(40, 9) });
    sim.queueCommand({ kind: 'attackMove', ids: at_, ...M(41, 11) });
    sim.queueCommand({ kind: 'attackMove', ids: south, ...M(40, 35) });
    sim.queueCommand({ kind: 'attackMove', ids: mortar, ...M(46.5, 34.5) });
    sim.queueCommand({ kind: 'move', ids: lavi, ...M(35.5, 19.5) });
    sim.queueCommand({ kind: 'move', ids: namer, ...M(35.5, 25.5) });
    sim.queueCommand({ kind: 'move', ids: snip, ...M(41, 21.5) });
    sim.queueCommand({ kind: 'move', ids: [...blade, ...demo, ...medic], ...M(42, 19.5) });
  });
  // The carrying secondary: the Intel the mission opens with is exactly one drone sweep, laid between the two watch houses ((20,21) and (23,24), 4.2 apart).
  at(2, () => { rt.requestSweep(fx.from(22.5), fx.from(23.5)); });
  // The camp's purse becomes squads, sent to the quarter that has fewer.
  let nextEast = false;
  const seenIds = new Set<number>(squads);
  for (let s = 5; s < 400; s += 5)
    at(s, () => {
      rt.requestBuild('inf_squad');
      for (const i of ids('inf_squad')) {
        if (seenIds.has(i)) continue;
        seenIds.add(i);
        nextEast = !nextEast;
        sim.queueCommand({ kind: 'attackMove', ids: [i], ...(nextEast ? M(40, 9) : M(40, 35)) });
      }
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
          sim.queueCommand({ kind: 'attackMove', ids: live(lavi), ...M(35.5, 19.5) });
          sim.queueCommand({ kind: 'attackMove', ids: live(namer), ...M(35.5, 25.5) });
          sim.queueCommand({ kind: 'move', ids: live(snip), ...M(35.5, 21.5) });
          last = new Map();
        }
        if (s >= 40 && g.length === 0) {
          gunsDown = true;
          // The line is silent: the Lavi goes back to its station (38.5, 19.5). GH-1963: at 40 deg/s it comes to rest at (34.6, 19) after closing on the
          // line, which puts a flagged city-edge house inside its reach, and on seed 17 its gun shells it every 13 s (-3 Conduct each, past the 12 the mission
          // allows). From the station the same works are still in its reach and the house is not. (A retreat further east starves the razing on seeds 2, 20, 21: the
          // Lavi's rounds are part of the line coming down.)
          sim.queueCommand({ kind: 'move', ids: live(lavi), ...M(35.5, 19.5) });
          if (dbg) console.log(`guns down at ${s}`);
        }
      }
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
