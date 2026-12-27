import type { Plan } from '../playtest-run';
import { M, live as liveOf, typeOf, pos, foesIn, foesOf } from './mina_sahil_util';

export const ms3Plan: Plan = (sim, rt, ids, at) => {
  const live = (l: number[]) => liveOf(sim, l);
  const squads = ids('inf_squad');
  const at_ = ids('at_team');
  const lavi = ids('mbt_lavi');
  const namer = ids('ifv_namer');
  const snip = ids('sniper_team');
  const demo = ids('demo_squad');
  const medic = ids('inf_medic_squad');
  const blade = ids('dozer_d9');
  const mortar = ids('mortar_team');
  const drone = ids('recon_drone');
  const dbg = process.env.MS_DBG3 !== undefined;
  const [s1, s2, s3, s4] = squads;
  // The purse becomes squads that stay at the camp (a plan that banks most of it is counted by `BANKING_OVER_30_MAX`).
  for (let t = 5; t < 400; t += 5) at(t, () => { rt.requestBuild('inf_squad'); });
  void mortar; void drone; void medic;
  const fmt = (i: number) => `${typeOf(sim, i).slice(0, 5)}@${pos(sim, i).x.toFixed(0)},${pos(sim, i).y.toFixed(0)}`;
  const S = sim.structures;
  const works: number[] = [];
  const born = new Map<number, string>();
  const alive = new Set<number>();
  at(0, () => {
    for (let s = 0; s < sim.structureCount; s++) {
      const x = S.minX[s];
      const y = S.minY[s];
      if (x >= 3 && x < 12 && y >= 31 && y < 38) works.push(s);
    }
    for (let i = 0; i < sim.entityCount; i++) if (sim.state.side[i] === 1) born.set(i, fmt(i));
    // the families: one squad up the north road to the muster
    sim.queueCommand({ kind: 'move', ids: [s4], ...M(30, 4) });
    sim.queueCommand({ kind: 'move', ids: lavi, ...M(17.5, 16.5) });
    sim.queueCommand({ kind: 'move', ids: drone, ...M(14, 3.5) });
    sim.queueCommand({ kind: 'move', ids: [s1, s2, s3, ...at_, ...snip, ...namer, ...demo, ...blade], ...M(29, 22.5) });
  });
  at(25, () => sim.queueCommand({ kind: 'attackMove', ids: [s4], ...M(10.5, 8.5) }));
  at(26, () => sim.queueCommand({ kind: 'attackMove', ids: lavi, ...M(16, 19.5) }));
  at(75, () => { sim.queueCommand({ kind: 'attackMove', ids: [s1, s2, s3, ...namer], ...M(15.5, 21.5) }); sim.queueCommand({ kind: 'move', ids: [...at_, ...snip], ...M(19, 17.5) }); });
  at(105, () => sim.queueCommand({ kind: 'attackMove', ids: [s1, s2, s3], ...M(9.5, 22.5) }));
  let ph = 0;
  const claimed = new Map<number, number>();
  const claimedAt = new Map<number, number>();
  const banned = new Map<string, number>();
  const mid = (st: number) => ({ x: (S.minX[st] + S.maxX[st] + 1) / 2, y: (S.minY[st] + S.maxY[st] + 1) / 2 });
  const d2 = (i: number, st: number) => (pos(sim, i).x - mid(st).x) ** 2 + (pos(sim, i).y - mid(st).y) ** 2;
  // GH-2649: the second the demolition squad was lost (0 while it stands).
  let demoGone = 0;
  // GH-2962: the seconds the blade has spent pinned while under way, in all (never reset; a pin breaks and comes back). Pinned a tile short of a work it crawls there, a few thousandths of
  // a tile a second, for as long as the pin lasts. A player sees both: the pinned strip and card, and a blade that has all but stopped.
  let crawl = 0;
  for (let s = 1; s < 700; s++) at(s, () => {
    if (demoGone === 0 && live(demo).length === 0) demoGone = s;
    for (const b of live(blade)) if (sim.state.pinned[b] === 1 && sim.state.moving[b] === 1) crawl++;
    for (const [i, name] of born) {
      if (sim.state.alive[i] === 1) alive.add(i);
      else if (alive.delete(i) && dbg) console.log(`  t=${s} dead ${name}`);
    }
    const square = foesIn(sim, [3, 17, 14, 12]);
    if (ph === 0 && s > 20 && square.filter((i) => ['militia_cell', 'rpg_team', 'mortar_crew'].includes(typeOf(sim, i))).length === 0) {
      ph = 1;
      if (dbg) console.log(`square clear at ${s}`);
      sim.queueCommand({ kind: 'attackMove', ids: lavi, ...M(13, 29.5) });
      sim.queueCommand({ kind: 'attackMove', ids: [s1, s2, s3, ...at_, ...namer, ...demo], ...M(16, 26.5) });
      sim.queueCommand({ kind: 'attackMove', ids: [...squads].slice(0, 3), ...M(13, 26) });
    }
    if (ph === 1 && foesIn(sim, [3, 31, 12, 8]).filter((i) => ['atgm_cell', 'digger_crew', 'militia_cell'].includes(typeOf(sim, i))).length === 0) {
      ph = 2;
      if (dbg) console.log(`quay clear at ${s}`);
    }
    // The cells that come up from the cellar run for the coast corner and stand on the last berms: once the works are half down the guns and the rifles go in and clear them
    // GH-2649: and at once if the demolition squad was lost in the first 155 s. On dev this never fires over the 30 sweep seeds (every run
    // byte-identical): where it would change a run (seeds 14, 28, 29 and 424242) the squad falls at 162 to 202 s and the blade finishes alone.
    // With a turret that traverses (GH-1889) a quay cell lives longer and takes it at 148 s (seed 2), and the blade alone misses the 360 s raze.
    // GH-2962 / GH-2990: and once the blade has crawled pinned for 15 s in all. Seed 27 was this plan's slow tail before that change (349 s of the 360 on dev, 104 s over the median win):
    // a rifle cell on the quay pins the blade short of its work and it crawls for a minute and more while the guns wait for the works to be half down. Where the blade rests at the first
    // rally decides which work it is sent to and when: with it 0.09 tile further on (a hull no longer ends its leg inside another hull, here the Namer beside it) that seed missed the 360 s,
    // and on dev's own movement six of twelve nudges of 0.02 to 0.08 tile to that resting place missed it too. With this the guns go in at 220 s on that seed and it wins at 297 s, as it does
    // under all twelve nudges (278 to 297 s). It fires on 3 of the 30 sweep seeds (8, 19 and 27; on dev's movement 14 and 27), and the other 27 runs are identical.
    // The 15 is not a tuned point: at 10, 20 and 30 s the plan wins 30 of 30 as well (it fires on 4, 3 and 2 seeds; slowest win 297, 297 and 305 s). What was changed is this
    // scripted plan, not the mission and not how vehicles drive.
    if (ph >= 1 && s >= 140 && s % 20 === 0 && (works.filter((w) => S.alive[w] === 1).length <= 6 || (demoGone > 0 && demoGone <= 155) || crawl >= 15)) {
      sim.queueCommand({ kind: 'attackMove', ids: [...live(lavi), ...live(namer)], ...M(9.5, 33.5) });
      sim.queueCommand({ kind: 'attackMove', ids: live([s1, s2, s3]), ...M(7.5, 34.5) });
    }
    if (ph >= 1) {
      for (const b of [...live(blade), ...live(demo)]) {
        const cur = claimed.get(b);
        if (cur !== undefined && S.alive[cur] === 1) {
          if (s - (claimedAt.get(b) ?? s) < 25) continue;
          banned.set(`${b}:${cur}`, s + 40);
        }
        // a work another unit claimed more than 25 s ago and has not brought down, or stands far from while this one stands beside it, is this one's to take
        const taken = (w: number) => [...claimed.entries()].some(([k, v]) => v === w && k !== b && sim.state.alive[k] === 1 && S.alive[v] === 1 && s - (claimedAt.get(k) ?? s) < 25 && !(d2(b, w) < 9 && d2(k, w) > 16));
        const cand = works.filter((w) => S.alive[w] === 1 && (banned.get(`${b}:${w}`) ?? 0) <= s && !taken(w));
        // The blade works the quay from the east edge westward (a tracked hull jams between the firing positions if it drives into the cluster first); the demo squad takes the nearest
        if (blade.includes(b)) cand.sort((a, c) => S.minX[c] - S.minX[a] || d2(b, a) - d2(b, c));
        else cand.sort((a, c) => d2(b, a) - d2(b, c));
        if (cand.length > 0 && (ph === 2 || s % 5 === 0)) { claimed.set(b, cand[0]); claimedAt.set(b, s); sim.queueCommand({ kind: 'demolish', ids: [b], structure: cand[0] }); }
      }
    }
    if (dbg && s >= 110 && s % 10 === 0 && s < 330) console.log(`  blade ${blade.map((b) => `${fmt(b)} mv${sim.state.moving[b]} hp${Math.round(sim.state.hp[b] / 65536)} claim ${claimed.get(b) !== undefined ? `${sim.structureTypes[S.typeIdx[claimed.get(b) as number]].id.slice(9, 14)}(${S.minX[claimed.get(b) as number]},${S.minY[claimed.get(b) as number]})` : '-'} aliveClaim ${claimed.get(b) !== undefined ? S.alive[claimed.get(b) as number] : '-'}`).join(' ')} demo ${demo.map((d) => `${fmt(d)} mv${sim.state.moving[d]} claim ${claimed.get(d)}`).join(' ')}`);
    if (dbg && s % 40 === 0) for (const w of works) if (S.alive[w] === 1 && works.filter((x) => S.alive[x] === 1).length <= 2) console.log(`  left: ${sim.structureTypes[S.typeIdx[w]].id} (${S.minX[w]},${S.minY[w]}) claimedBy ${[...claimed.entries()].filter(([, v]) => v === w).map(([k]) => fmt(k)).join(',')}`);
    if (dbg && s % 40 === 0) console.log(`t=${s} ph${ph} works ${works.filter((w) => S.alive[w] === 1).length} foes ${foesIn(sim, [0, 0, 48, 48]).map(fmt).join(' ')} | mine ${[...squads, ...lavi, ...blade, ...demo].filter((i) => sim.state.alive[i] === 1).map(fmt).join(' ')}`);
  });
  void foesOf;
};
