// GH-2282 (part of GH-1406): no module resolves a t() label at MODULE LOAD.
//
// A label resolved while a module is being evaluated freezes in whatever catalogue was active then, and the player's
// catalogue arrives only when `main.ts`'s boot calls `setCatalogue`, after every static import has been evaluated. So a
// table such as `const LABEL = { a: t('x') }` draws English for every player, in every locale, and `?pseudo=1` shows it
// unbracketed. This has shipped twice (docs/agent-notes/shell-and-ui.md, the i18n section). A label table uses getters or
// accessor functions instead: `ui/role.ts`'s `ROLE_LABEL` (a getter per role) and `ui/grade-copy.ts`'s `tierName`.
//
// The guard reads every non-test `.ts` file under packages/app/src with the TypeScript parser, finds each call of the
// catalogue's `t` (by its import binding, so an alias or a namespace import is followed and a local function that
// happens to be named `t` is not), and fails on any call evaluated at module load:
//   - module scope, including inside a top-level object or array literal, a top-level `for`/`if`, or an IIFE's body;
//   - a static class field initializer or a `static {}` block;
//   - a function run on the spot: an IIFE, `.call(...)` / `.apply(...)`, or a CALLBACK handed straight to a call that
//     itself runs at load (`KEYS.map((k) => t(k))`, `Object.fromEntries(...map(...))`): that is how a label table is
//     most likely to come back, so a callback is presumed eager. A module-scope callback that really is deferred (an
//     event listener, a timer) goes in EXEMPT with its reason;
//   - a computed member name or a decorator (`class C { [t('x')]() {} }`, `@d(t('x'))`), which runs when the class or
//     object is evaluated even though it sits on a method.
// A call inside a function declaration or expression, an arrow, a method, a getter, a setter or a constructor runs only
// when called, and passes; so does an INSTANCE field initializer (it runs at construction).
//
// What it cannot see: a module-scope call of a helper that calls t() itself (`const X = roleLabel('aa')`), and `t`
// rebound or passed as a value (`const tr = t`, `KEYS.map(t)`). Those are one step past this parse; the pseudo capture
// pass (`pnpm ui:shots -- --pseudo`) is the instrument for them. None occurs in packages/app/src when this landed.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '..');
const T_MODULE = join(SRC, 'i18n', 't.ts');

/**
 * Files allowed a module-load t() call, each with its reason. Empty: every hit found when the guard landed was moved
 * to an accessor. An entry that stops matching anything fails the guard (see the last test), so it cannot linger.
 */
const EXEMPT: Readonly<Record<string, string>> = {};

export interface Hit {
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

/** True when a node runs only when something calls it, so a t() inside it is not evaluated at module load. */
function isDeferred(node: ts.Node): boolean {
  if (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node) ||
    ts.isConstructorDeclaration(node)
  ) {
    // An immediately invoked function or arrow runs at load: `(() => t('x'))()`, `(function () {}).call(null)`.
    if (immediateCall(node) !== null) return false;
    // A function handed straight to a call is presumed to run when that call runs: `KEYS.map((k) => t(k))`.
    if (ts.isFunctionExpression(node) || ts.isArrowFunction(node)) {
      const host = argumentOf(node);
      if (host !== null) return !atModuleLoad(host);
    }
    return true;
  }
  // An instance field runs at construction; a static one runs at class evaluation, which is module load.
  if (ts.isPropertyDeclaration(node)) return !(ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Static);
  return false;
}

/** The call that invokes `fn` on the spot (`(function () {})()`, `(() => x)()`), or null. */
function immediateCall(fn: ts.Node): ts.CallExpression | null {
  let up = fn.parent;
  let inner: ts.Node = fn;
  while (ts.isParenthesizedExpression(up)) {
    inner = up;
    up = up.parent;
  }
  if (ts.isCallExpression(up) && skipParens(up.expression) === fn) return up;
  // `(function () {}).call(this)` and `.apply(...)`.
  if (
    ts.isPropertyAccessExpression(up) &&
    up.expression === inner &&
    (up.name.text === 'call' || up.name.text === 'apply') &&
    ts.isCallExpression(up.parent) &&
    up.parent.expression === up
  )
    return up.parent;
  return null;
}

