// GH-3223: report only. `pnpm perf:affordable` prints, for every mission with resources, what `affordableSet` finds at
// `target_minutes` and beside it at the time limit; `-- --mission=<id>` lists the orders. The MiB are the files'
// pictures (`glb-pictures.ts`), not a reading of the game: `pnpm perf:memory` is that. It reads the files under
// `assets/meshes/`; once missions load smaller copies (GH-3179), pass `-- --meshes=assets/meshes-half`.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MissionJson } from '@lions/sim';
import { RIGGED_UNIT_MESHES, riggedUnitFiles, VEHICLE_UNIT_MESHES } from '../../../packages/app/src/mesh-catalogue';
import { kdfUnlockGate } from '../../../packages/economy/src/store-input';
import { affordableSet, type AffordableSet, type UnitRow } from './affordable-set';
import { HALF_PICTURES, parseReportArgs, pictureFile, sourceLine } from './affordable-set-args';
import { glbPictureBytes } from './glb-pictures';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const json = <T>(...p: string[]): T => JSON.parse(readFileSync(path.join(REPO, ...p), 'utf8')) as T;

type Unit = UnitRow & Parameters<typeof kdfUnlockGate>[0];
const units = readdirSync(path.join(REPO, 'data/units/kdf'))
  .sort()
  .map((f) => json<Unit>('data/units/kdf', f));
const byId = new Map(units.map((u) => [u.id, u]));

const exists = (p: string): boolean => existsSync(path.resolve(REPO, p));
const args = parseReportArgs(process.argv.slice(2), (p) => exists(p) && statSync(path.resolve(REPO, p)).isDirectory());
/** Types with a file the chosen folder has no copy of. */
const readFull = new Set<string>();

function mib(id: string): number {
  const files = id in VEHICLE_UNIT_MESHES ? [VEHICLE_UNIT_MESHES[id]] : id in RIGGED_UNIT_MESHES ? riggedUnitFiles(id, 'all') : [];
  return (
    files.reduce((n, f) => {
      const file = pictureFile(args.meshes, f, exists);
      if (file !== `${args.meshes}/${f}`) readFull.add(id);
      return n + glbPictureBytes(readFileSync(path.resolve(REPO, file)));
    }, 0) /
    (1024 * 1024)
  );
}

const only = args.mission;
const missions = readdirSync(path.join(REPO, 'data/missions'))
  .filter((f) => f.endsWith('.json'))
  .map((f) => json<MissionJson & { target_minutes: number; time_limit_s: number }>('data/missions', f))
  .filter((m) => m.resources !== undefined && (only === undefined || m.id === only));
if (missions.length === 0) throw new Error(`no mission with resources matches ${only ?? '(all)'}`);

const rows = missions.map((mission) => {
  const at = (horizonS: number, lines: 'one' | 'unlimited' = 'one'): AffordableSet =>
    affordableSet({
      mission,
      units,
      gateOf: (id, bought) => {
        const u = byId.get(id);
        return u === undefined ? undefined : kdfUnlockGate(u, bought);
      },
      mib,
      horizonS,
      lines,
    });
  const target = at(mission.target_minutes * 60);
  const limit = at(mission.time_limit_s);
  // Would a second camp change either reading?
  const linesMatter =
    at(mission.target_minutes * 60, 'unlimited').ordersMiB > target.ordersMiB ||
    at(mission.time_limit_s, 'unlimited').ordersMiB > limit.ordersMiB;
  return { id: mission.id, targetS: mission.target_minutes * 60, limitS: mission.time_limit_s, target, limit, linesMatter };
});
rows.sort((a, b) => b.target.netMiB - a.target.netMiB || a.id.localeCompare(b.id));

const cell = (r: AffordableSet, horizonS: number): string =>
  `+${r.netMiB.toFixed(0).padStart(3)} MiB  ${String(r.orders.length).padStart(2)} orders  ${String(r.spent).padStart(4)}/${String(r.budget).padEnd(4)}  last out ${String(Math.ceil(r.finishS)).padStart(3)}/${horizonS} s`;

console.log(sourceLine(args.meshes, [...readFull], exists(HALF_PICTURES)));
console.log('Standard, every income zone held from the start, one of each, nothing else bought. Picture MiB from the files:');
console.log('an estimate over a fresh account, not a reading. spent/budget in logistics.\n');
console.log(`${'mission'.padEnd(30)} ${'at target_minutes'.padEnd(58)} at the time limit`);
for (const r of rows) console.log(`${r.id.padEnd(30)} ${cell(r.target, r.targetS).padEnd(58)} ${cell(r.limit, r.limitS)}`);
console.log(`\nA second camp would change ${rows.filter((r) => r.linesMatter).length} of ${rows.length} missions.`);

if (only !== undefined) {
  for (const [label, r] of [['target_minutes', rows[0].target], ['time limit', rows[0].limit]] as const) {
    console.log(`\n${label}: queue, in order`);
    for (const o of r.orders) {
      console.log(`  ${o.id.padEnd(20)} ${String(o.logistics).padStart(4)} logistics  ${o.buildS} s  ${o.mib.toFixed(1)} MiB${o.needsBuying ? '  (bought)' : ''}`);
    }
    console.log(`  fielded by a bought upgrade: ${r.swappedIn.join(', ') || 'none'}; no longer fielded: ${r.swappedOut.join(', ') || 'none'}`);
  }
}
