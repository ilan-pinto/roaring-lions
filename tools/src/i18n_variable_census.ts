// GH-2325: the census of chrome strings that reach a DOM text sink through a
// VARIABLE. REPORT-ONLY. It exits 0 whatever it finds, it is never a gate, and
// `validate:ui` does not run it. Parent: GH-1406.
//
//   cd tools && npx tsx src/i18n_variable_census.ts          per-file counts, then the total
//   cd tools && npx tsx src/i18n_variable_census.ts --list   also every finding, one a line,
//       file:line:var:"literal" -> sink@line, then every exclusion and every
//       literal-bound variable that went into a call other than t()
//   --root=<dir>   census another checkout (it reads <dir>/packages/app/src)
// (tsx is a dependency of @lions/tools, so `npx tsx` resolves from tools/; from
// the repo root use `tools/node_modules/.bin/tsx`.) No package.json script, on
// purpose: this is a report, not a step anyone runs by habit.
//
// WHY. `validate:i18n` (tools/validate_i18n.mjs) is a line regex anchored on a
// quote right after the sink: `el.textContent = 'Deploy'` is caught, and
// `const label = 'Deploy'; el.textContent = label;` is not (blind spot 2 in that
// file's header). This census reads the same files as a parsed program and
// counts that second shape. It does not change what the gate passes.
//
// WHAT IT WALKS. Exactly the gate's files, by importing the gate's own walk
// (`walkChromeFiles`): every `.ts` under `packages/app/src`, minus `*.test.ts`
// and `sandbox-help.ts` (dev-tool console text). Each file is parsed and bound
// as a ONE-FILE TypeScript program (`noLib`, `noResolve`), so an identifier is
// matched to its declaration by the compiler's own scope rules, not by name.
//
// SOURCES (a "literal bound to a variable"). A string literal, or a template
// literal with no `${}`, that is
//   - the initializer of a variable, a parameter default or a destructuring
//     default whose name is a plain identifier: `const v = 'X'`, `let v = 'X'`,
//     `function f(v = 'X')`, `{ v = 'X' } = o`;
//   - the right-hand side of `v = 'X'`, `v += 'X'`, `v ??= 'X'` or `v ||= 'X'`
//     on such a variable;
//   - either branch of a conditional, `c ? 'X' : 'Y'`, and either operand of
//     `??`, `||` or `+`: `opts.label ?? 'Untitled'`, `name || 'Unknown unit'`,
//     `'Deploy ' + n`. Only the LITERAL operands are sources; a side that is not
//     a literal contributes nothing (these nest: `a ? 'X' : b ?? 'Y'`).
//   Parentheses, `as`, `satisfies` and `!` around a literal are looked through.
//   A template literal WITH a `${}` is never a source (see LIMITS).
//
// SINKS. `.textContent`, `.innerText`, `.innerHTML`, `.title`, `.placeholder`,
// `.ariaLabel`, each by `=` or by the compound `+=` (`el.innerHTML += x`);
// `setAttribute('title' | 'placeholder' |
// 'aria-label', v)`; and an object-literal property NAMED `textContent`,
// `innerText` or `innerHTML` (`Object.assign(el, { textContent: v })`; none
// ships today). An object property named `text`, `title` or `label` is NOT a
// sink: the app has no shared DOM helper taking `{ text, title }` (the two
// `el(tag, cls, text?)` helpers are file-local functions, which is
// inter-procedural flow, below), and those names are used ~170 times for plain
// data. `.title =` is counted although it can be a data object's field: that is
// a named false-positive source, not a filter.
//
// FLOW. From each read of a source variable, the value is followed upward
// through parentheses, `as`/`satisfies`/`!`, a conditional's branch, `+`
// concatenation, `??`, `||`, `&&` (right side), the comma operator (right
// side), and a template literal's `${}`. It stops at
//   - a call ARGUMENT: `t(...)` is counted as "reached t()" (a key, not chrome)
//     and never reported; any other call is counted as "into a call" and not
//     followed (no inter-procedural flow);
//   - a property or method access ON the variable (`a.trim()`, `a.length`,
//     `a.split(' ')`): the flow ends there and is NOT counted as "into a call";
//   - the CONDITION of a conditional (`a ? t('x') : t('y')`): the value tested
//     is not the value rendered;
//   - the sinks above (a finding);
//   - `const w = v` / `w = v` (an ALIAS): w's reads are followed in turn, any
//     number of hops, same file;
//   - anything else (a return, an array element, a property value, a
//     comparison): not followed.
//
// EXCLUSIONS, each counted and printed, never silent:
//   E1 `no-words`: the literal, with `${}` and `<tags>` removed, has no run of
//      three Latin letters, /[A-Za-z]{3,}/ -- the gate's own WORDS rule, so the
//      two instruments agree on what prose is. Drops '', ' ', '—', '×', '1×',
//      '%', '·' and also 'OK' and 'Go' (as the gate does).
//   E2 `i18n-ok`: the sink's line carries the gate's own `i18n-ok` tag.
//   (The walk's own two exclusions, `*.test.ts` and `sandbox-help.ts`, are the
//   gate's and are not counted here.)
//
// LIMITS (what it cannot see; a clean run is not proof):
//   - same file only: an exported const read in another file is invisible;
//   - no inter-procedural flow: a literal passed to a helper that assigns it to
//     a sink (`el('p', cls, label)`, `panel({ title })`) is "into a call";
//   - no property flow: a class field (`this.label = 'X'`), an object or table
//     entry (`LABELS[k]`, `{ low: 'Low' }`), or a value returned from a
//     function is not a source;
//   - no element access sinks (`el['title'] = v`) and no `insertAdjacentHTML`,
//     `append(v)`, `createTextNode(v)` or `new Option(v)`;
//   - a template literal with a `${}` is never a source, though it is the
//     commonest form chrome takes: a `const s` initialised by a template such
//     as `${n} units lost` and then assigned to a sink is not counted; words
//     are seen only when they are a literal operand of `+`;
//   - a call stops the flow, so `String(v)` hides a literal (counted as into a
//     call) and `v.toUpperCase()` hides it uncounted; any call that is not `t`
//     is assumed not to translate;
//   - one count per SOURCE literal that reaches at least one sink, however many
//     sinks it reaches (`--list` names each sink).
//
// Falsified in i18n_variable_census.test.ts, and by the mutation named in the
// commit that added it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { walkChromeFiles } from '../validate_i18n.mjs';
import { isMain } from '../is-main.mjs';

