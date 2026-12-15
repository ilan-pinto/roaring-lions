/**
 * GH-2283 (part of GH-2043): a REPORT-ONLY census of the keys in `packages/app/src/i18n/en.json` that no source names.
 * It deletes nothing and gates nothing: `pnpm i18n:census` prints the count and the list, and always exits 0 once it has
 * read the tree.
 *
 * Every key falls in exactly one class, the first that applies:
 *
 *   1. `literal`  — some non-test `.ts` file under `packages/app` holds a string literal equal to the key.
 *   2. `outside`  — not named by the app, but named literally elsewhere the game reads: a string value in a `data/**` JSON
 *                   file (formations, cosmetics, hints, audio, units… name catalogue keys; `data/locales/**` is excluded,
 *                   because a translation of a key is not a use of it), or a string literal in another package's non-test
 *                   source.
 *   3. `dynamic`  — matched by a KEY TEMPLATE in app source, with each hole standing for ONE key segment (no dot), and
 *                   every hole's value named somewhere in the tree (as a word in app source, data JSON or another
 *                   package). A key template is a template string (`versus.win.${m}.hint`), a `+` chain
 *                   (`'stores.adds.h.' + key`), or a string literal ending in a dot (`'role.'`, a prefix a later
 *                   concatenation completes). A `const` bound to a string literal in the same file is read as its text,
 *                   so `${P}.h.${k}` with `const P = 'stores.adds'` is `stores.adds.h.{}`.
 *   4. `suspect`  — matched like `dynamic`, but a hole's value is named NOWHERE (`weapon.rocket_pods` once its weapon was
 *                   cut). The template could build it; nothing supplies the value. Listed apart, with the value.
 *   5. `broad`    — matched only if a hole may span several segments (`.+`), or only by a template that STARTS with a hole
 *                   (`{}.{}.move`, which can reach any namespace). Listed apart: where an orphan could hide.
 *   6. `orphan`   — none of the above. An orphan that an app TEST names literally is marked: no shipped code reads it.
 *
 * How dynamic keys are kept from lying, both ways:
 *   - A template only counts when its fixed text contains a dot and at least three letters. So `${x},${y}`,
 *     `${a}.${b}` and a test's `` `tick ${n}` `` are not key templates and cannot swallow the catalogue.
 *   - A template is not a proof that the key is reached, only that it could be. So `dynamic` and `broad` are never
 *     counted as orphans, and never as literal uses either: they are printed with the template and its `file:line`, so
 *     a reader can check a broad pattern by eye.
 *   - What it cannot see: a key assembled from variables with no fixed text that are not same-file string consts
 *     (`t(prefix + id)`, `prefix` a parameter or an import), `.join('.')`/`.concat`, or a key read from a JSON file
 *     outside `data/`. Such a key would be listed as an orphan, falsely. None is known at this PR; the census prints
 *     this caveat.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export interface SourceFile {
  readonly file: string;
  readonly text: string;
}

export interface KeyTemplate {
  /** The template as written, holes shown as `{}`. */
  readonly shape: string;
  readonly file: string;
  readonly line: number;
  /** Each hole is one key segment. */
  readonly exact: RegExp;
  /** Each hole may be several segments. */
  readonly broad: RegExp;
}

export interface Named {
  readonly literals: Set<string>;
  readonly templates: KeyTemplate[];
}

export type KeyClass = 'literal' | 'outside' | 'dynamic' | 'suspect' | 'broad' | 'orphan';

