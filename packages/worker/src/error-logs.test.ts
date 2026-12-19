/**
 * GH-2738: no Worker source logs an error it did not make, raw. Since GH-2715 a catch logs `errorSummary(e)` (the name,
 * then the message up to its first quote), never the error object, `e.message`, `String(e)` or `${e}`: a `SyntaxError`
 * from `JSON.parse` on a stored row quotes that row, and a D1 error can quote what it was given.
 *
 * This builds the Worker's own program (packages/worker/tsconfig.json, test files left out) and asks the TYPE CHECKER
 * what reaches a sink. The sinks are every argument of a `console.*` call, and the message of an error the Worker builds
 * (`new Error(...)`, `new AggregateError(errors, message)`: a thrown message is logged by whoever catches it, or by the
 * runtime), and any string the Worker builds with a template or `+` (it is logged, thrown or stored later, past where
 * the checker follows it: the purge's and the cron's AggregateError messages are built that way). A value reaching one is RAW when its type is `unknown`, `any`, or assignable to `Error` (a narrowed `e`, a
 * union with one), wherever it sits in the argument: an object field, a template, `String(e)`, `e.message`. Three uses
 * are not a read of its text and are allowed: `errorSummary(e)` itself, `e.name`, and the `typeof e` / `e instanceof X`
 * tests. AggregateError's first argument is its error list, not text, and is not a sink. A raw error's text read for a
 * classification and kept nowhere (`/UNIQUE/i.test(e instanceof Error ? e.message : String(e))`) reaches no sink.
 *
 * What it cannot see: an error's text copied into a plain `string` before the sink (`const m = e.message; log(m)`), or
 * passed through a helper whose parameter is typed `string`, and a raw value RETHROWN (`throw e`): a rethrow is how an
 * error propagates, so it is not a sink here, and an entry point the runtime calls without a catch (`scheduled()`, a
 * Durable Object's `alarm()`) logs what reaches it whole; cron.ts throws only errors it made (error-logs-sites.test.ts
 * pins it). The specimens below pin what it sees; those two shapes are
 * pinned as the misses they are, so a reader does not take a green run for more than it is.
 */
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('./', import.meta.url));
const TSCONFIG = join(SRC, '../tsconfig.json');
/** An in-memory file in each program that names the type a raw value is compared against. */
const PROBE = join(SRC, '__error_logs_probe.ts');
const PROBE_SRC = 'export declare const probeError: Error;\n';
const SUMMARY = 'errorSummary';
const CONSOLE = new Set(['error', 'warn', 'log', 'info', 'debug', 'trace']);

function parsed(): ts.ParsedCommandLine {
  const read = ts.readConfigFile(TSCONFIG, (p) => ts.sys.readFile(p));
  return ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(TSCONFIG));
}

function programOf(roots: readonly string[], files: ReadonlyMap<string, string>): ts.Program {
  const opts = parsed().options;
  const all = new Map([...files, [PROBE, PROBE_SRC] as const]);
  const host = ts.createCompilerHost(opts, true);
  const getSourceFile = host.getSourceFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  const readFile = host.readFile.bind(host);
  host.getSourceFile = (name, lang, ...rest) => {
    const text = all.get(name);
    return text !== undefined ? ts.createSourceFile(name, text, lang, true) : getSourceFile(name, lang, ...rest);
  };
  host.fileExists = (name) => all.has(name) || fileExists(name);
  host.readFile = (name) => all.get(name) ?? readFile(name);
  return ts.createProgram([...roots, ...all.keys()], opts, host);
}

/** The enclosing function's name (an anonymous one takes its variable's or property's), or `<top>`. */
function fnOf(n: ts.Node): string {
  for (let p: ts.Node | undefined = n.parent; p !== undefined; p = p.parent) {
    if (ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p) || ts.isArrowFunction(p) || ts.isFunctionExpression(p)) {
      const named = p.name ?? (ts.isVariableDeclaration(p.parent) || ts.isPropertyAssignment(p.parent) ? p.parent.name : undefined);
      if (named !== undefined && (ts.isIdentifier(named) || ts.isStringLiteralLike(named))) return named.text;
    }
  }
  return '<top>';
}

