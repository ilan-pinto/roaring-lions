// `pnpm realism [-- --out=<file.md>]`: the realism checks over the shipped data (realism.ts), with the lead's rulings in
// exceptions.json applied. REPORT ONLY: it exits 0 whatever it reads, 1 only when it cannot read its inputs (a register
// that fails `registerProblems` included), and it writes nothing but --out.
// `pnpm realism -- --check-records` instead reads each cited issue's comments through `gh api` (read only) and checks
// that every ruling's record exists with its excerpt verbatim; it exits 1 on any miss. It needs `gh`, so it is not in CI.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ANCHORS, COLUMN_RANGE_ROWS, MANUAL_SKILLS, MUNITIONS_TABLE_HEADER, anchor, applyExceptions, explosionRows, formatRealism, infantryRows, recordProblems, registerProblems, rulingsOf, tableAfter, vehicleRows, type MunitionClass, type Register, type UnitDoc } from './realism';
import { emitterFireTiles } from './emitter-fire';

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

function checkRecords(register: Register): void {
  const issues = [...new Set(rulingsOf(register).flatMap((r) => r.ruling.records.map((x) => x.issue)))];
  const comments = new Map<string, { created_at: string; body: string | null }[]>();
  for (const issue of issues) {
    const n = issue.slice('GH-'.length);
    const pages = JSON.parse(execFileSync('gh', ['api', '--paginate', '--slurp', `repos/ilan-pinto/roaring-lions/issues/${n}/comments`], { encoding: 'utf8', maxBuffer: 64 << 20 })) as { created_at: string; body: string | null }[][];
    comments.set(issue, pages.flat());
  }
  const problems = recordProblems(register, comments);
  for (const p of problems) console.error(`realism: record: ${p}`);
  const total = register.exceptions.length + register.bounds.length;
  console.log(`realism: ${problems.length === 0 ? 'every record found verbatim' : `${problems.length} record problem(s)`} (${total} rulings, ${issues.length} issues read)`);
  if (problems.length) process.exit(1);
}

function main(argv: string[]): void {
  const out = argv.find((a) => a.startsWith('--out='))?.slice('--out='.length);
  const vehicleSkill = read('.claude/skills/vehicle-movement/SKILL.md');
  const tile = anchor(vehicleSkill, ANCHORS.tile_m);
  const tileM = tile ? tile[0] : null;
  const munitions = JSON.parse(read('data/vfx/munitions.json')) as { classes: Record<string, MunitionClass> };
  const all = units();
  const physics = read('.claude/skills/explosion-physics/references/physics.md');
  const columnRanges: Record<string, readonly [number, number]> = {};
  for (const [key, row] of Object.entries(COLUMN_RANGE_ROWS)) {
    const r = anchor(physics, ANCHORS[key as keyof typeof COLUMN_RANGE_ROWS]);
    if (r && r.length === 2) columnRanges[row] = [r[0], r[1]];
    else console.error(`realism: the ${key} range was not found in explosion-physics/references/physics.md; its row keeps the [est.] point`);
  }
  const rows = [
    ...explosionRows(tableAfter(read('.claude/skills/explosion-physics/references/munitions-table.md'), MUNITIONS_TABLE_HEADER), munitions.classes, tileM, columnRanges, emitterFireTiles(munitions.classes, (id) => JSON.parse(read(`data/vfx/${id}.json`)) as ReturnType<Parameters<typeof emitterFireTiles>[1]>)),
    ...vehicleRows(vehicleSkill, all, tileM),
    ...infantryRows(read('.claude/skills/infantry-movement/SKILL.md'), all, tileM),
    ...MANUAL_SKILLS,
  ];
  const register = JSON.parse(read('tools/src/realism/exceptions.json')) as unknown;
  const problems = registerProblems(register);
  if (problems.length) throw new Error(`tools/src/realism/exceptions.json:\n  ${problems.join('\n  ')}`);
  if (argv.includes('--check-records')) return checkRecords(register as Register);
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
