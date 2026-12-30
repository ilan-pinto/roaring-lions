/**
 * GH-2416: every read of an incoming request body in the Worker goes through `readCapped` (read-capped.ts), which pulls
 * at most the cap plus one chunk. `req.text()` and its kin buffer a streamed body whole before anything can measure it.
 *
 * This builds the Worker's own program (packages/worker/tsconfig.json, test files left out) and asks the TYPE CHECKER,
 * not a name list, where a request's body can be touched. GH-2436 widened it from PR 2426's first cut, which matched
 * the type's NAME and missed ten escapes (the specimens below marked `escape`). A request is any value whose type is
 * ASSIGNABLE to `Request` (a subtype, a union member, a type parameter bounded by one), and it is flagged at:
 * - a property or element access of text, json, arrayBuffer, formData, blob, bytes, body or clone (a clone tees the
 *   body), on a request or on a supertype of Request with one of those as a METHOD (`Body`, or a structural
 *   `{ text(): Promise<string> }`): a read through an upcast is a read all the same. An element access counts by the
 *   key's type, so `req[k]` with `const k = 'text'` or `k: keyof Request` is a read;
 * - the same names destructured from one: a variable, a parameter, or an assignment pattern;
 * - `new` of anything that makes a Request, given a request (it re-wraps the body): `Request`, `globalThis.Request`, an alias;
 * - a request FLOWING where its type is no longer Request: an argument to a parameter not typed Request (a
 *   structural helper, `Reflect.get`, `object`), a cast (`as unknown`), or an annotated upcast. Past that point the
 *   checker cannot see the read, so the flow itself is the finding. `fetch(req)` and `readCapped(req, n)` keep it a
 *   Request and are not listed.
 * A response's `res.text()` is a different type and is not listed. The specimens pin what the matcher sees.
 *
 * `any` is the one way past it, by design: a request typed `any` (`req as any`, `const a: any = req`, a `sink(x: any)`) is
 * not a request to the checker, and a matcher that flagged every `any` would flag everything. The gate for that family is
 * `@typescript-eslint/no-explicit-any` at `error` (eslint.config.mjs), with no inline disable in the Worker's sources; both
 * are pinned below, so relaxing the lint fails here and not silently.
 *
 * Exemptions are pinned by SITE, never by count: the enclosing function, the route literal of the nearest `if` that
 * names one, and the read's own text compared by identity, not layout (whitespace, a trailing comma and the quote style
 * are ignored), so a formatter's pass changes no exemption. Changing an exempt read (the DO's /join `req.json()` swapped for an uncapped
 * `req.arrayBuffer()`) fails, as does a new read in an exempt file and an exemption whose site is gone.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('./', import.meta.url));
const TSCONFIG = join(SRC, '../tsconfig.json');
const WATCHED = new Set(['text', 'json', 'arrayBuffer', 'formData', 'blob', 'bytes', 'body', 'clone']);
/** The one file allowed to touch a request's body. */
const READER = 'read-capped.ts';
/** An in-memory file in each program that names the two types the matcher compares against. */
const PROBE = join(SRC, '__body_reads_probe.ts');
const PROBE_SRC = 'export declare const probeRequest: Request;\n';

const EXEMPT: Readonly<Record<string, { sites: readonly string[]; reason: string }>> = {
  'match/match-room.ts': {
    sites: ['route /create: req.json', 'route /join: req.json', 'createPublic: req.json'],
    reason:
      "the Durable Object's internal /create, /join and /create-public: only match/routes.ts calls the first two, and only the queue's mint " +
      '(queue/mint.ts) the third, each with a body the Worker builds itself; match/routes.ts forwards nothing else to a room',
  },
  'queue/test-kit.ts': {
    sites: ['fetch: req.json'],
    reason: "the casual queue's test harness: its fake room stub reads the mint's body; tests only, nothing the Worker ships imports it",
  },
  'match/routes.ts': {
    sites: ["handleMatch: new Request('https://room/ws', req)"],
    reason: "the /ws upgrade forwarded to the room, `new Request('https://room/ws', req)`: a GET, so there is no body to re-wrap",
  },
  'feedback-triage.ts': {
    sites: ['readActionBody: req.text'],
    reason: 'the triage action body (behind the /stats session, with a content-length check); exempt until the open chat-report PR (PR 1502) that edits this file settles',
  },
};

