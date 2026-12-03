/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars, prefer-const -- report-only scratch probe (GH-2031): it reads sim events, it never feeds a gate. */
// GH-2031 scratch: WHY vehicles take longer to die under the assembly layout. Report only.
// Flags: --maps= --arr= --seeds= --tablelayout (old start layout) --economy
import { TICKS_PER_SECOND } from '@lions/sim';
import { units, type MapId } from '@lions/data';
import { matchCapTicks } from '@lions/net';
import { versusAnchors } from '../../../packages/app/src/net/versus-seats';
import { versusSpawns } from '../../../packages/app/src/net/versus-force';
import { roomReserved } from '../../../packages/app/src/net/versus-reserved';
import { outcomeOf, unitCost, productionOf } from '../../../packages/app/src/net/outcome';
import { buildMatchWorld, matchTick } from '../../../packages/app/src/net/match-world';
import { world, layoutOf, order, humanHeldOf, seedOf, roomConfig, planRound, forceMixOf, marchersOf, rescueRound, RESCUE_BUY_DEFAULT, ORDER_EVERY_TICKS, DECIDE_EVERY_TICKS, type Arrangement } from './versus-probe';

const U = units as Record<string, any>;
const TANKS = process.argv.includes('--tanks');
const isHard = (id: string) => (TANKS ? /^mbt_lavi/.test(id) : true) && (U[id]?.hull?.armor?.front ?? 0) >= 30 && U[id]?.mobility?.speed_tiles_s !== undefined && U[id]?.mobility?.footprint !== undefined && !/heli|air_|drone|jet/.test(id);
const arg = (n: string, d: string) => (process.argv.find((a) => a.startsWith(`--${n}=`)) ?? `--${n}=${d}`).split('=')[1];
const TL = process.argv.includes('--tablelayout'), ECON = process.argv.includes('--economy');
const med = (a: number[]) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const mean = (a: number[]) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;
interface V { side: number; t0x: number; t0y: number; first: number; death: number; shots: number; hits: number; pens: number; imp: number; firstFire: number; arcs: [number, number, number]; rng0: number; firstPen: number; shooters: Set<number>; vShots: number; guns: number; gunFirst: number; end: number }
const ARC = { front: 0, side: 1, rear: 2 } as const;