export interface Census {
  readonly total: number;
  readonly byClass: Record<KeyClass, string[]>;
  /** For each dynamic, suspect or broad key, the template that reached it. */
  readonly via: Map<string, KeyTemplate>;
  /** For each suspect key, the hole value that nothing names. */
  readonly unnamedHole: Map<string, string>;
  /** Orphans that an app test names literally. */
  readonly testOnly: Set<string>;
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Never matches: the exact form of a template that starts with a hole. */
const NEVER = /(?!)/;

/** Adjacent fixed strings joined, adjacent holes made one. */
function merge(raw: (string | null)[]): (string | null)[] {
  const out: (string | null)[] = [];
  for (const p of raw) {
    const last = out.length > 0 ? out[out.length - 1] : undefined;
    if (p === '') continue;
    if (p === null && last === null) continue;
    if (p !== null && typeof last === 'string') out[out.length - 1] = last + p;
    else out.push(p);
  }
  return out;
}

/**
 * A list of fixed strings and holes (null) is a key template when its fixed text has a dot and three letters. One that
 * starts with a hole can reach any namespace, so it matches only in the broad form.
 */
function templateOf(raw: (string | null)[], file: string, line: number): KeyTemplate | null {
  const parts = merge(raw);
  if (!parts.includes(null)) return null;
  const fixed = parts.filter((p): p is string => p !== null).join('');
  if (!fixed.includes('.') || (fixed.match(/[A-Za-z]/g) ?? []).length < 3) return null;
  const build = (hole: string) => new RegExp(`^${parts.map((p) => (p === null ? hole : escape(p))).join('')}$`);
  return {
    shape: parts.map((p) => p ?? '{}').join(''),
    file,
    line,
    exact: parts[0] === null ? NEVER : build('([^.]+)'),
    broad: build('.+'),
  };
}

const isPlus = (n: ts.Node): n is ts.BinaryExpression =>
  ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken;

/** `const NAME = 'text'` anywhere in the file; a name bound twice to different text is left a hole. */
function stringConsts(sf: ts.SourceFile): Map<string, string | null> {
  const out = new Map<string, string | null>();
  const visit = (n: ts.Node): void => {
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.initializer !== undefined &&
      (ts.isStringLiteral(n.initializer) || ts.isNoSubstitutionTemplateLiteral(n.initializer)) &&
      ts.isVariableDeclarationList(n.parent) &&
      (n.parent.flags & ts.NodeFlags.Const) !== 0
    ) {
      const prev = out.get(n.name.text);
      out.set(n.name.text, prev === undefined || prev === n.initializer.text ? n.initializer.text : null);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** Every string literal in a TypeScript source, and every key template it builds. */
export function namedIn(src: SourceFile): Named {
  const sf = ts.createSourceFile(src.file, src.text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const literals = new Set<string>();
  const templates: KeyTemplate[] = [];
  const lineOf = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const consts = stringConsts(sf);
  const push = (t: KeyTemplate | null) => {
    if (t) templates.push(t);
  };
  /** A string-building expression as fixed text and holes. */
  const partsOf = (e: ts.Expression): (string | null)[] => {
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return [e.text];
    if (ts.isParenthesizedExpression(e)) return partsOf(e.expression);
    if (isPlus(e)) return [...partsOf(e.left), ...partsOf(e.right)];
    if (ts.isTemplateExpression(e))
      return [e.head.text, ...e.templateSpans.flatMap((s) => [...partsOf(s.expression), s.literal.text])];
    if (ts.isIdentifier(e)) return [consts.get(e.text) ?? null];
    return [null];
  };
  /** Inside a `+` chain or another template, the outermost expression registers the whole. */
  const nested = (n: ts.Node) => isPlus(n.parent) || ts.isTemplateSpan(n.parent) || ts.isParenthesizedExpression(n.parent);
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      literals.add(node.text);
      // A dot-ended literal standing alone is a prefix some concatenation completes elsewhere: `const P = 'role.'`.
      if (node.text.endsWith('.') && !node.text.includes(' ') && !nested(node))
        push(templateOf([node.text, null], src.file, lineOf(node)));
    } else if ((ts.isTemplateExpression(node) || isPlus(node)) && !nested(node)) {
      push(templateOf(partsOf(node), src.file, lineOf(node)));
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { literals, templates };
}

/** Every string value anywhere in a parsed JSON document. */
export function jsonStrings(value: unknown, out = new Set<string>()): Set<string> {
  if (typeof value === 'string') out.add(value);
  else if (Array.isArray(value)) for (const v of value) jsonStrings(v, out);
  else if (value !== null && typeof value === 'object') for (const v of Object.values(value)) jsonStrings(v, out);
  return out;
}

export interface CensusInput {
  readonly keys: readonly string[];
  /** Non-test sources under packages/app. */
  readonly app: readonly SourceFile[];
  /** Test sources under packages/app. */
  readonly appTests: readonly SourceFile[];
  /** Strings named outside the app: data JSON values and other packages' literals. */
  readonly outside: ReadonlySet<string>;
  /** More text whose words name a hole's value (data JSON, other packages, data file names). The app's own sources
   *  and the `outside` strings are always read. */
  readonly corpus?: readonly string[];
}

const words = (text: string, into: Set<string>): void => {
  for (const m of text.matchAll(/[\w-]+/g)) into.add(m[0]);
};

export function census(input: CensusInput): Census {
  const literals = new Set<string>();
  const templates: KeyTemplate[] = [];
  for (const f of input.app) {
    const n = namedIn(f);
    for (const l of n.literals) literals.add(l);
    templates.push(...n.templates);
  }
  const testLiterals = new Set<string>();
  for (const f of input.appTests) for (const l of namedIn(f).literals) testLiterals.add(l);

  const named = new Set<string>();
  for (const f of input.app) words(f.text, named);
  for (const s of input.outside) words(s, named);
  for (const text of input.corpus ?? []) words(text, named);

  const byClass: Record<KeyClass, string[]> = { literal: [], outside: [], dynamic: [], suspect: [], broad: [], orphan: [] };
  const via = new Map<string, KeyTemplate>();
  const unnamedHole = new Map<string, string>();
  const testOnly = new Set<string>();
  for (const key of input.keys) {
    if (literals.has(key)) byClass.literal.push(key);
    else if (input.outside.has(key)) byClass.outside.push(key);
    else {
      let firstExact: { t: KeyTemplate; missing: string } | null = null;
      let reached: KeyTemplate | null = null;
      for (const t of templates) {
        const m = t.exact.exec(key);
        if (!m) continue;
        const missing = m.slice(1).find((v) => !named.has(v));
        if (missing === undefined) {
          reached = t;
          break;
        }
        firstExact ??= { t, missing };
      }
      const broad = reached ?? firstExact?.t ?? templates.find((t) => t.broad.test(key));
      if (reached) {
        byClass.dynamic.push(key);
        via.set(key, reached);
      } else if (firstExact) {
        byClass.suspect.push(key);
        via.set(key, firstExact.t);
        unnamedHole.set(key, firstExact.missing);
      } else if (broad) {
        byClass.broad.push(key);
        via.set(key, broad);
      } else {
        byClass.orphan.push(key);
        if (testLiterals.has(key)) testOnly.add(key);
      }
    }
  }
  return { total: input.keys.length, byClass, via, unnamedHole, testOnly };
}

// ---------------------------------------------------------------------------------------------------------------
// Reading the tree

const SKIP_DIRS = new Set(['node_modules', 'dist', '.turbo', 'coverage']);

function walk(dir: string, accept: (name: string) => boolean): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name) || name.startsWith('dist-')) continue;
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p, accept));
    else if (accept(name)) out.push(p);
  }
  return out;
}