/** A read's text by identity, not layout: whitespace only where it separates two words, no trailing comma, one quote style. */
export const canonical = (text: string): string =>
  text
    .replace(/"/g, "'")
    .replace(/,\s*(?=[)\]}])/g, '')
    .replace(/\s+/g, (m: string, at: number, all: string) => (/\w/.test(all[at - 1] ?? '') && /\w/.test(all[at + m.length] ?? '') ? ' ' : ''));

function parsed(): ts.ParsedCommandLine {
  const read = ts.readConfigFile(TSCONFIG, (p) => ts.sys.readFile(p));
  return ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(TSCONFIG));
}
/** A program over `roots` plus the in-memory `files` (the probe always among them). */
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

/** The enclosing function's name (an anonymous one takes its variable's or property's), and the route literal of the
 *  nearest `if` whose condition names one (`'/join'`): the key an exemption is pinned by. */
function siteOf(n: ts.Node): string {
  let route: string | null = null;
  for (let p: ts.Node | undefined = n.parent; p !== undefined; p = p.parent) {
    if (route === null && ts.isIfStatement(p)) {
      const lit = (function find(e: ts.Node): string | null {
        if (ts.isStringLiteralLike(e) && e.text.startsWith('/')) return e.text;
        return ts.forEachChild(e, find) ?? null;
      })(p.expression);
      if (lit !== null) route = lit;
    }
    if (ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p) || ts.isArrowFunction(p) || ts.isFunctionExpression(p)) {
      const named = p.name ?? (ts.isVariableDeclaration(p.parent) || ts.isPropertyAssignment(p.parent) ? p.parent.name : undefined);
      if (named !== undefined && (ts.isIdentifier(named) || ts.isStringLiteralLike(named))) return route === null ? named.text : `${named.text} ${route}`;
    }
  }
  return route ?? '(top level)';
}