/** A property ASSIGNED a value that the DOM renders as text. */
export const SINK_PROPERTIES: ReadonlySet<string> = new Set([
  'textContent',
  'innerText',
  'innerHTML',
  'title',
  'placeholder',
  'ariaLabel',
]);
/** `setAttribute(name, v)` names that render as text. */
export const SINK_ATTRIBUTES: ReadonlySet<string> = new Set(['title', 'placeholder', 'aria-label']);
/** Object-literal property names that are unambiguously DOM text (see header). */
export const SINK_OBJECT_KEYS: ReadonlySet<string> = new Set(['textContent', 'innerText', 'innerHTML']);
/** The translator. A value that reaches it as an argument is a key, not chrome. */
export const TRANSLATE = 't';
/** E1: the gate's own "has words" rule (validate_i18n.mjs `WORDS`). */
const WORDS = /[A-Za-z]{3,}/;
/** E2: the gate's own escape hatch. */
const OK = /i18n-ok/;

export interface SinkSite {
  sink: string;
  line: number;
}
export interface Finding {
  file: string;
  line: number;
  variable: string;
  literal: string;
  sinks: SinkSite[];
}
export interface Excluded {
  rule: 'no-words' | 'i18n-ok';
  line: number;
  variable: string;
  literal: string;
}
/** A literal-bound variable whose value went into a call that is not `t()`. */
export interface IntoCall {
  line: number;
  variable: string;
  callee: string;
}
export interface FileReport {
  file: string;
  findings: Finding[];
  excluded: Excluded[];
  /** Literal-bound variables a read of which reached `t()` (a key). */
  reachedT: number;
  intoCall: IntoCall[];
  parseErrors: string[];
}

type Outcome =
  | { kind: 'sink'; sink: string; node: ts.Node }
  | { kind: 't' }
  | { kind: 'call'; callee: string }
  | { kind: 'alias'; symbol: ts.Symbol }
  | { kind: 'none' };

function unwrap(e: ts.Expression): ts.Expression {
  let x = e;
  while (
    ts.isParenthesizedExpression(x) ||
    ts.isAsExpression(x) ||
    ts.isSatisfiesExpression(x) ||
    ts.isNonNullExpression(x) ||
    ts.isTypeAssertionExpression(x)
  ) {
    x = x.expression;
  }
  return x;
}