/** The call or `new` that `fn` is a direct argument of, or null. */
function argumentOf(fn: ts.Node): ts.CallExpression | ts.NewExpression | null {
  let up = fn.parent;
  while (ts.isParenthesizedExpression(up)) up = up.parent;
  if ((ts.isCallExpression(up) || ts.isNewExpression(up)) && up.arguments?.some((a) => skipParens(a) === skipParens(fn as ts.Expression)))
    return up;
  return null;
}

function skipParens(e: ts.Expression): ts.Expression {
  return ts.isParenthesizedExpression(e) ? skipParens(e.expression) : e;
}

/** Is this call of the catalogue's t() evaluated at module load? */
function atModuleLoad(call: ts.Node): boolean {
  let prev: ts.Node = call;
  for (let n = call.parent; !ts.isSourceFile(n); prev = n, n = n.parent) {
    // A computed name or a decorator runs when its class or object is evaluated, not when its member is called.
    if (ts.isComputedPropertyName(prev) || ts.isDecorator(prev)) continue;
    if (isDeferred(n)) return false;
  }
  return true;
}

/** The local names bound to the catalogue's `t` in this file, and the namespaces that carry it. */
function tBindings(sf: ts.SourceFile, fileName: string, tModule: string): { names: Set<string>; spaces: Set<string> } {
  const names = new Set<string>();
  const spaces = new Set<string>();
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const spec = stmt.moduleSpecifier.text;
    if (!spec.startsWith('.')) continue;
    const target = resolve(dirname(fileName), spec.replace(/\.js$/, ''));
    if (target !== tModule && `${target}.ts` !== tModule) continue;
    const clause = stmt.importClause;
    if (!clause || clause.isTypeOnly || !clause.namedBindings) continue;
    if (ts.isNamespaceImport(clause.namedBindings)) spaces.add(clause.namedBindings.name.text);
    else
      for (const el of clause.namedBindings.elements) {
        if (!el.isTypeOnly && (el.propertyName ?? el.name).text === 't') names.add(el.name.text);
      }
  }
  return { names, spaces };
}

/**
 * Every call of the catalogue's t() in `source` that is evaluated at module load. `fileName` is where the source sits
 * (its imports are resolved from there); `tModule` is the catalogue's path. Also returns how many t() calls it saw in
 * all, so a caller can tell a clean file from one the scan did not understand.
 */