/** Each place `f` touches a request body, as `site: text`. */
function bodyReads(f: ts.SourceFile, checker: ts.TypeChecker, request: ts.Type): string[] {
  /** `any`, `unknown` and `never` say nothing: `never` is assignable to everything, `any` is the lint's business. */
  const isAny = (t: ts.Type): boolean => (t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never)) !== 0;
  const parts = (t: ts.Type): readonly ts.Type[] => (t.isUnion() ? t.types : [t]);
  /** It is a request: some member of the type is assignable to Request (`any` is not: that is the lint's business). */
  const isRequestType = (t: ts.Type): boolean => !isAny(t) && parts(t).some((p) => !isAny(p) && (p.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) === 0 && checker.isTypeAssignableTo(p, request));
  const isRequest = (n: ts.Node): boolean => isRequestType(checker.getTypeAtLocation(n));
  /** It may be a request read through an upcast: a supertype of Request with a watched METHOD (`Body`, `{ text(): ... }`).
   *  A watched plain property is not enough: `RequestInit` has `body`, and a fetch stub's `init.body` is the Worker's own
   *  outgoing body. A request upcast to `RequestInit` is caught where it flows (below). */
  const mayBeRequest = (n: ts.Node): boolean => {
    const t = checker.getNonNullableType(checker.getTypeAtLocation(n));
    if (isRequestType(t)) return true;
    const readsBody = (p: ts.Type): boolean =>
      [...WATCHED].some((w) => {
        const prop = p.getProperty(w);
        return prop !== undefined && checker.getTypeOfSymbol(prop).getCallSignatures().length > 0;
      });
    return parts(t).some((p) => !isAny(p) && checker.isTypeAssignableTo(request, p) && readsBody(p));
  };
  /** A destination that still sees a Request: `any`, or a member that is one (`RequestInfo`, `T extends Request`). */
  const keepsRequest = (t: ts.Type): boolean => (t.flags & ts.TypeFlags.Any) !== 0 || isRequestType(t);
  /** A key whose type may be a watched name: `'text'`, a `const`, `keyof Request`. A key the checker cannot narrow to
   *  literals does not compile against Request under strict (the specimens compile, below), so literals are all it meets. */
  const watchedKey = (key: ts.Expression): boolean => parts(checker.getTypeAtLocation(key)).some((p) => p.isStringLiteral() && WATCHED.has(p.value));
  const out: string[] = [];
  const at = (n: ts.Node, text: string = n.getText()): void => {
    out.push(`${siteOf(n)}: ${text.replace(/\s+/g, ' ')}`);
  };
  const bindsWatched = (pattern: ts.ObjectBindingPattern | ts.ObjectLiteralExpression): ts.Node[] => {
    const hits: ts.Node[] = [];
    const elems = ts.isObjectBindingPattern(pattern) ? pattern.elements : pattern.properties;
    for (const e of elems) {
      const key = ts.isBindingElement(e) ? (e.propertyName ?? e.name) : e.name;
      if (key === undefined) continue;
      if (ts.isComputedPropertyName(key) ? watchedKey(key.expression) : (ts.isIdentifier(key) || ts.isStringLiteralLike(key)) && WATCHED.has(key.text)) hits.push(e);
    }
    return hits;
  };
  const newRequest = (n: ts.NewExpression): boolean => isRequest(n) && (n.arguments ?? []).some(isRequest);
  /** An argument's DECLARED parameter type, before inference: `Reflect.get<T extends object>(target: T, ...)` infers T as
   *  Request at the call, but the callee is written for any object. A type parameter is judged by its constraint. */
  const declaredParam = (call: ts.CallExpression | ts.NewExpression, arg: ts.Expression): ts.Type | undefined => {
    const decl = checker.getResolvedSignature(call)?.getDeclaration();
    if (decl === undefined) return undefined;
    const args: readonly ts.Expression[] = call.arguments ?? [];
    const i = args.indexOf(arg);
    const last = decl.parameters[decl.parameters.length - 1];
    const param = decl.parameters[i] ?? (last?.dotDotDotToken !== undefined ? last : undefined);
    if (param === undefined) return undefined;
    let t = checker.getTypeAtLocation(param);
    if (param.dotDotDotToken !== undefined) t = checker.getIndexTypeOfType(t, ts.IndexKind.Number) ?? t;
    return t.isTypeParameter() ? (checker.getBaseConstraintOfType(t) ?? checker.getUnknownType()) : t;
  };
  /** Where a request expression lands, when the destination is typed otherwise. Destructuring is the pattern rule's. */
  const flowsTo = (n: ts.Expression): ts.Type | undefined => {
    const p = n.parent;
    if ((ts.isCallExpression(p) || ts.isNewExpression(p)) && (p.arguments ?? ([] as readonly ts.Expression[])).includes(n)) return declaredParam(p, n);
    if (ts.isVariableDeclaration(p) && ts.isObjectBindingPattern(p.name) && p.type === undefined) return undefined;
    if (ts.isBinaryExpression(p) && p.right === n && ts.isObjectLiteralExpression(p.left)) return undefined;
    return checker.getContextualType(n);
  };
  const visit = (n: ts.Node): void => {
    if (ts.isPropertyAccessExpression(n) && WATCHED.has(n.name.text) && mayBeRequest(n.expression)) at(n);
    else if (ts.isElementAccessExpression(n) && watchedKey(n.argumentExpression) && mayBeRequest(n.expression)) at(n);
    else if (ts.isObjectBindingPattern(n) && mayBeRequest(n)) for (const e of bindsWatched(n)) at(e);
    else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isObjectLiteralExpression(n.left) && mayBeRequest(n.right)) for (const e of bindsWatched(n.left)) at(e);
    else if (ts.isNewExpression(n) && newRequest(n)) at(n);
    else if (ts.isExpression(n) && !(ts.isNewExpression(n.parent) && newRequest(n.parent)) && isRequest(n)) {
      // A request flowing into a place typed otherwise: an argument, a cast, an annotated upcast.
      const ctx = flowsTo(n);
      if (ctx !== undefined && !keepsRequest(ctx)) at(n, `${n.getText()} as ${checker.typeToString(ctx)}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(f);
  return out;
}
const requestOf = (program: ts.Program): ts.Type => {
  const probe = program.getSourceFile(PROBE);
  const decl = probe?.statements[0];
  if (decl === undefined || !ts.isVariableStatement(decl)) throw new Error('the body-reads probe did not load');
  const d = decl.declarationList.declarations[0];
  if (d === undefined) throw new Error('the body-reads probe has no declaration');
  return program.getTypeChecker().getTypeAtLocation(d.name);
};

describe('the body-read matcher (specimens, one program)', () => {
  // Each specimen is its own in-memory file beside the Worker's sources, checked with the Worker's own compiler options.
  // `escape: true` marks the ten that PR 2426's name match let through (GH-2436): each reads a body and that cut saw nothing.
  const SPECIMENS: Readonly<Record<string, { src: string; reads: string[]; escape?: true }>> = {
    each_method: {
      src: 'export async function h(req: Request) { await req.text(); await req.json(); await req.arrayBuffer(); await req.formData(); await req.blob(); await req.bytes(); }',
      reads: ['h: req.text', 'h: req.json', 'h: req.arrayBuffer', 'h: req.formData', 'h: req.blob', 'h: req.bytes'],
    },
    a_property: { src: 'interface Ctx { req: Request } export async function h(ctx: Ctx) { await ctx.req.formData(); }', reads: ['h: ctx.req.formData'] },
    an_alias: { src: 'export async function h(q: Request) { const r = q; await r.arrayBuffer(); }', reads: ['h: r.arrayBuffer'] },
    the_stream: { src: 'export function h(req: Request) { return req.body?.getReader(); }', reads: ['h: req.body'] },
    a_clone: { src: 'export async function h(req: Request) { await req.clone().text(); }', reads: ['h: req.clone().text', 'h: req.clone'] },
    destructured: { src: 'export function h(req: Request) { const { body, url } = req; return [body, url]; }', reads: ['h: body'] },
    a_union: { src: 'export async function h(r: Request | undefined) { await r?.text(); }', reads: ['h: r?.text'] },
    a_callback: { src: 'type H = (q: Request) => Promise<string>; export const h: H = async (r) => r.text();', reads: ['h: r.text'] },
    a_generic: { src: 'export async function h<T extends Request>(r: T) { await r.json(); }', reads: ['h: r.json'] },
    by_element: { src: "export async function h(req: Request) { await req['text'](); }", reads: ["h: req['text']"] },
    rewrapped: { src: "export function h(req: Request) { return new Request('https://x/', req); }", reads: ["h: new Request('https://x/', req)"] },
    a_route: {
      src: "export async function h(req: Request) { const { pathname } = new URL(req.url); if (pathname === '/join' && req.method === 'POST') return req.json(); return null; }",
      reads: ['h /join: req.json'],
    },
    // The ten escapes (GH-2436).
    param_destructured: { escape: true, src: 'export function h({ body }: Request) { return body; }', reads: ['h: body'] },
    assign_destructured: { escape: true, src: 'export function h(req: Request) { let body: unknown; ({ body } = req); return body; }', reads: ['h: body'] },
    a_body_upcast: { escape: true, src: 'export async function h(req: Request) { const b: Body = req; return b.text(); }', reads: ['h: req as Body', 'h: b.text'] },
    a_structural_helper: {
      escape: true,
      src: 'function read(x: { text(): Promise<string> }) { return x.text(); } export async function h(req: Request) { return read(req); }',
      reads: ['read: x.text', 'h: req as { text(): Promise<string>; }'],
    },
    cast_through_unknown: {
      escape: true,
      src: 'type T = { arrayBuffer(): Promise<ArrayBuffer> }; export async function h(req: Request) { return (req as unknown as T).arrayBuffer(); }',
      reads: ['h: (req as unknown as T).arrayBuffer', 'h: req as unknown'],
    },
    a_computed_key: { escape: true, src: "export async function h(req: Request) { const k = 'text' as const; return req[k](); }", reads: ['h: req[k]'] },
    an_unknown_key: { escape: true, src: "export function h(req: Request, k: keyof Request) { return req[k]; }", reads: ['h: req[k]'] },
    reflect_get: { escape: true, src: "export function h(req: Request) { return Reflect.get(req, 'text'); }", reads: ['h: req as object'] },
    global_request: { escape: true, src: "export function h(req: Request) { return new globalThis.Request('https://x/', req); }", reads: ["h: new globalThis.Request('https://x/', req)"] },
    a_subtype: { escape: true, src: 'interface Incoming extends Request { readonly seat: number } export async function h(req: Incoming) { return req.json(); }', reads: ['h: req.json'] },
    // What is not a read.
    not_a_body: {
      src: "export async function h(req: Request, res: Response) { await res.text(); await res.json(); req.headers.get('x'); new URL(req.url); const init: RequestInit = { method: 'POST' }; return new Request('https://x/', init); }",
      reads: [],
    },
    an_init_upcast: { src: 'export function h(req: Request) { const i: RequestInit = req; return i.body; }', reads: ['h: req as RequestInit'] },
    a_fetch_stub: { src: 'export const f = async (_u: string, init?: RequestInit) => init?.body;', reads: [] },
    a_fetch_answer: { src: 'export async function h(req: Request) { const t = await fetch(req.url); return t.text(); }', reads: [] },
    // The `any` family: not a request to the checker, by design. `no-explicit-any` is their gate (pinned below).
    any_cast: { src: 'export async function h(req: Request) { return (req as any).json(); }', reads: [] },
    any_variable: { src: 'export async function h(req: Request) { const a: any = req; return a.text(); }', reads: [] },
    any_sink: { src: 'function sink(x: any) { return x.text(); } export async function h(req: Request) { return sink(req); }', reads: [] },
    kept_a_request: {
      src: "import { readCapped } from './read-capped'; export async function h(req: Request) { await fetch(req); const r: Request = req; return readCapped(r, 10); }",
      reads: [],
    },
  };
  const files = new Map(Object.entries(SPECIMENS).map(([k, v]) => [join(SRC, `__specimen_${k}.ts`), v.src] as const));
  const program = programOf([], files);
  const checker = program.getTypeChecker();
  const request = requestOf(program);

  it('every specimen compiles: a matcher is only as good as the types it is handed', () => {
    const errors = [...files.keys()].flatMap((name) => {
      const f = program.getSourceFile(name);
      return f === undefined ? [`${name}: missing`] : program.getSemanticDiagnostics(f).map((d) => `${relative(SRC, name)}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);
    });
    expect(errors).toEqual([]);
  });
  it('ten escapes are marked', () => {
    expect(Object.values(SPECIMENS).filter((s) => s.escape === true)).toHaveLength(10);
  });
  for (const [k, { reads }] of Object.entries(SPECIMENS)) {
    it(`${k}: ${reads.length === 0 ? 'nothing' : reads.join(', ')}`, () => {
      const f = program.getSourceFile(join(SRC, `__specimen_${k}.ts`));
      expect(f).toBeDefined();
      if (f === undefined) return;
      expect(bodyReads(f, checker, request)).toEqual(reads);
    });
  }
});