/** An initializer's operand under one of these is a source in its own right. */
const SOURCE_OPERATORS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.PlusToken,
]);

/** The literal sources inside an initializer or assigned value. */
function literalsOf(e: ts.Expression): (ts.StringLiteral | ts.NoSubstitutionTemplateLiteral)[] {
  const x = unwrap(e);
  if (ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) return [x];
  if (ts.isConditionalExpression(x)) return [...literalsOf(x.whenTrue), ...literalsOf(x.whenFalse)];
  if (ts.isBinaryExpression(x) && SOURCE_OPERATORS.has(x.operatorToken.kind)) {
    return [...literalsOf(x.left), ...literalsOf(x.right)];
  }
  return [];
}

function propName(n: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  return undefined;
}

/** Assignments whose right-hand literal becomes a source of the variable on the left. */
const ASSIGN_OPERATORS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.EqualsToken,
  ts.SyntaxKind.PlusEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
]);

function isAssign(k: ts.SyntaxKind): boolean {
  return ASSIGN_OPERATORS.has(k);
}

/** Where does the value at `n` go next? One hop up the tree at a time. */
function flow(n: ts.Expression, checker: ts.TypeChecker): Outcome {
  const p = n.parent;
  if (
    ts.isParenthesizedExpression(p) ||
    ts.isAsExpression(p) ||
    ts.isSatisfiesExpression(p) ||
    ts.isNonNullExpression(p) ||
    ts.isTypeAssertionExpression(p)
  ) {
    return flow(p, checker);
  }
  if (ts.isConditionalExpression(p)) {
    return p.condition === n ? { kind: 'none' } : flow(p, checker);
  }
  if (ts.isTemplateSpan(p) && p.expression === n) return flow(p.parent, checker);
  if (ts.isBinaryExpression(p)) {
    const op = p.operatorToken.kind;
    // `=` and the compound `+=` both put the value in a sink (`el.textContent += a`).
    if (op === ts.SyntaxKind.EqualsToken || op === ts.SyntaxKind.PlusEqualsToken) {
      if (p.right !== n) return { kind: 'none' };
      const lhs = p.left;
      if (ts.isPropertyAccessExpression(lhs) && SINK_PROPERTIES.has(lhs.name.text)) {
        return { kind: 'sink', sink: `.${lhs.name.text}`, node: p };
      }
      if (ts.isIdentifier(lhs)) {
        const s = checker.getSymbolAtLocation(lhs);
        return s ? { kind: 'alias', symbol: s } : { kind: 'none' };
      }
      return { kind: 'none' };
    }
    if (op === ts.SyntaxKind.PlusToken || op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.BarBarToken) {
      return flow(p, checker);
    }
    if ((op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.CommaToken) && p.right === n) {
      return flow(p, checker);
    }
    return { kind: 'none' };
  }
  if (ts.isCallExpression(p) && p.arguments.some((a) => a === n)) {
    const callee = p.expression;
    if (ts.isIdentifier(callee) && callee.text === TRANSLATE) return { kind: 't' };
    if (
      ts.isPropertyAccessExpression(callee) &&
      callee.name.text === 'setAttribute' &&
      p.arguments[1] === n
    ) {
      const name = p.arguments[0] ? unwrap(p.arguments[0]) : undefined;
      if (name && (ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) && SINK_ATTRIBUTES.has(name.text)) {
        return { kind: 'sink', sink: `setAttribute('${name.text}')`, node: p };
      }
    }
    return { kind: 'call', callee: callee.getText().slice(0, 40) };
  }
  if (ts.isPropertyAssignment(p) && p.initializer === n) {
    const k = propName(p.name);
    if (k !== undefined && SINK_OBJECT_KEYS.has(k)) return { kind: 'sink', sink: `{ ${k} }`, node: p };
    return { kind: 'none' };
  }
  if (ts.isVariableDeclaration(p) && p.initializer === n && ts.isIdentifier(p.name)) {
    const s = checker.getSymbolAtLocation(p.name);
    return s ? { kind: 'alias', symbol: s } : { kind: 'none' };
  }
  return { kind: 'none' };
}

