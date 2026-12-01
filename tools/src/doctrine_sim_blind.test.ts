// GH-1383 slice 2, T1a: the sim never learns a doctrine exists. A doctrine is unit JSON and a runtime catalogue, menu and cap;
// the sim is handed numbers and has no word for where they came from. A token naming one in `packages/sim/src` is a state
// column, a branch or a rule in the wrong layer (the behavioural half, T1b, is `packages/app/src/doctrine-prepass.test.ts`).
// Design: docs/superpowers/specs/2026-11-17-doctrines-design.md §5, T1.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const SIM = join(ROOT, 'packages/sim/src');

/** Block and line comments blanked (newlines kept). A line comment inside a string is not a thing the sim has. */
export function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, '');
}
// Built from pieces so this file does not match its own pattern.
const TOKEN = new RegExp('doctr' + 'ine', 'i');

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}
const files = sources(SIM);
const linesWith = (src: string): number[] => src.split('\n').flatMap((l, i) => (TOKEN.test(l) ? [i + 1] : []));

describe('T1a: no doctrine in the sim', () => {
  it('the walk reaches the whole sim package, tests included', () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.map((f) => relative(SIM, f))).toContain('sim.ts');
    expect(files.map((f) => relative(SIM, f))).toContain('mission.test.ts');
  });

  it('control: WITH comments kept it finds exactly the three comment lines there are today (a stripper that strips everything cannot pass vacuously)', () => {
    const found = files.flatMap((f) => linesWith(readFileSync(f, 'utf8')).map(() => relative(SIM, f))).sort();
    // tunnels.ts:1 (GDD "Ashwar doctrine"), mission.ts (`MissionContext.popCaps` doc: "Doctrine or co-op caps"), mission.test.ts (GDD 5.7 "Raid doctrine").
    expect(found).toEqual(['mission.test.ts', 'mission.ts', 'tunnels.ts']);
  });

  it('with comments stripped, no sim file names one', () => {
    const offenders = files.flatMap((f) => linesWith(stripComments(readFileSync(f, 'utf8'))).map((l) => `${relative(SIM, f)}:${l}`));
    expect(offenders).toEqual([]);
  });

  it('the scanner itself: a code token is caught, a comment one is not, and a stripper that returns nothing is caught by the control', () => {
    expect(linesWith(stripComments('const doctrineId = 0;'))).toEqual([1]);
    expect(linesWith(stripComments('// a doctrine\nconst a = 1; /* doctrine */'))).toEqual([]);
    expect(linesWith('// a doctrine')).toEqual([1]);
  });
});