describe('the `any` family is the lint\'s: no-explicit-any is an error in the Worker, and nothing there turns it off (GH-2726)', () => {
  it('canonical ignores layout and keeps what is read', () => {
    expect(canonical("new Request(\n  \"https://room/ws\",\n  req,\n)")).toBe("new Request('https://room/ws',req)");
    expect(canonical("new Request('https://room/ws', req)")).toBe("new Request('https://room/ws',req)");
    expect(canonical('req . json')).toBe('req.json');
    expect(canonical("new Request('https://room/ws2', req)")).not.toBe(canonical("new Request('https://room/ws', req)"));
  });
  it('the resolved config for a Worker source file has @typescript-eslint/no-explicit-any at error', async () => {
    const eslint = new ESLint({ cwd: join(SRC, '../../..') });
    // One source from the top and from each folder: a later config block scoped to a folder (`account/**`) is read too.
    const sources = parsed().fileNames.filter((f) => !f.endsWith('.test.ts')).map((f) => relative(SRC, f));
    const folders = [...new Set(sources.map((f) => (f.includes('/') ? f.slice(0, f.indexOf('/')) : '.')))].sort();
    expect(folders).toEqual(['.', 'account', 'admin', 'match', 'queue', 'ranked']);
    for (const folder of folders) {
      const file = sources.find((f) => (folder === '.' ? !f.includes('/') : f.startsWith(`${folder}/`))) ?? '';
      const config = (await eslint.calculateConfigForFile(join(SRC, file))) as { rules?: Record<string, unknown> };
      const rule = config.rules?.['@typescript-eslint/no-explicit-any'];
      expect(Array.isArray(rule) ? rule[0] : rule, file).toBe(2);
    }
  });
  /** A directive naming the rule, or naming NO rule (a bare `eslint-disable` turns every rule off, this one included). */
  const DISABLES_ANY = /eslint-disable(?:-next-line|-line)?(?:[ \t]*(?:\*\/|$|--)|[^\n]*no-explicit-any)/m;
  it('the directive pattern: a named or a bare disable is one, a disable of another rule is not', () => {
    expect(['// eslint-disable-next-line @typescript-eslint/no-explicit-any', '/* eslint-disable */', '// eslint-disable-next-line', '// eslint-disable-line -- why', '/* eslint-disable-next-line */'].map((t) => DISABLES_ANY.test(t))).toEqual([true, true, true, true, true]);
    expect(DISABLES_ANY.test('// eslint-disable-next-line no-control-regex -- stripping control characters is the point')).toBe(false);
  });
  it('no Worker source disables it inline', () => {
    const disabled = parsed().fileNames.filter((f) => !f.endsWith('.test.ts') && DISABLES_ANY.test(readFileSync(f, 'utf8'))).map((f) => relative(SRC, f));
    expect(disabled).toEqual([]);
  });
});

