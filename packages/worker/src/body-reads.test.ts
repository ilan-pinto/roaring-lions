/**
 * GH-2416: every read of an incoming request body in the Worker goes through `readCapped` (read-capped.ts), which pulls
 * at most the cap plus one chunk. `req.text()` and its kin buffer a streamed body whole before anything can measure it.
 *
 * This builds the Worker's own program (packages/worker/tsconfig.json, test files left out) and asks the TYPE CHECKER,
 * not a name list, where a value of type `Request` (or a union, intersection or type parameter that is one) has its body
 * touched: a property or element access of text, json, arrayBuffer, formData, blob, bytes, body or clone (a clone tees
 * the body), the same names destructured from one, or the request handed to `new Request(...)` (which re-wraps its
 * body). A response's `res.text()` is a different type and is not listed. The specimens pin what the matcher sees.
 *
 * Exemptions are named, with their reason, and counted exactly: a new read in an exempt file fails too, and an
 * exemption with fewer reads than it names fails until it is recounted or deleted.
 */
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('./', import.meta.url));
const TSCONFIG = join(SRC, '../tsconfig.json');
const WATCHED = new Set(['text', 'json', 'arrayBuffer', 'formData', 'blob', 'bytes', 'body', 'clone']);
/** The one file allowed to touch a request's body. */
const READER = 'read-capped.ts';

const EXEMPT: Readonly<Record<string, { reads: number; reason: string }>> = {
  'match/match-room.ts': {
    reads: 3,
    reason:
      "the Durable Object's internal /create, /join and /create-public: only match/routes.ts calls the first two, and only the queue's mint " +
      '(queue/mint.ts) the third, each with a body the Worker builds itself; match/routes.ts forwards nothing else to a room',
  },
  'queue/test-kit.ts': {
    reads: 1,
    reason: "the casual queue's test harness: its fake room stub reads the mint's body; tests only, nothing the Worker ships imports it",
  },
  'match/routes.ts': {
    reads: 1,
    reason: "the /ws upgrade forwarded to the room, `new Request('https://room/ws', req)`: a GET, so there is no body to re-wrap",
  },
  'feedback-triage.ts': {
    reads: 1,
    reason: 'the triage action body (behind the /stats session, with a content-length check); exempt until the open chat-report PR (PR 1502) that edits this file settles',
  },
};

function options(): ts.CompilerOptions {
  const read = ts.readConfigFile(TSCONFIG, (p) => ts.sys.readFile(p));
  return ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(TSCONFIG)).options;
}
function workerRoots(): string[] {
  const read = ts.readConfigFile(TSCONFIG, (p) => ts.sys.readFile(p));
  return ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(TSCONFIG)).fileNames.filter((f) => !f.endsWith('.test.ts'));
}

/** Each place `f` touches a request body, as `line: text`. */
function bodyReads(f: ts.SourceFile, checker: ts.TypeChecker): string[] {
  const isRequest = (n: ts.Node): boolean => {
    const t = checker.getTypeAtLocation(n);
    const parts = t.isUnionOrIntersection() ? t.types : [t];
    return parts.some((p) => checker.typeToString(checker.getApparentType(p)) === 'Request');
  };
  const out: string[] = [];
  const at = (n: ts.Node): void => {
    out.push(`${f.getLineAndCharacterOfPosition(n.getStart()).line + 1}: ${n.getText()}`);
  };
  const visit = (n: ts.Node): void => {
    if (ts.isPropertyAccessExpression(n) && WATCHED.has(n.name.text) && isRequest(n.expression)) at(n);
    else if (ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression) && WATCHED.has(n.argumentExpression.text) && isRequest(n.expression)) at(n);
    else if (ts.isObjectBindingPattern(n) && ts.isVariableDeclaration(n.parent) && n.parent.initializer !== undefined && isRequest(n.parent.initializer)) {
      for (const e of n.elements) {
        const key = e.propertyName ?? e.name;
        if ((ts.isIdentifier(key) || ts.isStringLiteralLike(key)) && WATCHED.has(key.text)) at(e);
      }
    } else if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'Request' && (n.arguments ?? []).some(isRequest)) at(n);
    ts.forEachChild(n, visit);
  };
  visit(f);
  return out;
}

