// GH-2570 (from the GH-2591 review): every tools `<name>.d.mts` agrees with its plain-Node `<name>.mjs`. The declaration is what a
// strict TypeScript test compiles against; the module is what runs. A name declared but no longer exported compiles and is
// `undefined` at run time (the stale `isEntry` in gates-aggregate.d.mts, and `CORRIDOR_ENTRY_EXEMPT` in validate_income.d.mts,
// gone from its module since PR 671). A name exported but not declared cannot be imported by a typed test, which is how
// locales_en.test.ts came to hide 22 imports behind one `@ts-expect-error`.
//
// The rule, on VALUE exports (interfaces and type aliases have no run-time twin):
//   - every value the .d.mts exports, the .mjs exports;
//   - every value the .mjs exports, the .d.mts declares by name. A declaration may take its type from another module with
//     `typeof import('./x.mjs').y`, and then that module must exist and export `y`;
//   - a .d.mts never says `export * from` (name each export), and every .d.mts has its .mjs.
// Both files are PARSED (the TypeScript compiler's own parser), never imported, so no module's top-level code runs here.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const TOOLS = fileURLToPath(new URL('..', import.meta.url));
type Read = (file: string) => string | null;
const readDisk: Read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : null);

const exported = (n: ts.Node): boolean => ts.canHaveModifiers(n) && (ts.getModifiers(n) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
const isDefault = (n: ts.Node): boolean => ts.canHaveModifiers(n) && (ts.getModifiers(n) ?? []).some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
const isConst = (n: ts.Node): boolean => ts.canHaveModifiers(n) && (ts.getModifiers(n) ?? []).some((m) => m.kind === ts.SyntaxKind.ConstKeyword);
function bindingNames(b: ts.BindingName, out: string[]): void {
  if (ts.isIdentifier(b)) out.push(b.text);
  else for (const e of b.elements) if (!ts.isOmittedExpression(e)) bindingNames(e.name, out);
}

/** The value names a module (or a declaration) exports, and what could not be read. `export * from` is followed in a module and
 *  refused in a declaration. */
export function valueExports(file: string, read: Read, seen: Set<string> = new Set()): { names: Set<string>; problems: string[] } {
  const names = new Set<string>();
  const problems: string[] = [];
  if (seen.has(file)) return { names, problems };
  seen.add(file);
  const text = read(file);
  if (text === null) return { names, problems: [`${file}: no such file`] };
  const declaration = file.endsWith('.d.mts');
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, declaration ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  const typeOnly = new Set<string>();
  for (const st of sf.statements) if (ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)) typeOnly.add(st.name.text);
  // A name declared as a value too (`interface X` beside `declare const X`) is not type-only: `export { X }` exports the value.
  for (const st of sf.statements) {
    if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isEnumDeclaration(st)) && st.name !== undefined) typeOnly.delete(st.name.text);
    if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) { const out: string[] = []; bindingNames(d.name, out); out.forEach((n) => typeOnly.delete(n)); }
  }
  for (const st of sf.statements) {
    if (ts.isExportDeclaration(st)) {
      if (st.isTypeOnly) continue;
      const from = st.moduleSpecifier !== undefined && ts.isStringLiteral(st.moduleSpecifier) ? st.moduleSpecifier.text : null;
      if (st.exportClause === undefined) {
        if (declaration || from === null) { problems.push(`export * from '${from ?? '?'}': name each export`); continue; }
        const r = valueExports(resolve(dirname(file), from), read, seen);
        r.names.forEach((n) => { if (n !== 'default') names.add(n); }); // `export *` never carries a default (ES semantics)
        problems.push(...r.problems);
      } else if (ts.isNamespaceExport(st.exportClause)) {
        names.add(st.exportClause.name.text);
      } else {
        for (const e of st.exportClause.elements) {
          if (e.isTypeOnly) continue;
          if (from === null && typeOnly.has((e.propertyName ?? e.name).text)) continue;
          names.add(e.name.text);
        }
      }
    } else if (ts.isExportAssignment(st)) {
      names.add('default');
    } else if (exported(st)) {
      if (ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) names.add(isDefault(st) ? 'default' : (st.name?.text ?? 'default'));
      else if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) { const out: string[] = []; bindingNames(d.name, out); out.forEach((n) => names.add(n)); }
      else if (ts.isEnumDeclaration(st) && !isConst(st)) names.add(st.name.text);
      else if (ts.isModuleDeclaration(st)) problems.push(`namespace ${st.name.getText(sf)}: not read, declare its members instead`);
    }
  }
  return { names, problems };
}

