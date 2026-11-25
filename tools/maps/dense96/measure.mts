import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseMap } from '../../../packages/data/src/map.ts';
import { measureVersus } from '../../src/map_visibility.ts';
import { meshesOf, billOf, centreBill, densestWindow } from '../../src/map_triangles.ts';
import { verifyLargeMap } from '../../src/large_map_verify.ts';

const DIR = process.env.DENSE96_OUT ?? join(tmpdir(), 'dense96-out');
const control = JSON.parse(readFileSync(new URL('../../../data/maps/milh_flats.json', import.meta.url), 'utf8'));
const ctl = billOf(meshesOf(control)).perPass;
const perTile = new Set(['wall', 'fence', 'hesco', 't_wall', 'sandbag_wall', 'sandbag_post']);
for (const k of process.argv.slice(2)) {
  const m = JSON.parse(readFileSync(`${DIR}/${k}.json`, 'utf8'));
  const json = m.json;
  const map = parseMap(json);
  const by: Record<string, { n: number; tiles: number }> = {};
  for (const s of map.structures) { (by[s.type] ??= { n: 0, tiles: 0 }); by[s.type].n++; by[s.type].tiles += s.tiles.length; }
  const sym: Record<string, number> = {};
  for (const r of json.rows) for (const c of r) sym[c] = (sym[c] ?? 0) + 1;
  let cov = 0; for (let t = 0; t < 9216; t++) if (map.cover[t] > 0) cov++;
  const bt = Object.entries(by).filter(([t]) => !perTile.has(t)).reduce((a, [, v]) => a + v.tiles, 0);
  console.log(`== ${k}: structures ${map.structures.length} ${JSON.stringify(by)}`);
  console.log(`   symbols ${JSON.stringify(sym)}`);
  console.log(`   cover ${(100 * cov / 9216).toFixed(1)}%  building tiles ${bt} (${(100 * bt / 9216).toFixed(2)}%)`);
  {
    const vb = (t: number) => map.blocked[t] !== 0 || map.boulder[t] !== 0;
    const seen = new Uint8Array(9216); const s0 = json.markers.versus_0; const q = [s0[1] * 96 + s0[0]]; seen[q[0]] = 1;
    while (q.length) { const t = q.pop() as number; const x = t % 96, y = (t - x) / 96; for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) { const a = x + dx, b = y + dy; if (a < 0 || b < 0 || a > 95 || b > 95) continue; const u = b * 96 + a; if (!seen[u] && !vb(u)) { seen[u] = 1; q.push(u); } } }
    let n = 0; for (let t = 0; t < 9216; t++) if (json.rows[Math.floor(t / 96)][t % 96] === '=') { const x = t % 96, y = (t - x) / 96; if ([[1,0],[-1,0],[0,1],[0,-1]].some(([dx, dy]) => { const a = x + dx, b = y + dy; return a >= 0 && b >= 0 && a < 96 && b < 96 && seen[b * 96 + a]; })) n++; }
    console.log(`   wall tiles 4-adjacent to wheeled ground: ${n}`);
  }
  const towns = Object.keys(json.zones).filter((z) => z === 'town' || z.startsWith('village'));
  const scoring = m.rules.income_zones.map((z: { zone: string }) => z.zone);
  const v = await measureVersus(map, { towns, scoring: scoring.filter((z: string) => !towns.includes(z)) });
  console.log(`   visibility ${JSON.stringify(v.facts)}`);
  console.log(`   visibility failures ${JSON.stringify(v.failures)}`);
  const meshes = meshesOf(json, map);
  const whole = billOf(meshes).perPass, centre = centreBill(meshes, 96, 48).perPass, dense = densestWindow(meshes, 96, 48);
  console.log(`   triangles/pass: control ${ctl}, whole ${whole}, centre48 ${centre}, densest48 ${dense.bill.perPass} at ${dense.x0},${dense.y0}`);
  const spec = { size: 96, maxBuiltShare: 0.03, visibility: { towns }, routesPerEnd: 0, income: { zones: m.rules.income_zones.length, perMin: 300 }, coverShare: [0.1, 0.14] as const, crossings: m.crossings, antiDiagonal: k === 'b', lone: ['centre', 'saddle_gate'].filter((n) => json.markers[n] && json.markers[n][0] === 47), triangles: { window: 48, control: 'milh_flats' } };
  try {
    const r = verifyLargeMap(json, m.rules, spec as never);
    console.log(`   verify facts ${JSON.stringify(r.facts)}`);
    for (const f of r.failures) console.log(`   VERIFY FAIL: ${f}`);
  } catch (e) { console.log(`   verify threw ${e}`); }
}
