/**
 * `pnpm listeners:census` (GH-2410): a REPORT-ONLY census of the listeners `packages/app/src` puts on `window`,
 * `document` and `document.body`, read against the disposer contract (CLAUDE.md, "The shell"): anything a screen puts
 * on `window` is taken down by the screen that made it. A missed one has already left a capture-phase `keydown` guard
 * swallowing every game key.
 *
 * It parses each source file with the TypeScript parser (never a regex) and finds every `addEventListener` call whose
 * target is written `window`, `document` or `document.body`, or is a name this file binds to a window or a document (a
 * parameter or variable typed `Window` or `Document`, directly, inside a type such as `Pick<Window, ...>`, or through a
 * type alias in the same file; or a variable initialised from one of those three or from some `x.document`), plus every
 * call of a recognised disposer helper that the file itself declares. Each listener is classified:
 *
 *   removed  a `removeEventListener` in the SAME file on the same target, with the same event and handler expression
 *            (compared as written), and not a different capture flag where both are written as literals (a remove
 *            without `true` does not take down a capture-phase listener);
 *   signal   its options object literal has a `signal` property (an AbortSignal takes it down);
 *   once     its options object literal has `once: true`;
 *   helper   it is registered through one of HELPERS, which pair the add with its removal themselves;
 *   unmatched  none of the above.
 *
 * LIMITS, printed with every reading: it reads one file at a time, so a removal in another module is not seen; a target
 * typed only by an interface of its own (`telemetry/errors.ts`'s `ErrorTarget`) or not typed at all is not seen; targets
 * and handlers are compared by NAME as written, not by binding, so a same-named handler removed in another function
 * pairs, one remove satisfies two adds, and the same handler spelled two ways reads unmatched; an options object
 * passed as a variable is not read for `signal`, `once` or `capture`; `globalThis.`, `self.`, a bare
 * `addEventListener(`, `document.documentElement`, `window.visualViewport` and `matchMedia(...)` are not counted;
 * test files (`*.test.ts`) are skipped.
 * A listener the app means to keep for the page's life (telemetry's `pagehide`, say) reads unmatched: this lists, it
 * does not judge. It exits 0 whatever it finds, and non-zero only when it cannot read the tree.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { isMain } from '../../is-main.mjs';

/** The app's own disposer helpers: a call of one of these registers on the named target and its removal together.
 *  A call counts only in a file that declares the name itself, so another function called `onWindow` is not taken for it. */
export const HELPERS: Readonly<Record<string, { target: string; where: string }>> = {
  onWindow: { target: 'window', where: 'packages/app/src/main.ts (bootBattlefield)' },
};

/** The targets this census counts, as written. */
export const TARGETS: readonly string[] = ['window', 'document', 'document.body'];

export type Verdict = 'removed' | 'signal' | 'once' | 'helper' | 'unmatched';

export interface ListenerSite {
  /** 1-based line of the call. */
  line: number;
  target: string;
  event: string;
  handler: string;
  verdict: Verdict;
  /** Why it is unmatched, or which helper registered it. */
  note: string;
}

const text = (sf: ts.SourceFile, n: ts.Node | undefined): string => (n ? n.getText(sf).replace(/\s+/g, ' ') : '');