/** Every `typeof import('<spec>')[.<name>...]` in a declaration: the file it resolves to and the export it names, which is the
 *  FIRST segment of the qualifier (`.a.b` reads export `a`), or null for the whole module. */
function typeofImports(file: string, text: string): { target: string; name: string | null; spec: string }[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const out: { target: string; name: string | null; spec: string }[] = [];
  const first = (q: ts.EntityName): string => (ts.isIdentifier(q) ? q.text : first(q.left));
  const visit = (n: ts.Node): void => {
    if (ts.isImportTypeNode(n) && n.isTypeOf && ts.isLiteralTypeNode(n.argument) && ts.isStringLiteral(n.argument.literal)) {
      const spec = n.argument.literal.text;
      out.push({ target: resolve(dirname(file), spec), name: n.qualifier === undefined ? null : first(n.qualifier), spec });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** What disagrees between `<name>.d.mts` and `<name>.mjs`, one sentence each (empty means they agree). */
export function disagreements(dmts: string, read: Read): string[] {
  const mjs = dmts.replace(/\.d\.mts$/, '.mjs');
  if (read(mjs) === null) return [`${dmts}: declares a module that does not exist (${mjs})`];
  const d = valueExports(dmts, read);
  const m = valueExports(mjs, read);
  const out = [...d.problems.map((p) => `${dmts}: ${p}`), ...m.problems.map((p) => `${mjs}: ${p}`)];
  for (const n of [...d.names].sort()) if (!m.names.has(n)) out.push(`${dmts}: declares ${n}, which the module does not export`);
  for (const n of [...m.names].sort()) if (!d.names.has(n)) out.push(`${dmts}: does not declare ${n}, which the module exports`);
  for (const t of typeofImports(dmts, read(dmts) ?? '')) {
    if (!/^\.\.?\//.test(t.spec) || !t.spec.endsWith('.mjs')) out.push(`${dmts}: typeof import('${t.spec}'): only a relative .mjs module can be checked`);
    else if (read(t.target) === null) out.push(`${dmts}: typeof import('${t.spec}') names a module that does not exist`);
    else if (t.name !== null && !valueExports(t.target, read).names.has(t.name)) out.push(`${dmts}: typeof import('${t.spec}').${t.name}: that module does not export ${t.name}`);
  }
  return out;
}

function declarations(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (e.name !== 'node_modules' && !e.name.startsWith('.') && !e.name.startsWith('dist')) declarations(join(dir, e.name), out);
    } else if (e.name.endsWith('.d.mts')) out.push(join(dir, e.name));
  }
  return out;
}

describe('disagreements reads each way a declaration and its module can part (GH-2570)', () => {
  // A literal in-memory tree: no file on disk is read by these.
  const tree = (files: Record<string, string>): Read => (f) => files[f] ?? null;

  it('agrees when every value is on both sides, and ignores interfaces and type aliases', () => {
    const read = tree({
      '/t/a.d.mts': 'export interface Shape { n: number }\nexport type Id = string;\nexport const N: number;\nexport function f(x: Shape): Id;\n',
      '/t/a.mjs': 'export const N = 1;\nexport function f(x) { return String(x.n); }\n',
    });
    expect(disagreements('/t/a.d.mts', read)).toEqual([]);
  });
  it('names a declared value the module no longer exports (like the stale gates-aggregate helper)', () => {
    const read = tree({ '/t/a.d.mts': 'export function main(): void;\nexport function entryTest(u: string, a?: string): boolean;\n', '/t/a.mjs': 'export function main() {}\n' });
    expect(disagreements('/t/a.d.mts', read)).toEqual(['/t/a.d.mts: declares entryTest, which the module does not export']);
  });
  it('names an exported value the declaration leaves out', () => {
    const read = tree({ '/t/a.d.mts': 'export const A: number;\n', '/t/a.mjs': 'export const A = 1, B = 2;\nexport async function go() {}\n' });
    expect(disagreements('/t/a.d.mts', read)).toEqual(['/t/a.d.mts: does not declare B, which the module exports', '/t/a.d.mts: does not declare go, which the module exports']);
  });
  it('reads renamed and destructured exports, a default, and follows export * in a module', () => {
    const read = tree({
      '/t/a.d.mts': 'export const x: number;\nexport const y: number;\nexport const shown: number;\nexport function sub(): void;\nexport default function d(): void;\n',
      '/t/a.mjs': "const hidden = 1;\nexport const { x, y } = { x: 1, y: 2 };\nexport { hidden as shown };\nexport * from './b.mjs';\nexport default function () {}\n",
      '/t/b.mjs': 'export function sub() {}\n',
    });
    expect(disagreements('/t/a.d.mts', read)).toEqual([]);
  });
  it('refuses export * in a declaration, and a declaration with no module', () => {
    expect(disagreements('/t/a.d.mts', tree({ '/t/a.d.mts': "export * from './b.mjs';\n", '/t/a.mjs': '' }))).toEqual(["/t/a.d.mts: export * from './b.mjs': name each export"]);
    expect(disagreements('/t/gone.d.mts', tree({ '/t/gone.d.mts': 'export const A: number;\n' }))).toEqual(['/t/gone.d.mts: declares a module that does not exist (/t/gone.mjs)']);
  });
  it('checks a typeof import: the module it names must export the name', () => {
    const files = {
      '/t/a.d.mts': "export declare const run: typeof import('./b.mjs').run;\n",
      '/t/a.mjs': "export { run } from './b.mjs';\n",
      '/t/b.mjs': 'export function run() {}\n',
    };
    expect(disagreements('/t/a.d.mts', tree(files))).toEqual([]);
    expect(disagreements('/t/a.d.mts', tree({ ...files, '/t/b.mjs': 'export function walk() {}\n', '/t/a.mjs': 'export const run = 1;\n' }))).toEqual([
      "/t/a.d.mts: typeof import('./b.mjs').run: that module does not export run",
    ]);
  });
  it('reads a whole-module typeof import, a nested one by its first name, and refuses a spec it cannot check (review)', () => {
    const files = {
      '/t/a.d.mts': "export declare const all: typeof import('./b.mjs');\nexport declare const deep: typeof import('./b.mjs').cfg.depth;\n",
      '/t/a.mjs': 'export const all = 1, deep = 2;\n',
      '/t/b.mjs': 'export const cfg = { depth: 1 };\n',
    };
    expect(disagreements('/t/a.d.mts', tree(files))).toEqual([]);
    expect(disagreements('/t/a.d.mts', tree({ ...files, '/t/b.mjs': 'export const depth = 1;\n' }))).toEqual([
      "/t/a.d.mts: typeof import('./b.mjs').cfg: that module does not export cfg",
    ]);
    expect(disagreements('/t/a.d.mts', tree({ ...files, '/t/a.d.mts': "export declare const all: typeof import('node:fs');\nexport declare const deep: typeof import('./b.js').x;\n" }))).toEqual([
      "/t/a.d.mts: typeof import('node:fs'): only a relative .mjs module can be checked",
      "/t/a.d.mts: typeof import('./b.js'): only a relative .mjs module can be checked",
    ]);
  });
  it('does not carry a default through export *, and reads `export { X }` as a value when X is both an interface and a value (review)', () => {
    const read = tree({
      '/t/a.d.mts': 'export function sub(): void;\ninterface Opts { n: number }\ndeclare const Opts: Opts;\nexport { Opts };\n',
      '/t/a.mjs': "export * from './b.mjs';\nexport const Opts = { n: 1 };\n",
      '/t/b.mjs': 'export function sub() {}\nexport default 1;\n',
    });
    expect(disagreements('/t/a.d.mts', read)).toEqual([]);
  });
});

describe('every tools declaration agrees with its module (GH-2570)', () => {
  const files = declarations(TOOLS).sort();

  it('reads the tree (not an empty walk): the known declarations are in it', () => {
    expect(files.map((f) => relative(TOOLS, f))).toEqual(expect.arrayContaining(['is-main.d.mts', 'ci/gates-aggregate.d.mts', 'validate_income.d.mts', 'factory/gatekeeper.d.mts']));
    expect(files.length).toBeGreaterThan(80);
  });

  it('finds no disagreement', () => {
    expect(files.flatMap((f) => disagreements(f, readDisk).map((d) => d.replace(TOOLS, '')))).toEqual([]);
  });
});
