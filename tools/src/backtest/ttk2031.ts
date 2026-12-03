/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars, prefer-const -- report-only scratch probe (GH-2031): it reads sim events, it never feeds a gate. */
// GH-2031 scratch: vehicle time-to-kill in versus mirror / faction cells. Report only.
import { Sim, TICKS_PER_SECOND } from '@lions/sim';
import { units, type MapId } from '@lions/data';
import { matchCapTicks, VERSUS_FAIR_MAPS } from '@lions/net';
import { versusAnchors } from '../../../packages/app/src/net/versus-seats';
import { versusSpawns } from '../../../packages/app/src/net/versus-force';
import { roomReserved } from '../../../packages/app/src/net/versus-reserved';
import { outcomeOf, unitCost } from '../../../packages/app/src/net/outcome';
import { world, layoutOf, order, humanHeldOf, seedOf, ORDER_EVERY_TICKS, DECIDE_EVERY_TICKS, type Arrangement } from './versus-probe';

const U = units as Record<string, any>;
const isHard = (id: string) => (U[id]?.hull?.armor?.front ?? 0) >= 30 && U[id]?.mobility?.footprint !== undefined && !/heli|air_|drone|jet/.test(id);
const isTank = (id: string) => /mbt|spg|lavi|peten|merkava/.test(id);
interface Rec { first: number; death: number; killer: string; firstShooter: string }
function game(map: MapId, arr: Arrangement, seed: number) {
  const roomCap = matchCapTicks(map);
  const { sim, typeOf, map: m } = world(map, seed, humanHeldOf('room', map, arr, seed));
  const name = new Map<number, string>(); for (const [k, v] of typeOf) name.set(v, k);
  const { sideOfEnd, factions, ends } = layoutOf(arr);
  const force = versusSpawns(sim, typeOf, versusAnchors(m), factions, ends, [undefined, undefined], (process.argv.includes('--tablelayout') ? null : roomReserved(m, factions)));
  const tid = (i: number) => name.get(sim.state.typeIdx[i]) ?? '?';
  const recs = new Map<number, Rec>();
  for (const s of [0, 1]) for (const id of force.bySide[s]) if (isHard(tid(id))) recs.set(id, { first: -1, death: -1, killer: '', firstShooter: '' });
  let ticks = 0, firstEngage = -1;
  for (let t = 0; t < 10 * 60 * TICKS_PER_SECOND; t++) {
    if (t % ORDER_EVERY_TICKS === 0) order(sim, (s) => force.bySide[s], sideOfEnd);
    const evs = sim.tick();
    for (const e of evs) {
      if (e.kind === 'impact') { const r = recs.get(e.target); if (r && r.first < 0) { r.first = t; r.firstShooter = tid(e.shooter); } }
      if (e.kind === 'destroyed') { const r = recs.get(e.entity); if (r && r.death < 0) { r.death = t; r.killer = e.by >= 0 ? tid(e.by) : '-'; } }
    }
    if (sim.tickCount % DECIDE_EVERY_TICKS === 0) { const o = outcomeOf(sim, sim.tickCount, unitCost, undefined, roomCap); if (o.kind !== 'ongoing') { ticks = sim.tickCount; break; } }
  }
  return { recs, name: tid, ticks };
}
const med = (a: number[]) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const mean = (a: number[]) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;
const arg = (n: string, d: string) => (process.argv.find((a) => a.startsWith(`--${n}=`)) ?? `--${n}=${d}`).split('=')[1];
const maps = arg('maps', 'all') === 'all' ? [...VERSUS_FAIR_MAPS] as MapId[] : arg('maps', '').split(',') as MapId[];
const arrs = arg('arr', 'kdf/kdf').split(',').map((a) => a.split('/') as unknown as Arrangement);
const seeds = Number(arg('seeds', '24'));
for (const map of maps) for (const arr of arrs) {
  const all: Rec[] = []; let dur: number[] = []; let nv = 0; const tankTtk: number[] = [], atTtk: number[] = [], allTtk: number[] = [], tFirstDeath: number[] = [], tFirstHit: number[] = [];
  for (let n = 0; n < seeds; n++) {
    const g = (() => { try { return game(map, arr, seedOf(n)); } catch (e) { return null; } })(); if (!g) continue;
    dur.push(g.ticks / 20); let fd = 1e9, fh = 1e9;
    for (const r of g.recs.values()) { nv++; if (r.first >= 0) fh = Math.min(fh, r.first); if (r.death >= 0) { all.push(r); fd = Math.min(fd, r.death); const ttk = (r.death - Math.max(r.first, 0)) / 20; allTtk.push(ttk); (isTank(r.killer) ? tankTtk : atTtk).push(ttk); } }
    if (fh < 1e9) tFirstHit.push(fh / 20); if (fd < 1e9) tFirstDeath.push(fd / 20);
  }
  console.log(`${map.padEnd(18)} ${arr.join('/').padEnd(11)} seeds ${seeds} | vehicles ${nv} died ${all.length} (${(100 * all.length / Math.max(nv, 1)).toFixed(0)}%) | ttk(first impact->death) med ${med(allTtk).toFixed(1)}s mean ${mean(allTtk).toFixed(1)}s | by tank-gun killer med ${med(tankTtk).toFixed(1)}s n=${tankTtk.length} | by other med ${med(atTtk).toFixed(1)}s n=${atTtk.length} | first vehicle hit med ${med(tFirstHit).toFixed(0)}s first veh death med ${med(tFirstDeath).toFixed(0)}s | game len med ${med(dur).toFixed(0)}s`);
}