/** One-file program, so the checker binds names by real scope without reading anything else. */
function bind(fileName: string, text: string): { sf: ts.SourceFile; checker: ts.TypeChecker; diagnostics: readonly ts.Diagnostic[] } {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const host: ts.CompilerHost = {
    getSourceFile: (f) => (f === fileName ? sf : undefined),
    getDefaultLibFileName: () => 'lib.d.ts',
    writeFile: () => undefined,
    getCurrentDirectory: () => '',
    getCanonicalFileName: (f) => f,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    fileExists: (f) => f === fileName,
    readFile: () => undefined,
  };
  const program = ts.createProgram({ rootNames: [fileName], options: { noLib: true, noResolve: true, types: [] }, host });
  return { sf, checker: program.getTypeChecker(), diagnostics: program.getSyntacticDiagnostics(sf) };
}

interface Binding {
  name: string;
  sources: (ts.StringLiteral | ts.NoSubstitutionTemplateLiteral)[];
  reads: ts.Identifier[];
  /** Reads that are the value of a `{ v }` shorthand: the property is named `v`. */
  shorthands: ts.ShorthandPropertyAssignment[];
}

/** The census of one file's source text. Pure: the test feeds it literals. */
export function censusSource(file: string, text: string): FileReport {
  const report: FileReport = { file, findings: [], excluded: [], reachedT: 0, intoCall: [], parseErrors: [] };
  const { sf, checker, diagnostics } = bind(file, text);
  for (const d of diagnostics) {
    const pos = d.start !== undefined ? sf.getLineAndCharacterOfPosition(d.start).line + 1 : 0;
    report.parseErrors.push(`${file}:${pos}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);
  }
  const lineOf = (n: ts.Node): number => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const lines = text.split('\n');

  const bindings = new Map<ts.Symbol, Binding>();
  const entry = (s: ts.Symbol, name: string): Binding => {
    let b = bindings.get(s);
    if (!b) {
      b = { name, sources: [], reads: [], shorthands: [] };
      bindings.set(s, b);
    }
    return b;
  };

  const visit = (node: ts.Node): void => {
    if (
      (ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node)) &&
      ts.isIdentifier(node.name)
    ) {
      const s = checker.getSymbolAtLocation(node.name);
      if (s) {
        const b = entry(s, node.name.text);
        if (node.initializer) b.sources.push(...literalsOf(node.initializer));
      }
    } else if (ts.isBinaryExpression(node) && isAssign(node.operatorToken.kind) && ts.isIdentifier(node.left)) {
      const s = checker.getSymbolAtLocation(node.left);
      if (s) entry(s, node.left.text).sources.push(...literalsOf(node.right));
    } else if (ts.isShorthandPropertyAssignment(node)) {
      const s = checker.getShorthandAssignmentValueSymbol(node);
      if (s) entry(s, node.name.text).shorthands.push(node);
    } else if (ts.isIdentifier(node)) {
      const p = node.parent;
      const isDeclName =
        (ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p)) && p.name === node;
      const isWrite = ts.isBinaryExpression(p) && p.left === node && isAssign(p.operatorToken.kind);
      const isPropName =
        (ts.isPropertyAccessExpression(p) && p.name === node) ||
        ((ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && p.name === node);
      if (!isDeclName && !isWrite && !isPropName) {
        const s = checker.getSymbolAtLocation(node);
        if (s) entry(s, node.text).reads.push(node);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  // Follow every read of a symbol; aliases are followed in turn (visited set).
  const sinksOf = (root: ts.Symbol): { sinks: SinkSite[]; t: boolean; calls: string[] } => {
    const out: SinkSite[] = [];
    let t = false;
    const calls: string[] = [];
    const seen = new Set<ts.Symbol>();
    const todo: ts.Symbol[] = [root];
    while (todo.length > 0) {
      const s = todo.pop();
      if (!s || seen.has(s)) continue;
      seen.add(s);
      const b = bindings.get(s);
      if (!b) continue;
      for (const r of b.reads) {
        const o = flow(r, checker);
        if (o.kind === 'sink') out.push({ sink: o.sink, line: lineOf(o.node) });
        else if (o.kind === 't') t = true;
        else if (o.kind === 'call') calls.push(o.callee);
        else if (o.kind === 'alias') todo.push(o.symbol);
      }
      for (const sh of b.shorthands) {
        if (SINK_OBJECT_KEYS.has(sh.name.text)) out.push({ sink: `{ ${sh.name.text} }`, line: lineOf(sh) });
      }
    }
    return { sinks: out, t, calls };
  };

  for (const [s, b] of bindings) {
    if (b.sources.length === 0) continue;
    const { sinks, t, calls } = sinksOf(s);
    if (t) report.reachedT += 1;
    const firstLine = lineOf(b.sources[0] ?? sf);
    if (calls.length > 0) report.intoCall.push({ line: firstLine, variable: b.name, callee: [...new Set(calls)].join(', ') });
    if (sinks.length === 0) continue;
    const live = sinks.filter((k) => !OK.test(lines[k.line - 1] ?? ''));
    for (const lit of b.sources) {
      const prose = lit.text.replace(/<[^>]+>/g, '');
      if (!WORDS.test(prose)) {
        report.excluded.push({ rule: 'no-words', line: lineOf(lit), variable: b.name, literal: lit.text });
        continue;
      }
      if (live.length === 0) {
        report.excluded.push({ rule: 'i18n-ok', line: lineOf(lit), variable: b.name, literal: lit.text });
        continue;
      }
      report.findings.push({ file, line: lineOf(lit), variable: b.name, literal: lit.text, sinks: live });
    }
  }
  report.findings.sort((a, b) => a.line - b.line);
  return report;
}

export const ROOT = join(import.meta.dirname, '..', '..');

export function runCensus(root: string = ROOT): FileReport[] {
  return walkChromeFiles(root).map((f) => {
    try {
      return censusSource(f, readFileSync(join(root, f), 'utf8'));
    } catch (err) {
      return { file: f, findings: [], excluded: [], reachedT: 0, intoCall: [], parseErrors: [`${f}: ${String(err)}`] };
    }
  });
}

const clip = (s: string): string => JSON.stringify(s.length > 60 ? `${s.slice(0, 57)}...` : s);

export function formatReport(reports: FileReport[], list: boolean): string {
  const out: string[] = [];
  const hit = reports.filter((r) => r.findings.length > 0).sort((a, b) => b.findings.length - a.findings.length || a.file.localeCompare(b.file));
  out.push('i18n variable census (GH-2325) -- REPORT ONLY, never a gate');
  out.push('chrome literals reaching a DOM text sink through a variable, without t():');
  for (const r of hit) out.push(`  ${String(r.findings.length).padStart(4)}  ${r.file}`);
  const total = hit.reduce((n, r) => n + r.findings.length, 0);
  const sum = (f: (r: FileReport) => number): number => reports.reduce((n, r) => n + f(r), 0);
  out.push(`total: ${total} finding(s) in ${hit.length} file(s), of ${reports.length} file(s) walked`);
  const rule = (k: Excluded['rule']) => sum((r) => r.excluded.filter((e) => e.rule === k).length);
  out.push(`excluded: ${rule('no-words')} no-words (E1, /[A-Za-z]{3,}/ absent), ${rule('i18n-ok')} i18n-ok (E2)`);
  out.push(`not followed: ${sum((r) => r.reachedT)} literal-bound variable(s) reached t() (keys), ${sum((r) => r.intoCall.length)} went into another call (out of scope)`);
  const errors = reports.flatMap((r) => r.parseErrors);
  out.push(`parse errors: ${errors.length}`);
  for (const e of errors) out.push(`  ${e}`);
  if (list) {
    out.push('');
    for (const r of hit) {
      for (const f of r.findings) {
        const sinks = f.sinks.map((s) => `${s.sink}@${s.line}`).join(', ');
        out.push(`${f.file}:${f.line}:${f.variable}:${clip(f.literal)} -> ${sinks}`);
      }
    }
    out.push('');
    out.push('excluded:');
    for (const r of reports) for (const e of r.excluded) out.push(`  [${e.rule}] ${r.file}:${e.line}:${e.variable}:${clip(e.literal)}`);
    out.push('into a call that is not t() (not followed; the first source line):');
    for (const r of reports) for (const c of r.intoCall) out.push(`  ${r.file}:${c.line}:${c.variable} -> ${c.callee}(...)`);
  }
  return out.join('\n');
}

if (isMain(import.meta.url, process.argv[1])) {
  try {
    const rootArg = process.argv.find((a) => a.startsWith('--root='));
    const root = rootArg ? rootArg.slice('--root='.length) : ROOT;
    console.log(formatReport(runCensus(root), process.argv.includes('--list')));
  } catch (err) {
    console.log(`i18n variable census failed to run: ${String(err)}`);
  }
  process.exitCode = 0;
}