/** Every raw error that reaches a sink in `files`, as `file fn: sink <- expression`. */
function rawLogs(program: ts.Program, files: readonly string[]): string[] {
  const checker = program.getTypeChecker();
  const probe = program.getSourceFile(PROBE);
  const decl = probe?.statements[0];
  if (decl === undefined || !ts.isVariableStatement(decl)) throw new Error('the probe did not parse');
  const errorType = checker.getTypeAtLocation(decl.declarationList.declarations[0].name);
  const parts = (t: ts.Type): readonly ts.Type[] => (t.isUnion() ? t.types : [t]);
  const isRaw = (t: ts.Type): boolean =>
    parts(t).some((p) => (p.flags & (ts.TypeFlags.Unknown | ts.TypeFlags.Any)) !== 0 || ((p.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Never)) === 0 && checker.isTypeAssignableTo(p, errorType)));
  const calleeName = (e: ts.Expression): string | null => (ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : null);
  /** A use of a raw value that does not read its text. */
  const allowed = (n: ts.Node): boolean => {
    const p = n.parent;
    if (ts.isPropertyAccessExpression(p) && p.expression === n && p.name.text === 'name') return true;
    if (ts.isTypeOfExpression(p)) return true;
    if (ts.isBinaryExpression(p) && p.left === n && p.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword) return true;
    return false;
  };
  /** `console.error` or `console['error']`: the method, or null. */
  const consoleMethod = (e: ts.Expression): string | null => {
    if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === 'console') return CONSOLE.has(e.name.text) ? e.name.text : null;
    if (ts.isElementAccessExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === 'console' && ts.isStringLiteralLike(e.argumentExpression)) return CONSOLE.has(e.argumentExpression.text) ? e.argumentExpression.text : null;
    return null;
  };
  /** A response body is often `unknown` on purpose (a JSON helper's payload), so there a value is raw only when it is an
   *  Error, or a CAUGHT value: a `catch (e)` binding, or the parameter of a callback given to `.catch(...)`. */
  const caughtOrError = (n: ts.Node): boolean => {
    const t = checker.getTypeAtLocation(n);
    if (parts(t).some((p) => (p.flags & (ts.TypeFlags.Unknown | ts.TypeFlags.Any | ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Never)) === 0 && checker.isTypeAssignableTo(p, errorType))) return true;
    if (!ts.isIdentifier(n)) return false;
    const d = checker.getSymbolAtLocation(n)?.valueDeclaration;
    if (d === undefined) return false;
    if (ts.isVariableDeclaration(d) && ts.isCatchClause(d.parent)) return true;
    const fn = d.parent;
    return ts.isParameter(d) && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && ts.isCallExpression(fn.parent) && ts.isPropertyAccessExpression(fn.parent.expression) && (fn.parent.expression.name.text === 'catch' || (fn.parent.expression.name.text === 'then' && fn.parent.arguments[1] === fn));
  };
  const out: string[] = [];
  for (const file of files) {
    const sf = program.getSourceFile(file);
    if (sf === undefined) throw new Error(`not in the program: ${file}`);
    const strict = (n: ts.Node): boolean => isRaw(checker.getTypeAtLocation(n));
    const scan = (arg: ts.Expression, sink: string, raw: (n: ts.Node) => boolean = strict): void => {
      const walk = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && calleeName(n.expression) === SUMMARY) return;
        // A string built inside a response is read as any built string is: there `unknown` is raw again.
        if (raw !== strict && ts.isTemplateExpression(n)) { for (const span of n.templateSpans) scan(span.expression, sink); return; }
        if (ts.isTypeNode(n)) return;
        if ((ts.isIdentifier(n) || ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n) || ts.isCallExpression(n) || ts.isAwaitExpression(n) || ts.isAsExpression(n) || ts.isParenthesizedExpression(n)) && !allowed(n)) {
          // A name or member being read: `e`, `r.reason`, `x[k]`. A property access whose NAME is the node (the `.message` of
          // `e.message`) is never itself checked; its object is.
          const isMemberName = ts.isPropertyAccessExpression(n.parent) && n.parent.name === n;
          // A name being declared (`(e) => …`'s parameter) is not a read.
          const isDeclared = (ts.isParameter(n.parent) || ts.isVariableDeclaration(n.parent) || ts.isBindingElement(n.parent)) && n.parent.name === n;
          if (!isMemberName && !isDeclared && raw(n)) {
            out.push(`${relative(SRC, file)} ${fnOf(n)}: ${sink} <- ${n.getText(sf).replace(/\s+/g, ' ')}`);
            return;
          }
        }
        ts.forEachChild(n, walk);
      };
      walk(arg);
    };
    const visit = (n: ts.Node): void => {
      const method = ts.isCallExpression(n) ? consoleMethod(n.expression) : null;
      if (ts.isCallExpression(n) && method !== null) {
        for (const a of n.arguments) scan(a, `console.${method}`);
        return;
      } else if ((ts.isNewExpression(n) && n.expression.getText(sf) === 'Response') || (ts.isCallExpression(n) && n.expression.getText(sf) === 'Response.json')) {
        // A response body or its init: what the client is sent.
        for (const a of n.arguments ?? []) scan(a, 'a response', caughtOrError);
        return;
      } else if (ts.isNewExpression(n) && checker.isTypeAssignableTo(checker.getTypeAtLocation(n), errorType)) {
        const name = n.expression.getText(sf);
        (n.arguments ?? []).forEach((a, i) => { if (!(name === 'AggregateError' && i === 0)) scan(a, `new ${name}`); else ts.forEachChild(a, visit); });
        return;
      } else if (ts.isTemplateExpression(n)) {
        // A string built anywhere: it is logged, thrown or stored later, past where the checker can follow it.
        for (const span of n.templateSpans) scan(span.expression, 'a template');
        return;
      } else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken && (checker.getTypeAtLocation(n).flags & ts.TypeFlags.StringLike) !== 0) {
        scan(n.left, 'a string +');
        scan(n.right, 'a string +');
        return;
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return out;
}