const isTs = (n: string) => n.endsWith('.ts') && !n.endsWith('.d.ts');
const isTest = (n: string) => /\.test\.ts$/.test(n);
const read = (file: string): SourceFile => ({ file, text: readFileSync(file, 'utf8') });

export function readTree(root: string): CensusInput & { readonly files: { app: number; tests: number; data: number; other: number } } {
  const appDir = path.join(root, 'packages/app');
  const keys = Object.keys(JSON.parse(readFileSync(path.join(appDir, 'src/i18n/en.json'), 'utf8')) as Record<string, string>);
  const appFiles = walk(appDir, isTs);
  const app = appFiles.filter((f) => !isTest(f)).map(read);
  const appTests = appFiles.filter((f) => isTest(f)).map(read);

  const outside = new Set<string>();
  const dataFiles = walk(path.join(root, 'data'), (n) => n.endsWith('.json')).filter(
    (f) => !path.relative(root, f).startsWith(`data${path.sep}locales${path.sep}`),
  );
  const corpus: string[] = [];
  for (const f of dataFiles) {
    const text = readFileSync(f, 'utf8');
    jsonStrings(JSON.parse(text), outside);
    corpus.push(text, path.basename(f, '.json'));
  }
  let other = 0;
  for (const pkg of readdirSync(path.join(root, 'packages'))) {
    if (pkg === 'app') continue;
    const src = path.join(root, 'packages', pkg, 'src');
    if (!existsSync(src) || !statSync(src).isDirectory()) continue;
    for (const f of walk(src, (n) => isTs(n) && !isTest(n))) {
      other++;
      const src = read(f);
      corpus.push(src.text);
      for (const l of namedIn(src).literals) outside.add(l);
    }
  }
  return { keys, app, appTests, outside, corpus, files: { app: app.length, tests: appTests.length, data: dataFiles.length, other } };
}