function run(map: MapId, arr: Arrangement, seed: number) {
  const roomCap = matchCapTicks(map);
  let sim: any, name: (i: number) => string, step: (t: number) => any[], production: any;
  const { sideOfEnd, factions, ends } = layoutOf(arr);
  if (!ECON) {
    const w = world(map, seed, humanHeldOf('room', map, arr, seed));
    sim = w.sim; const inv = new Map<number, string>(); for (const [k, v] of w.typeOf) inv.set(v, k);
    name = (i) => inv.get(sim.state.typeIdx[i]) ?? '?';
    const force = versusSpawns(sim, w.typeOf, versusAnchors(w.map), factions, ends, [undefined, undefined], TL ? null : roomReserved(w.map, factions));
    step = (t) => { if (t % ORDER_EVERY_TICKS === 0) order(sim, (s) => force.bySide[s], sideOfEnd); return sim.tick(); };
  } else {
    const w = buildMatchWorld(roomConfig(map, arr, seed)); const rt = w.runtime!; sim = w.sim; production = productionOf(w);
    name = (i) => sim.unitTypes[sim.state.typeIdx[i]].id;
    const menus = [w.doctrineBySide[0].menu, w.doctrineBySide[1].menu] as const; const mixes = [forceMixOf(w.factions[0]), forceMixOf(w.factions[1])] as const;
    for (const s of [0, 1] as const) { const [ax, ay] = w.anchors[w.endOfSide[s]]; rt.setRally(0, Math.round(ax * 65536), Math.round(ay * 65536), s); }
    step = (t) => {
      if (t % ORDER_EVERY_TICKS === 0) { for (const s of sideOfEnd) planRound(rt, sim, menus[s], mixes[s], s, RESCUE_BUY_DEFAULT); order(sim, (s) => marchersOf(sim, s), sideOfEnd); }
      if (t % DECIDE_EVERY_TICKS === 0) for (const s of sideOfEnd) rescueRound(sim, s, w.anchors[w.endOfSide[s]]);
      return matchTick(w).sim;
    };
  }
  const recs = new Map<number, V>(); let seen = 0;
  const scan = () => { for (; seen < sim.entityCount; seen++) if (sim.state.alive[seen] === 1 && isHard(name(seen))) recs.set(seen, { side: sim.state.side[seen], t0x: sim.state.posX[seen] / 65536, t0y: sim.state.posY[seen] / 65536, first: -1, death: -1, shots: 0, hits: 0, pens: 0, imp: 0, firstFire: -1, arcs: [0, 0, 0], rng0: 0, firstPen: -1, shooters: new Set<number>(), vShots: 0, guns: 0, gunFirst: -1, end: -1 }); };
  scan();
  // t0 geometry
  const geo: { err: number[]; near: number[]; friend: number[]; line: number[] } = { err: [], near: [], friend: [], line: [] };
  const ids = [...recs.keys()];
  for (const i of ids) {
    const a = recs.get(i)!; let bd = 1e9, bj = -1, fd = 1e9;
    for (const j of ids) { if (j === i) continue; const b = recs.get(j)!; const d = Math.hypot(b.t0x - a.t0x, b.t0y - a.t0y); if (b.side !== a.side) { if (d < bd) { bd = d; bj = j; } } else if (d < fd) fd = d; }
    if (bj >= 0) { const b = recs.get(bj)!; const brg = Math.atan2(b.t0y - a.t0y, b.t0x - a.t0x) / (2 * Math.PI); const f = sim.state.facing[i] / 65536; let e = Math.abs(((brg - f) % 1 + 1.5) % 1 - 0.5) * 360; geo.err.push(e); geo.near.push(bd); }
    if (fd < 1e9) geo.friend.push(fd);
  }
  const rangeFire: number[] = [], pFire: number[] = []; const WP = new Map<string, number[]>(); const CV = [0, 0, 0, 0, 0]; const POS: number[][] = []; const FB = { n: 0, acc: 0, rng: 0, cov: 0, mot: 0, stn: 0, sup: 0, ph: 0, dist: 0 };
  let ticks = 0;
  for (let t = 0; t < 10 * 60 * TICKS_PER_SECOND; t++) {
    const evs = step(t); scan();
    for (const e of evs) {
      if (e.kind === 'fire') {
        const sh = recs.get(e.shooter); if (sh && sh.firstFire < 0) sh.firstFire = t; if (sh && e.weaponId === 'gun_120') { sh.guns++; if (sh.gunFirst < 0) sh.gunFirst = t; }
        const r = recs.get(e.target);
        if (r && e.weaponId === 'gun_120' && recs.has(e.shooter)) { const b = e.breakdown; { const tt = e.target; const c = sim.cover[(sim.state.posY[tt] >> 16) * sim.width + (sim.state.posX[tt] >> 16)]; CV[Math.min(c, 4)]++; if (POS.length < 4000) POS.push([sim.state.posX[tt] / 65536, sim.state.posY[tt] / 65536, c]); } FB.n++; FB.acc += b.accuracy / 65536; FB.rng += b.rangeFalloff / 65536; FB.cov += b.coverMod / 65536; FB.mot += b.motionMod / 65536; FB.stn += b.stanceMod / 65536; FB.sup += b.suppressionMod / 65536; FB.ph += e.pHit / 65536; FB.dist += Math.hypot((sim.state.posX[e.shooter] - sim.state.posX[e.target]) / 65536, (sim.state.posY[e.shooter] - sim.state.posY[e.target]) / 65536); }
        if (r) { const b = e.breakdown; const a = WP.get(e.weaponId) ?? [0, 0, 0, 0, 0, 0]; a[0]++; a[1] += e.pHit / 65536; a[2] += b.coverMod / 65536; a[3] += Math.hypot((sim.state.posX[e.shooter] - sim.state.posX[e.target]) / 65536, (sim.state.posY[e.shooter] - sim.state.posY[e.target]) / 65536); a[4] += e.willHit ? 1 : 0; WP.set(e.weaponId, a); }
        if (r) { r.shots++; if (recs.has(e.shooter)) r.vShots++; if (e.willHit) r.hits++; if (r.first < 0) r.first = t; rangeFire.push(Math.hypot((sim.state.posX[e.shooter] - sim.state.posX[e.target]) / 65536, (sim.state.posY[e.shooter] - sim.state.posY[e.target]) / 65536)); pFire.push(e.pHit / 65536); }
      }
      if (e.kind === 'impact') { const r = recs.get(e.target); if (r) { r.imp++; if (e.penetrated) { r.pens++; if (r.firstPen < 0) r.firstPen = t; r.shooters.add(e.shooter); } r.arcs[ARC[e.arc as 'front']]++; } }
      if (e.kind === 'destroyed') { const r = recs.get(e.entity); if (r && r.death < 0) r.death = t; }
    }
    if (sim.tickCount % DECIDE_EVERY_TICKS === 0) { const o = outcomeOf(sim, sim.tickCount, unitCost, production, roomCap); if (o.kind !== 'ongoing') { ticks = sim.tickCount; break; } }
  }
  for (const r of recs.values()) if (r.end < 0) r.end = r.death >= 0 ? r.death : sim.tickCount;
  return { recs, geo, rangeFire, pFire, ticks, FB, CV, POS, WP };
}
const maps = arg('maps', 'milh_flats').split(',') as MapId[];
const arrs = arg('arr', 'kdf/kdf').split(',').map((a) => a.split('/') as unknown as Arrangement);
const seeds = Number(arg('seeds', '40'));
for (const map of maps) for (const arr of arrs) {
  const agg = { err: [] as number[], near: [] as number[], friend: [] as number[], rf: [] as number[], pf: [] as number[], ff: [] as number[], fv: [] as number[], ttk: [] as number[], spk: [] as number[], hr: [] as number[], ppk: [] as number[], armFront: 0, armTot: 0, died: 0, n: 0, early30: 0, WPA: new Map<string, number[]>(), CV: [0, 0, 0, 0, 0], POS: [] as number[][], FB: { n: 0, acc: 0, rng: 0, cov: 0, mot: 0, stn: 0, sup: 0, ph: 0, dist: 0 }, gs: 0, gt: 0, tof: [] as number[], tp: [] as number[], lag: [] as number[], nsh: [] as number[], vs: [] as number[], len: [] as number[], firstDeath: [] as number[] };
  for (let s = 0; s < seeds; s++) {
    let g; try { g = run(map, arr, seedOf(s)); } catch (e) { console.error(String(e)); continue; }
    agg.err.push(...g.geo.err); agg.near.push(...g.geo.near); agg.friend.push(...g.geo.friend); agg.rf.push(...g.rangeFire); agg.pf.push(...g.pFire); agg.len.push(g.ticks / 20); for (const [k, v] of g.WP) { const a = agg.WPA.get(k) ?? [0, 0, 0, 0, 0, 0]; for (let q = 0; q < 6; q++) a[q] += v[q]; agg.WPA.set(k, a); } for (let k = 0; k < 5; k++) agg.CV[k] += g.CV[k]; agg.POS.push(...g.POS); for (const k of Object.keys(g.FB) as (keyof typeof g.FB)[]) agg.FB[k] += g.FB[k];
    let fd = 1e9;
    for (const r of g.recs.values()) { agg.n++; if (r.firstFire >= 0) agg.ff.push(r.firstFire / 20); if (r.first >= 0) agg.fv.push(r.first / 20); if (r.death >= 0) { agg.died++; fd = Math.min(fd, r.death); agg.ttk.push((r.death - Math.max(r.first, 0)) / 20); agg.spk.push(r.shots); if (r.firstPen >= 0) { agg.tp.push((r.death - r.firstPen) / 20); agg.lag.push((r.firstPen - Math.max(r.first, 0)) / 20); agg.nsh.push(r.shooters.size); } agg.vs.push(r.vShots); if (r.shots) agg.hr.push(r.hits / r.shots); agg.ppk.push(r.pens); } if (r.gunFirst >= 0 && r.end > r.gunFirst) { agg.gs += r.guns; agg.gt += (r.end - r.gunFirst) / 20; } agg.armFront += r.arcs[0]; agg.armTot += r.arcs[0] + r.arcs[1] + r.arcs[2]; }
    if (fd < 1e9) agg.firstDeath.push(fd / 20);
  }
  const f = (x: number, d = 1) => Number.isNaN(x) ? '-' : x.toFixed(d);
  if (process.argv.includes('--weapons')) console.log('   weapons at vehicles: ' + [...agg.WPA.entries()].sort((a, b) => b[1][0] - a[1][0]).slice(0, 5).map(([k, a]) => `${k} n=${a[0]} pHit ${(a[1] / a[0]).toFixed(2)} cover ${(a[2] / a[0]).toFixed(2)} range ${(a[3] / a[0]).toFixed(1)}t`).join(' ; '));
  console.log(`${map} ${arr.join('/')} ${ECON ? 'ECON' : 'placed'} ${TL ? 'TABLE' : 'ASSEMBLY'} seeds ${seeds} | veh ${agg.n} died ${agg.died} | t0: heading err to nearest enemy veh med ${f(med(agg.err), 0)}deg, nearest enemy veh ${f(med(agg.near))}t, nearest friend veh ${f(med(agg.friend))}t | first own shot med ${f(med(agg.ff), 0)}s, first shot AT a vehicle med ${f(med(agg.fv), 0)}s | range of shots at vehicles med ${f(med(agg.rf))}t pHit mean ${f(mean(agg.pf), 2)} | hits/shots per killed veh ${f(mean(agg.hr), 2)}, shots/kill mean ${f(mean(agg.spk))}, pens/kill ${f(mean(agg.ppk))}, front-arc impacts ${f(100 * agg.armFront / Math.max(1, agg.armTot), 0)}% | firstImpact->death med ${f(med(agg.ttk))}s | firstPEN->death med ${f(med(agg.tp))}s mean ${f(mean(agg.tp))}s | impact->firstPEN lag med ${f(med(agg.lag))}s | distinct penetrators/kill mean ${f(mean(agg.nsh),2)} | vehicle-fired shots/kill ${f(mean(agg.vs))} | gun_120 shots per tank-second after first gun shot ${f(agg.gs / Math.max(agg.gt, 1), 3)} (n=${agg.gs}) | TANKGUN-AT-TANK n=${agg.FB.n} range ${f(agg.FB.dist / Math.max(agg.FB.n, 1))}t pHit ${f(agg.FB.ph / Math.max(agg.FB.n, 1), 3)} = acc ${f(agg.FB.acc / Math.max(agg.FB.n, 1), 2)} rngF ${f(agg.FB.rng / Math.max(agg.FB.n, 1), 2)} cover ${f(agg.FB.cov / Math.max(agg.FB.n, 1), 2)} motion ${f(agg.FB.mot / Math.max(agg.FB.n, 1), 2)} stance ${f(agg.FB.stn / Math.max(agg.FB.n, 1), 2)} suppr ${f(agg.FB.sup / Math.max(agg.FB.n, 1), 2)} | tank-gun targets by cover tile [0,1,2,3] ${agg.CV.slice(0, 4).map((x) => f(100 * x / Math.max(1, agg.CV.reduce((a, b) => a + b, 0)), 0)).join('/')}% | hits at tiles cover>=2 mean pos (${f(mean(agg.POS.filter((p) => p[2] >= 2).map((p) => p[0])))},${f(mean(agg.POS.filter((p) => p[2] >= 2).map((p) => p[1])))}) | all target mean pos (${f(mean(agg.POS.map((p) => p[0])))},${f(mean(agg.POS.map((p) => p[1])))}) | OLDttk mean ${f(mean(agg.ttk))}s | first veh death med ${f(med(agg.firstDeath), 0)}s game ${f(med(agg.len), 0)}s`);
}