describe('every Worker request body is read through readCapped (GH-2416)', () => {
  const program = programOf(parsed().fileNames.filter((f) => !f.endsWith('.test.ts')), new Map());
  const checker = program.getTypeChecker();
  const request = requestOf(program);
  const byFile = new Map<string, string[]>();
  for (const f of program.getSourceFiles()) {
    if (f.isDeclarationFile || f.fileName === PROBE || !f.fileName.startsWith(SRC.split('\\').join('/')) || f.fileName.endsWith('.test.ts')) continue;
    byFile.set(relative(SRC, f.fileName).split('\\').join('/'), bodyReads(f, checker, request));
  }

  it('the program is not vacuous: it holds the routes, the reader and every exempt file', () => {
    for (const p of ['index.ts', 'stats.ts', 'ingest.ts', 'feedback-triage.ts', 'match/match-room.ts', 'match/routes.ts', 'account/http.ts', READER]) expect([...byFile.keys()]).toContain(p);
    expect(byFile.size).toBeGreaterThan(50);
    expect(byFile.get(READER)?.length).toBeGreaterThan(0);
  });

  it('no file but read-capped.ts and the exempt ones touches one', () => {
    const offenders: string[] = [];
    for (const [file, reads] of byFile) if (file !== READER && EXEMPT[file] === undefined) offenders.push(...reads.map((r) => `${file}: ${r}`));
    expect(offenders).toEqual([]);
  });

  it('an exempt file touches exactly its named sites, each once: a new, changed or vanished read fails (recount nothing, name it)', () => {
    for (const [file, { sites, reason }] of Object.entries(EXEMPT)) expect(byFile.get(file)?.map(canonical), `${file} (${reason})`).toEqual(sites.map(canonical));
  });
});
