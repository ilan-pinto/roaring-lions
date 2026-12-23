// GH-1383 slice 2, T7: ONE reader of a faction's doctrine file. A room's menu, cap, purse and prices come from
// `MatchWorld.doctrineBySide` (built by `packages/app/src/doctrine-prepass.ts`); a file that reads the base
// `doctrines` record for itself shows a menu or a price the runtime is not running the day a room carries a pick.
// Design: docs/superpowers/specs/2026-11-17-doctrines-design.md §5, T7.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const ROOTS = ['packages/app/src', 'tools/src'];

/** The source with `//` and block comments blanked (strings are left: a quoted `doctrines[` is a reader's own risk). */
export function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`\\])\/\/[^\n]*/g, (_m, pre: string) => pre);
}
// Built from pieces so this file does not match its own pattern.
const WORD = 'doctr' + 'ines';
const INDEXED = new RegExp(`\\b${WORD}\\s*\\[`, 'g');

const hits = (src: string, re: RegExp): number => stripComments(src).match(re)?.length ?? 0;

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.(ts|tsx|mjs)$/.test(name)) out.push(p);
  }
  return out;
}
const files = [...ROOTS.flatMap((r) => sources(join(ROOT, r))), ...readdirSync(join(ROOT, 'tools')).filter((n) => n.endsWith('.mjs')).map((n) => join(ROOT, 'tools', n))].map((p) => relative(ROOT, p).replaceAll('\\', '/'));
const isTest = (f: string): boolean => /\.test\.(ts|tsx)$/.test(f);

/** The files allowed to INDEX the base record, each with why. A demotion assertion below fails when one stops reading it. */
const INDEXED_ALLOWED: Readonly<Record<string, string>> = {
  'packages/app/src/doctrine-prepass.ts': 'the one reader',
  'packages/app/src/doctrine-prepass.test.ts': 'the one reader\'s test: its literal oracles read the base files',
  'tools/src/doctrine_balance.test.ts': 'the balance gate\'s own test resolves each pick against its base file, data and not a room',
};
/** The non-test files that MENTION the base record in code (an import, a namespace, a re-export), each with why: an alias (`const d = doctrines; d[x]`, `(doctrines as T)[x]`)
 *  is invisible to the indexed pattern, so the import is the thing counted. Every one reads a BASE file for a reason that is not a room's menu. */
const IMPORTERS_ALLOWED: Readonly<Record<string, string>> = {
  'packages/app/src/doctrine-prepass.ts': 'the one reader',
  'packages/app/src/net/content-digest.ts': 'the shipped base files are in `Content` (the network hash of every room), as data and not as a side\'s menu',
  'packages/app/src/ui/stores-adds-view.ts': 'the Store lists the KDF base menu: a brigade shop, no room, no side',
  'tools/src/store/threat-table.ts': 'the Store\'s threat-table generator reads every base menu for the enemies a player can meet (GH-2802): data, no room',
  'tools/src/backtest/versus-probe.ts': 'the sweep harness lays an in-memory override over the base files before a world is built, and prints the start values; every read of a ROOM goes through the world',
  'tools/validate_data.mjs': 'the data gate reads the base files to check them: data, no room',
  'tools/validate_doctrine.mjs': 'the doctrine gate (P1-P10) reads the base files to check the picks against them: data, no room',
  'tools/src/large_map_verify.ts': 'a map-size verifier reads the base caps it is sizing a map against',
  'tools/src/rujm_sawda_verify.ts': 'a map verifier reads the base caps it is sizing a map against',
};
/** Any mention of the identifier in CODE (comments stripped): a named import in either quote style, `import * as D` then `D.<it>`, a re-export, a cast, an alias. */
const IMPORT = new RegExp(`\\b${WORD}\\b`, 'g');

describe('T7: one reader of a doctrine file', () => {
  it('the scanner sees an indexed read, a dotted read, and ignores a comment (the controls)', () => {
    expect(hits(`const m = ${WORD}[faction].menu;`, INDEXED)).toBe(1);
    expect(hits(`import { a, ${WORD}, b } from '@lions/data';`, IMPORT)).toBe(1);
    expect(hits(`import { a } from "@lions/data"; const x = (${WORD} as any)['kdf'];`, IMPORT)).toBe(1); // a cast, a double-quoted import
    expect(hits(`import * as D from '@lions/data'; D.${WORD}.kdf.menu;`, IMPORT)).toBe(1); // a namespace import
    expect(hits(`export { ${WORD} } from '@lions/data';`, IMPORT)).toBe(1); // a re-export
    expect(hits(`// ${WORD} in a comment`, IMPORT)).toBe(0);
    expect(hits(`// a comment naming ${WORD}[faction]\n/* and ${WORD}[x] */ const a = 1;`, INDEXED)).toBe(0);
    expect(hits('', INDEXED)).toBe(0);
  });

  it('the walk reaches the app and the tools (a walk of nothing passes every check below)', () => {
    expect(files.length).toBeGreaterThan(500);
    expect(files).toContain('packages/app/src/net/match-world.ts');
    expect(files).toContain('tools/src/net/snapshot-witness.ts');
    expect(files).toContain('tools/src/backtest/versus-probe.ts');
  });

  it('no file indexes the base record except the pre-pass, its test and the balance gate\'s test', () => {
    const offenders = files.filter((f) => hits(readFileSync(join(ROOT, f), 'utf8'), INDEXED) > 0 && INDEXED_ALLOWED[f] === undefined);
    expect(offenders).toEqual([]);
  });

  it('every allowed file still reads it (delete the exemption the day it does not)', () => {
    for (const f of Object.keys(INDEXED_ALLOWED)) expect(hits(readFileSync(join(ROOT, f), 'utf8'), INDEXED), f).toBeGreaterThan(0);
    for (const f of Object.keys(IMPORTERS_ALLOWED)) expect(hits(readFileSync(join(ROOT, f), 'utf8'), IMPORT), f).toBeGreaterThan(0);
  });

  it('no non-test file mentions the base record in code except the nine named (an alias or a cast cannot hide a read)', () => {
    const offenders = files.filter((f) => !isTest(f) && hits(readFileSync(join(ROOT, f), 'utf8'), IMPORT) > 0 && IMPORTERS_ALLOWED[f] === undefined);
    expect(offenders).toEqual([]);
  });
});