export function moduleLoadCalls(source: string, fileName: string, tModule = T_MODULE): { hits: Hit[]; seen: number } {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const { names, spaces } = tBindings(sf, fileName, tModule);
  const hits: Hit[] = [];
  let seen = 0;
  if (names.size === 0 && spaces.size === 0) return { hits, seen };
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = skipParens(node.expression);
      const isT =
        (ts.isIdentifier(callee) && names.has(callee.text)) ||
        (ts.isPropertyAccessExpression(callee) &&
          callee.name.text === 't' &&
          ts.isIdentifier(callee.expression) &&
          spaces.has(callee.expression.text));
      if (isT) {
        seen++;
        if (atModuleLoad(node)) {
          const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
          hits.push({ file: fileName, line: line + 1, text: node.getText(sf).slice(0, 80) });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { hits, seen };
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

/** A planted file in the app's own `ui/` directory, so its relative import resolves to the real catalogue. */
const PLANT = join(SRC, 'ui', 'planted.ts');
const scan = (source: string) => moduleLoadCalls(source, PLANT);

describe('GH-2282: no t() label is resolved at module load', () => {
  describe('the scan catches what it must (red first)', () => {
    it('a top-level label', () => {
      const { hits } = scan(`import { t } from '../i18n/t';\nexport const TITLE = t('menu.title');\n`);
      expect(hits.map((h) => h.line)).toEqual([2]);
    });

    it('a top-level table literal: an object and an array', () => {
      const src = [
        "import { t } from '../i18n/t';",
        'export const LABELS = { a: t(\'role.aa\'), b: { deep: t(\'role.apc\') } };',
        "export const LIST = [t('role.drone'), t('role.ifv')];",
      ].join('\n');
      expect(scan(src).hits.map((h) => h.line)).toEqual([2, 2, 3, 3]);
    });

    it('module-scope statements, an aliased or namespace import, an IIFE and a static class field', () => {
      const src = [
        "import { t as tr } from '../i18n/t';",
        "import * as i18n from '../i18n/t';",
        'const OUT: string[] = [];',
        "for (const k of ['a']) OUT.push(tr(k));",
        "export const NS = i18n.t('x');",
        "export const IIFE = (() => tr('y'))();",
        "export class Card { static readonly HEAD = tr('z'); }",
        "export class Box { static { OUT.push(tr('w')); } }",
      ].join('\n');
      expect(scan(src).hits.map((h) => h.line)).toEqual([4, 5, 6, 7, 8]);
    });
  });

  it('review: a callback run at load, .call/.apply, a computed name, a decorator and a .js import', () => {
    const src = [
      "import { t } from '../i18n/t.js';",
      "export const L = ['a'].map((k) => t(k));",
      "export const M = Object.fromEntries(Object.entries({ a: 'x' }).map(([r, k]) => [r, t(k)]));",
      "export const C = (function () { return t('c'); }).call(null);",
      "export class K { [t('k')](): void {} }",
      "export const O = { get [t('o')](): string { return ''; } };",
      "export class D { @dec(t('d')) f = 1; }",
      'declare function dec(s: string): (a: unknown, b: unknown) => void;',
    ].join('\n');
    expect(scan(src).hits.map((h) => h.line)).toEqual([2, 3, 4, 5, 6, 7]);
  });

  describe('the scan passes what it must', () => {
    it("a getter table such as ui/role.ts's ROLE_LABEL, functions, arrows, methods and instance fields", () => {
      const src = [
        "import { t } from '../i18n/t';",
        "const KEYS: Record<string, string> = { aa: 'role.aa' };",
        'export const ROLE_LABEL: Record<string, string> = {};',
        'for (const [role, key] of Object.entries(KEYS)) {',
        '  Object.defineProperty(ROLE_LABEL, role, { get: () => t(key), enumerable: true });',
        '}',
        "export const TABLE = { get title(): string { return t('menu.title'); } };",
        "export function label(): string { return t('a'); }",
        "export const lazy = (): string => t('b');",
        "export const fnExpr = function (): string { return t('c'); };",
        "export class C { readonly own = t('d'); m(): string { return t('e'); } static make(): string { return t('f'); } }",
        "export function withDefault(s = t('g')): string { return s; }",
        "export function later(keys: string[]): string[] { return keys.map((k) => t(k)); }",
        "export const onLoad = (): void => { [1].forEach(() => t('h')); };",
      ].join('\n');
      const { hits, seen } = scan(src);
      expect(hits).toEqual([]);
      expect(seen).toBe(11);
    });

    it('a local function that is merely named t is not the catalogue', () => {
      const src = "const t = (k: string): string => k;\nexport const X = t('not.a.label');\n";
      expect(scan(src)).toEqual({ hits: [], seen: 0 });
    });
  });

  it('the app source resolves no t() label at module load', () => {
    const files = sourceFiles(SRC);
    let seen = 0;
    let withT = 0;
    const hits: Hit[] = [];
    for (const f of files) {
      const r = moduleLoadCalls(readFileSync(f, 'utf8'), f);
      seen += r.seen;
      if (r.seen > 0) withT++;
      for (const h of r.hits) if (!(relative(SRC, h.file) in EXEMPT)) hits.push({ ...h, file: relative(SRC, h.file) });
    }
    // The scan read the app, not an empty list: 405 files, 110 of them calling t() about 1,800 times, when it landed.
    expect(files.length).toBeGreaterThan(300);
    expect(withT).toBeGreaterThan(80);
    expect(seen).toBeGreaterThan(1000);
    expect(hits).toEqual([]);
  });

  it('every exemption still names a file that has a module-load call', () => {
    for (const file of Object.keys(EXEMPT)) {
      const r = moduleLoadCalls(readFileSync(join(SRC, file), 'utf8'), join(SRC, file));
      expect(r.hits.length, `${file} no longer needs its exemption`).toBeGreaterThan(0);
    }
  });
});