/** Not the Worker's: test support that is not a `.test.ts`, reached by neither deployed bundle (pinned below). */
const TEST_SUPPORT: Readonly<Record<string, string>> = {
  'match/fake-do.ts': 'the in-memory Durable Object runtime for the room tests; its errors name a test fixture, never a member',
  'stats-budget.test-helper.ts': 'the /stats budget harness: a thrown route becomes a 599 the test reads',
  'account/write-budget.test-helper.ts': 'the account write-budget harness: a thrown route becomes a 599 the test reads',
};

const spec = (body: string): string => `import { errorSummary } from './match/error-summary';\n${body}\n`;

describe('the raw-error census (specimens, one program)', () => {
  const SPECIMENS: Readonly<Record<string, { src: string; raw: readonly string[] }>> = {
    // Each is red before the fix shape and green after it: the census sees the shape, not a name.
    object: { src: spec('export function f() { try { g(); } catch (e) { console.error("x", e); } } declare function g(): void;'), raw: ['f: console.error <- e'] },
    message: { src: spec('export function f() { try { g(); } catch (e) { console.error("x", e instanceof Error ? e.message : String(e)); } } declare function g(): void;'), raw: ['f: console.error <- e', 'f: console.error <- e'] },
    template: { src: spec('export function f() { try { g(); } catch (e) { console.warn(`x ${e}`); } } declare function g(): void;'), raw: ['f: console.warn <- e'] },
    a_field: { src: spec('export function f() { try { g(); } catch (err) { console.error("x", { err }); } } declare function g(): void;'), raw: ['f: console.error <- err'] },
    a_reason: { src: spec('export function f(r: PromiseRejectedResult) { console.error("x", r.reason); }'), raw: ['f: console.error <- r.reason'] },
    a_promise_catch: { src: spec('export function f(p: Promise<void>) { p.catch((e: unknown) => { console.error("x", e); }); }'), raw: ['f: console.error <- e'] },
    a_typed_error: { src: spec('export function f(e: SyntaxError) { console.error("x", e); }'), raw: ['f: console.error <- e'] },
    a_union: { src: spec('export function f(e: Error | string) { console.error("x", e); }'), raw: ['f: console.error <- e'] },
    an_error_message: { src: spec('export function f(e: unknown) { throw new Error(`x: ${String(e)}`); }'), raw: ['f: new Error <- e'] },
    an_aggregate: { src: spec('export function f(es: unknown[]) { throw new AggregateError(es, es.map((e) => e instanceof Error ? e.message : "").join()); }'), raw: ['f: new AggregateError <- e'] },
    a_built_string: { src: spec('export function f(es: unknown[]) { const named = es.map((e) => `step: ${e instanceof Error ? e.message : String(e)}`); return named; }'), raw: ['f: a template <- e', 'f: a template <- e'] },
    a_concatenation: { src: spec('export function f(e: unknown) { const m = "x: " + String(e); return m; }'), raw: ['f: a string + <- e'] },
    an_element_access: { src: spec('export function f(e: unknown) { console["error"]("x", e); }'), raw: ['f: console.error <- e'] },
    a_response: { src: spec('export function f(p: Promise<Response>) { return p.catch((e: unknown) => new Response(String(e), { status: 599 })); }'), raw: ['f: a response <- e'] },
    a_response_caught: { src: spec('export async function f(p: Promise<Response>) { try { return await p; } catch (e) { return new Response(`failed: ${String(e)}`); } }'), raw: ['f: a response <- e'] },
    a_response_template: { src: spec('export function f(r: PromiseRejectedResult) { return new Response(`failed: ${r.reason}`); }'), raw: ['f: a response <- r.reason'] },
    a_response_then: { src: spec('export function f(p: Promise<Response>) { return p.then((x) => x, (e: unknown) => new Response(String(e))); }'), raw: ['f: a response <- e'] },
    a_response_payload: { src: spec('export function f(x: unknown) { return new Response(JSON.stringify(x)); }'), raw: [] },
    a_response_json: { src: spec('export function f(e: Error) { return Response.json({ error: e.message }); }'), raw: ['f: a response <- e'] },
    // Allowed: a classification that reads the text and keeps none of it (`isCasFailure`, the UNIQUE tests).
    a_classification: { src: spec('export function f(e: unknown) { return /UNIQUE/i.test(e instanceof Error ? e.message : String(e)); }'), raw: [] },
    // Allowed: the summary, the name, the type tests, and an aggregate's list of errors.
    summarised: { src: spec('export function f() { try { g(); } catch (e) { console.error("x", errorSummary(e)); } } declare function g(): void;'), raw: [] },
    a_name: { src: spec('export function f() { try { g(); } catch (e) { console.error("x", { error: e instanceof Error ? e.name : typeof e }); } } declare function g(): void;'), raw: [] },
    an_aggregate_list: { src: spec('export function f(es: unknown[]) { throw new AggregateError(es, `x: ${es.map(errorSummary).join("; ")}`); }'), raw: [] },
    plain_values: { src: spec('export function f(id: string, n: number, o: { status?: number; error?: string }) { console.warn("x", id, n, o); }'), raw: [] },
    // The misses, pinned as misses: a copy into a plain string, and a helper typed `string`.
    miss_a_copy: { src: spec('export function f() { try { g(); } catch (e) { const m: string = e instanceof Error ? e.message : ""; console.error("x", m); } } declare function g(): void;'), raw: [] },
    miss_a_helper: { src: spec('function log(m: string) { console.error("x", m); } export function f(e: Error) { log(e.message); }'), raw: [] },
  };
  const files = new Map(Object.entries(SPECIMENS).map(([k, v]) => [join(SRC, `__error_logs_${k}.ts`), v.src] as const));
  const program = programOf([join(SRC, 'match/error-summary.ts')], files);

  for (const [k, { raw }] of Object.entries(SPECIMENS)) {
    it(k, () => {
      const found = rawLogs(program, [join(SRC, `__error_logs_${k}.ts`)]).map((s) => s.replace(/^\S+ /, ''));
      expect(found).toEqual(raw);
    });
  }
});