describe('the body-read matcher (specimens, one program)', () => {
  // Each specimen is its own in-memory file beside the Worker's sources, checked with the Worker's own compiler options.
  const SPECIMENS: Readonly<Record<string, { src: string; reads: string[] }>> = {
    each_method: {
      src: 'export async function h(req: Request) { await req.text(); await req.json(); await req.arrayBuffer(); await req.formData(); await req.blob(); await req.bytes(); }',
      reads: ['req.text', 'req.json', 'req.arrayBuffer', 'req.formData', 'req.blob', 'req.bytes'],
    },
    a_property: { src: 'interface Ctx { req: Request } export async function h(ctx: Ctx) { await ctx.req.formData(); }', reads: ['ctx.req.formData'] },
    an_alias: { src: 'export async function h(q: Request) { const r = q; await r.arrayBuffer(); }', reads: ['r.arrayBuffer'] },
    the_stream: { src: 'export function h(req: Request) { return req.body?.getReader(); }', reads: ['req.body'] },
    a_clone: { src: 'export async function h(req: Request) { await req.clone().text(); }', reads: ['req.clone().text', 'req.clone'] },
    destructured: { src: 'export function h(req: Request) { const { body, url } = req; return [body, url]; }', reads: ['body'] },
    a_union: { src: 'export async function h(r: Request | undefined) { await r?.text(); }', reads: ['r?.text'] },
    a_callback: { src: 'type H = (q: Request) => Promise<string>; export const h: H = async (r) => r.text();', reads: ['r.text'] },
    a_generic: { src: 'export async function h<T extends Request>(r: T) { await r.json(); }', reads: ['r.json'] },
    by_element: { src: "export async function h(req: Request) { await req['text'](); }", reads: ["req['text']"] },
    rewrapped: { src: "export function h(req: Request) { return new Request('https://x/', req); }", reads: ["new Request('https://x/', req)"] },
    not_a_body: {
      src: "export async function h(req: Request, res: Response) { await res.text(); await res.json(); req.headers.get('x'); new URL(req.url); const init: RequestInit = { method: 'POST' }; return new Request('https://x/', init); }",
      reads: [],
    },
    a_fetch_answer: { src: 'export async function h(req: Request) { const t = await fetch(req.url); return t.text(); }', reads: [] },
  };
  const opts = options();
  const host = ts.createCompilerHost(opts, true);
  const files = new Map(Object.entries(SPECIMENS).map(([k, v]) => [join(SRC, `__specimen_${k}.ts`), v.src] as const));
  const getSourceFile = host.getSourceFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  const readFile = host.readFile.bind(host);
  host.getSourceFile = (name, lang, ...rest) => {
    const text = files.get(name);
    return text !== undefined ? ts.createSourceFile(name, text, lang, true) : getSourceFile(name, lang, ...rest);
  };
  host.fileExists = (name) => files.has(name) || fileExists(name);
  host.readFile = (name) => files.get(name) ?? readFile(name);
  const program = ts.createProgram([...files.keys()], opts, host);
  const checker = program.getTypeChecker();

  for (const [k, { reads }] of Object.entries(SPECIMENS)) {
    it(`${k}: ${reads.length === 0 ? 'nothing' : reads.join(', ')}`, () => {
      const f = program.getSourceFile(join(SRC, `__specimen_${k}.ts`));
      expect(f).toBeDefined();
      if (f === undefined) return;
      expect(bodyReads(f, checker).map((r) => r.replace(/^\d+: /, ''))).toEqual(reads);
    });
  }
});

describe('every Worker request body is read through readCapped (GH-2416)', () => {
  const program = ts.createProgram(workerRoots(), options());
  const checker = program.getTypeChecker();
  const byFile = new Map<string, string[]>();
  for (const f of program.getSourceFiles()) {
    if (f.isDeclarationFile || !f.fileName.startsWith(SRC.split('\\').join('/')) || f.fileName.endsWith('.test.ts')) continue;
    byFile.set(relative(SRC, f.fileName).split('\\').join('/'), bodyReads(f, checker));
  }

  it('the program is not vacuous: it holds the routes, the reader and every exempt file', () => {
    for (const p of ['index.ts', 'stats.ts', 'ingest.ts', 'feedback-triage.ts', 'match/match-room.ts', 'match/routes.ts', 'account/http.ts', READER]) expect([...byFile.keys()]).toContain(p);
    expect(byFile.size).toBeGreaterThan(50);
    expect(byFile.get(READER)?.length).toBeGreaterThan(0);
  });

  it('no file but read-capped.ts touches one, beyond its named exemption', () => {
    const offenders: string[] = [];
    for (const [file, reads] of byFile) {
      if (file === READER) continue;
      if (reads.length > (EXEMPT[file]?.reads ?? 0)) offenders.push(...reads.map((r) => `${file}:${r}`));
    }
    expect(offenders).toEqual([]);
  });

  it('every exemption is still used exactly as counted (recount or delete it when that file changes)', () => {
    for (const [file, { reads, reason }] of Object.entries(EXEMPT)) expect(byFile.get(file)?.length, `${file} (${reason})`).toBe(reads);
  });
});