/** `true`, `false`, or null when the third argument does not say as a literal. */
function captureOf(sf: ts.SourceFile, opt: ts.Expression | undefined): boolean | null {
  if (opt === undefined) return false;
  if (opt.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (opt.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (ts.isIdentifier(opt) && opt.text === 'undefined') return false;
  if (ts.isObjectLiteralExpression(opt)) {
    if (opt.properties.some((p) => ts.isSpreadAssignment(p))) return null;
    for (const p of opt.properties) {
      if (ts.isPropertyAssignment(p) && text(sf, p.name) === 'capture') {
        if (p.initializer.kind === ts.SyntaxKind.TrueKeyword) return true;
        if (p.initializer.kind === ts.SyntaxKind.FalseKeyword) return false;
        return null;
      }
      if (ts.isShorthandPropertyAssignment(p) && text(sf, p.name) === 'capture') return null;
    }
    return false;
  }
  return null;
}

function hasProp(sf: ts.SourceFile, opt: ts.Expression | undefined, name: string, mustBeTrue: boolean): boolean {
  if (opt === undefined || !ts.isObjectLiteralExpression(opt)) return false;
  return opt.properties.some((p) => {
    if (ts.isShorthandPropertyAssignment(p)) return !mustBeTrue && text(sf, p.name) === name;
    if (!ts.isPropertyAssignment(p) || text(sf, p.name) !== name) return false;
    if (ts.isIdentifier(p.initializer) && p.initializer.text === 'undefined') return false;
    return !mustBeTrue || p.initializer.kind === ts.SyntaxKind.TrueKeyword;
  });
}

interface Call {
  line: number;
  target: string;
  method: string;
  args: readonly ts.Expression[];
}

const WINDOW_OR_DOCUMENT_TYPE = /\b(Window|Document)\b/;

/**
 * The names this file binds to a window or a document, and the helper names it declares. A parameter or variable counts
 * when its type annotation names `Window` or `Document` (also inside `Pick<...>` and the like, or through a type alias
 * declared in this file), or when a variable is initialised from a TARGET or from some `x.document`.
 */
function bindings(sf: ts.SourceFile): { windowLike: Set<string>; declared: Set<string> } {
  const aliases = new Map<string, string>();
  const typed: { name: string; type: string }[] = [];
  const windowLike = new Set<string>();
  const declared = new Set<string>();
  const visit = (n: ts.Node): void => {
    if (ts.isTypeAliasDeclaration(n)) aliases.set(n.name.text, text(sf, n.type));
    if ((ts.isParameter(n) || ts.isVariableDeclaration(n)) && ts.isIdentifier(n.name)) {
      if (n.type) typed.push({ name: n.name.text, type: text(sf, n.type) });
      if (ts.isVariableDeclaration(n)) {
        declared.add(n.name.text);
        const init = n.initializer;
        if (init && (TARGETS.includes(text(sf, init)) || (ts.isPropertyAccessExpression(init) && init.name.text === 'document'))) {
          windowLike.add(n.name.text);
        }
      }
    }
    if (ts.isFunctionDeclaration(n) && n.name) declared.add(n.name.text);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  for (const { name, type } of typed) {
    if (WINDOW_OR_DOCUMENT_TYPE.test(type) || WINDOW_OR_DOCUMENT_TYPE.test(aliases.get(type) ?? '')) windowLike.add(name);
  }
  return { windowLike, declared };
}

/** Every `<target>.addEventListener` / `<target>.removeEventListener` call and every helper call in one source file. */
function calls(sf: ts.SourceFile): { listeners: Call[]; helpers: { line: number; name: string; args: readonly ts.Expression[] }[] } {
  const listeners: Call[] = [];
  const helpers: { line: number; name: string; args: readonly ts.Expression[] }[] = [];
  const { windowLike, declared } = bindings(sf);
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) {
      const callee = n.expression;
      const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
      if (ts.isPropertyAccessExpression(callee)) {
        const method = callee.name.text;
        const target = text(sf, callee.expression);
        if ((method === 'addEventListener' || method === 'removeEventListener') && (TARGETS.includes(target) || windowLike.has(target))) {
          listeners.push({ line, target, method, args: n.arguments });
        }
      } else if (ts.isIdentifier(callee) && Object.prototype.hasOwnProperty.call(HELPERS, callee.text) && declared.has(callee.text)) {
        helpers.push({ line, name: callee.text, args: n.arguments });
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { listeners, helpers };
}

/** The census of one source file's text: every counted listener, in source order. Pure: no file is read. */
export function classifySource(fileName: string, source: string): ListenerSite[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const { listeners, helpers } = calls(sf);
  const removes = listeners.filter((c) => c.method === 'removeEventListener');
  const out: ListenerSite[] = [];
  for (const add of listeners) {
    if (add.method !== 'addEventListener') continue;
    const [ev, fn, opt] = add.args;
    const site = { line: add.line, target: add.target, event: text(sf, ev), handler: text(sf, fn) };
    if (hasProp(sf, opt, 'signal', false)) {
      out.push({ ...site, verdict: 'signal', note: '' });
      continue;
    }
    if (hasProp(sf, opt, 'once', true)) {
      out.push({ ...site, verdict: 'once', note: '' });
      continue;
    }
    const same = removes.filter((r) => r.target === add.target && text(sf, r.args[0]) === site.event && text(sf, r.args[1]) === site.handler);
    const addCapture = captureOf(sf, opt);
    const paired = same.find((r) => {
      const rc = captureOf(sf, r.args[2]);
      return addCapture === null || rc === null || rc === addCapture;
    });
    if (paired) {
      out.push({ ...site, verdict: 'removed', note: `line ${paired.line}` });
    } else if (same.length > 0) {
      out.push({ ...site, verdict: 'unmatched', note: `removed at line ${same[0]!.line} with a different capture flag` });
    } else {
      out.push({ ...site, verdict: 'unmatched', note: 'no removal in this file' });
    }
  }
  for (const h of helpers) {
    const [ev, fn] = h.args;
    out.push({ line: h.line, target: HELPERS[h.name]!.target, event: text(sf, ev), handler: text(sf, fn), verdict: 'helper', note: h.name });
  }
  return out.sort((a, b) => a.line - b.line);
}

/** Every `.ts` source under `dir`, tests and declarations skipped, repo-relative and sorted. */
export function sourceFiles(root: string, dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts')) {
        out.push(path.relative(root, p).split(path.sep).join('/'));
      }
    }
  };
  walk(path.join(root, dir));
  return out.sort();
}

/** The printed reading. */
export function report(byFile: readonly { file: string; sites: readonly ListenerSite[] }[]): string {
  const lines: string[] = [];
  lines.push('listener census (GH-2410): listeners on window, document and document.body in packages/app/src. Report only: exits 0.');
  lines.push(
    `matched: a removeEventListener in the same file (same target, event and handler, no conflicting literal capture flag), a signal option, once: true, or a helper: ${Object.entries(HELPERS)
      .map(([n, h]) => `${n} (${h.where})`)
      .join(', ')}.`
  );
  lines.push(
    'limits: one file at a time (a removal in another module is not seen); a target is counted when written window, document or document.body, or when this file types or initialises the name as a window or document, so an untyped target or one typed by its own interface is not seen; targets and handlers compared by name as written, not binding; an options variable is not read; globalThis., self., bare addEventListener(, document.documentElement, visualViewport and matchMedia(...) not counted; *.test.ts skipped.'
  );
  lines.push('');
  const total: Record<Verdict, number> = { removed: 0, signal: 0, once: 0, helper: 0, unmatched: 0 };
  let files = 0;
  for (const { file, sites } of byFile) {
    if (sites.length === 0) continue;
    files++;
    const un = sites.filter((s) => s.verdict === 'unmatched');
    for (const s of sites) total[s.verdict]++;
    lines.push(`${file}: ${sites.length - un.length} matched, ${un.length} unmatched`);
    for (const s of un) lines.push(`  unmatched ${file}:${s.line}  ${s.target} ${s.event} ${s.handler}  (${s.note})`);
  }
  const matched = total.removed + total.signal + total.once + total.helper;
  lines.push('');
  lines.push(
    `totals: ${files} files, ${matched + total.unmatched} listeners, ${matched} matched (removed ${total.removed}, signal ${total.signal}, once ${total.once}, helper ${total.helper}), ${total.unmatched} unmatched`
  );
  return lines.join('\n');
}

function main(): void {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const byFile = sourceFiles(root, 'packages/app/src').map((file) => ({
    file,
    sites: classifySource(file, fs.readFileSync(path.join(root, file), 'utf8')),
  }));
  console.log(report(byFile));
  process.exitCode = 0;
}

if (isMain(import.meta.url, process.argv[1])) main();