describe('no Worker source logs a raw error (GH-2738)', () => {
  const all = parsed().fileNames.filter((f) => !f.endsWith('.test.ts'));
  const files = all.filter((f) => TEST_SUPPORT[relative(SRC, f)] === undefined);
  const program = programOf(all, new Map());

  it('a test-support file is in neither deployed bundle: index.ts (the game Worker) and relay.ts (the relay) never reach it', () => {
    const reached = new Set<string>();
    const from = (file: string): void => {
      if (reached.has(file)) return;
      reached.add(file);
      const sf = program.getSourceFile(file);
      if (sf === undefined) return;
      for (const st of sf.statements) {
        const spec = (ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) && st.moduleSpecifier !== undefined && ts.isStringLiteral(st.moduleSpecifier) ? st.moduleSpecifier.text : null;
        if (spec === null || !spec.startsWith('.')) continue;
        const to = ts.resolveModuleName(spec, file, program.getCompilerOptions(), ts.sys).resolvedModule?.resolvedFileName;
        if (to !== undefined && to.startsWith(SRC)) from(to);
      }
    };
    from(join(SRC, 'index.ts'));
    from(join(SRC, 'relay.ts'));
    expect(reached.size, 'the walk reached the Worker').toBeGreaterThan(100);
    for (const support of Object.keys(TEST_SUPPORT)) {
      expect(all.map((f) => relative(SRC, f)), support).toContain(support);
      expect(reached.has(join(SRC, support)), support).toBe(false);
    }
  });

  it('the census walks the Worker: it sees more than a hundred sources and the console calls in them', () => {
    expect(files.length).toBeGreaterThan(100);
    const calls = files.reduce((n, f) => n + ((program.getSourceFile(f)?.getText().match(/console\.(error|warn)\(/g) ?? []).length), 0);
    expect(calls).toBeGreaterThan(40);
  });

  it('no console line, built error message, built string or response carries a raw error: only errorSummary, a name or a plain value', () => {
    expect(rawLogs(program, files)).toEqual([]);
  });
});