/** The report, as lines. */
export function report(c: Census, root: string, files?: { app: number; tests: number; data: number; other: number }): string[] {
  const rel = (f: string) => path.relative(root, f);
  const out: string[] = [];
  out.push(`en.json census (GH-2283, report only): ${c.total} keys`);
  if (files)
    out.push(
      `  read: ${files.app} app sources, ${files.tests} app tests, ${files.data} data JSON files (data/locales excluded), ${files.other} other package sources`,
    );
  out.push(`  literal in packages/app: ${c.byClass.literal.length}`);
  out.push(`  literal outside the app (data JSON, other packages): ${c.byClass.outside.length}`);
  out.push(`  dynamic (a template, one segment per hole): ${c.byClass.dynamic.length}`);
  out.push(`  SUSPECT (a template could build it, but nothing names its hole value): ${c.byClass.suspect.length}`);
  out.push(`  broad (only a hole spanning segments, or a template starting with a hole): ${c.byClass.broad.length}`);
  out.push(`  ORPHANS (named nowhere): ${c.byClass.orphan.length} (${c.testOnly.size} of them named by an app test only)`);

  const byTemplate = new Map<KeyTemplate, { dynamic: number; broad: number }>();
  for (const k of [...c.byClass.dynamic, ...c.byClass.suspect, ...c.byClass.broad]) {
    const t = c.via.get(k);
    if (!t) continue;
    const row = byTemplate.get(t) ?? { dynamic: 0, broad: 0 };
    if (c.byClass.dynamic.includes(k)) row.dynamic++;
    else row.broad++;
    byTemplate.set(t, row);
  }
  out.push('', 'Templates that reached keys (keys: one segment / broad):');
  for (const [t, n] of [...byTemplate].sort((a, b) => b[1].dynamic + b[1].broad - (a[1].dynamic + a[1].broad)))
    out.push(`  ${String(n.dynamic).padStart(4)} / ${String(n.broad).padStart(3)}  ${t.shape}  (${rel(t.file)}:${t.line})`);

  if (c.byClass.suspect.length > 0) {
    out.push('', 'Suspect keys (likely orphans: the template is live, its value is not):');
    for (const k of c.byClass.suspect)
      out.push(`  ${k}  <- ${c.via.get(k)?.shape ?? '?'}, and nothing names "${c.unnamedHole.get(k) ?? '?'}"`);
  }
  if (c.byClass.broad.length > 0) {
    out.push('', 'Broad keys (check by eye: a broad template may be hiding an orphan):');
    for (const k of c.byClass.broad) out.push(`  ${k}  <- ${c.via.get(k)?.shape ?? '?'}`);
  }
  out.push('', 'Orphans:');
  for (const k of c.byClass.orphan) out.push(`  ${k}${c.testOnly.has(k) ? '  (named by an app test only)' : ''}`);
  out.push(
    '',
    'Not seen by this census: a key built from variables that are not same-file string consts, with no fixed text;',
    "a key built by .join('.') or .concat; or one read from JSON outside data/.",
    'Such a key would show above as an orphan. Delete nothing on this list without reading its callers.',
  );
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const tree = readTree(root);
  console.log(report(census(tree), root, tree.files).join('\n'));
}
