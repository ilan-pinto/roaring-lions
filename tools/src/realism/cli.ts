// `pnpm realism [-- --out=<file.md>]`: the realism checks over the shipped data (realism.ts), with the lead's rulings in
// exceptions.json applied. REPORT ONLY: it exits 0 whatever it reads, 1 only when it cannot read its inputs (a register
// that fails `registerProblems` included), and it writes nothing but --out.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ANCHORS, MANUAL_SKILLS, MUNITIONS_TABLE_HEADER, anchor, applyExceptions, explosionRows, formatRealism, infantryRows, registerProblems, tableAfter, vehicleRows, type MunitionClass, type Register, type UnitDoc } from './realism';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

function units(): UnitDoc[] {
  const out: UnitDoc[] = [];
  for (const side of readdirSync(join(ROOT, 'data/units'), { withFileTypes: true })) {
    if (!side.isDirectory()) continue;
    for (const f of readdirSync(join(ROOT, 'data/units', side.name))) if (f.endsWith('.json')) out.push(JSON.parse(read(`data/units/${side.name}/${f}`)) as UnitDoc);
  }
  return out;
}

function main(argv: string[]): void {
  const out = argv.find((a) => a.startsWith('--out='))?.slice('--out='.length);
  const vehicleSkill = read('.claude/skills/vehicle-movement/SKILL.md');
  const tile = anchor(vehicleSkill, ANCHORS.tile_m);
  const tileM = tile ? tile[0] : null;
  const munitions = JSON.parse(read('data/vfx/munitions.json')) as { classes: Record<string, MunitionClass> };
  const all = units();
  const rows = [
    ...explosionRows(tableAfter(read('.claude/skills/explosion-physics/references/munitions-table.md'), MUNITIONS_TABLE_HEADER), munitions.classes, tileM),
    ...vehicleRows(vehicleSkill, all, tileM),
    ...infantryRows(read('.claude/skills/infantry-movement/SKILL.md'), all, tileM),
    ...MANUAL_SKILLS,
  ];
  const register = JSON.parse(read('tools/src/realism/exceptions.json')) as unknown;
  const problems = registerProblems(register);
  if (problems.length) throw new Error(`tools/src/realism/exceptions.json:\n  ${problems.join('\n  ')}`);
  const { exceptions, bounds } = register as Register;
  const applied = applyExceptions(rows, exceptions);
  const text = formatRealism(applied.rows, { awaiting: applied.unmatched, bounds });
  process.stdout.write(text);
  if (tileM === null) console.error('realism: the "1 tile = N m" line was not found in vehicle-movement/SKILL.md; every converted row is manual');
  if (out) writeFileSync(out, text);
}

try {
  main(process.argv.slice(2));
} catch (err) {
  console.error(`realism: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
  process.exit(1);
}
