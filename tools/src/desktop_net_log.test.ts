// GH-3198: the packaged app asks for nothing outside its own bundle. The smoke run reads Chromium's net log, which holds
// the requests the page's filter never sees (the spelling dictionary the engine downloaded by itself was one); these hold
// the reading of that log, the fix, and the order main.mjs does them in. Fixtures and oracles are literals.
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { NET_LOG_CANARY, outsideRequests } from '../desktop/policy.mjs';

const CANARY = 'http://127.0.0.1:65535/rl-net-log-canary';
const log = (...urls: string[]): string => JSON.stringify({ constants: {}, events: [{ params: {} }, {}, ...urls.map((url) => ({ params: { url } }))] });

describe('outsideRequests', () => {
  it('the canary is the address this suite spells, on this machine only', () => {
    expect(NET_LOG_CANARY).toBe(CANARY);
  });
  it('a log with the canary and the bundle alone has nothing outside', () => {
    expect(outsideRequests(log(CANARY, 'app://roaring-lions.local/assets/a.js', 'data:text/plain,x', 'blob:app://x/1'))).toEqual([]);
  });
  it.each(['https://redirector.gvt1.com/edgedl/chrome/dict/en-us-10-2.bdic', 'http://wpad/wpad.dat', 'ws://x.test/', 'wss://x.test/', 'ftp://x.test/', 'http://127.0.0.1:65535/other'])(
    'names %s, once',
    (url) => {
      expect(outsideRequests(log(CANARY, url, url))).toEqual([url]);
    },
  );
  it('refuses a log that saw nothing, is cut short, or is not one', () => {
    expect(() => outsideRequests(log())).toThrow('the canary request is not in it');
    expect(() => outsideRequests(log('https://x.test/'))).toThrow('the canary request is not in it');
    expect(() => outsideRequests('{"constants":{},"events":[')).toThrow();
    expect(() => outsideRequests('{}')).toThrow('no events');
  });
});

describe('outsideRequests, start: the log the engine keeps from the process\'s first moment (GH-3224)', () => {
  const event = (url: string): string => JSON.stringify({ params: { url } });
  // As the engine writes it: one event a line, each but the last with a comma after it.
  const cutAfter = (urls: string[], rest: string): string => `{"constants":{"a":1},\n"events": [\n${urls.map((u) => `${event(u)},\n`).join('')}${rest}`;
  const EARLY = 'https://redirector.gvt1.com/early.bdic';
  it('names what was asked for before the canary, in a whole log and in one cut off at any place', () => {
    expect(outsideRequests(log(EARLY, CANARY), { start: true })).toEqual([EARLY]);
    for (const rest of ['', '{"par', `${event('app://x/')}`]) expect(outsideRequests(cutAfter([EARLY, CANARY], rest), { start: true })).toEqual([EARLY]);
  });
  it('stops at the canary: what comes after is the run\'s own log\'s to judge', () => {
    expect(outsideRequests(log(CANARY, 'http://127.0.0.1:9/crash-sink'), { start: true })).toEqual([]);
  });
  it('refuses a log cut off before the canary, an empty one, and a cut one read as the run\'s own', () => {
    expect(() => outsideRequests(cutAfter([EARLY], event(CANARY).slice(0, -4)), { start: true })).toThrow('the canary request is not in it');
    expect(() => outsideRequests('', { start: true })).toThrow();
    expect(() => outsideRequests(cutAfter([CANARY], ''))).toThrow();
  });
  it('both launch checks start it with the process and read it that way', () => {
    const read = (f: string): string => readFileSync(new URL(`../desktop/${f}`, import.meta.url), 'utf8');
    for (const f of ['build-local.mjs', 'launch-check.mjs']) {
      expect(read(f), f).toContain('--log-net-log=${');
      expect(read(f), f).toMatch(/outsideRequests\(readFileSync\([a-zA-Z]+, 'utf8'\), \{ start: true \}\)/);
    }
  });
});

/**
 * GH-3224: Node's own `http`, `https`, `net` and `fetch` open their own sockets, so no Chromium net log shows them. The files
 * of the main process may therefore import only what is listed, and reach the network only through Electron's `net`.
 * Returns every other import, and every call or mention of a way out that needs no import.
 */
const IMPORTS = ['electron', 'node:crypto', 'node:fs', 'node:os', 'node:path', 'node:url'];
const GLOBALS = ['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest', 'require', 'globalThis', 'global', 'eval', 'Function'];
function waysOut(name: string, source: string): string[] {
  const found: string[] = [];
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier !== undefined && ts.isStringLiteral(node.moduleSpecifier)) {
      const from = node.moduleSpecifier.text;
      if (!IMPORTS.includes(from) && !/^\.\/[a-z-]+\.mjs$/.test(from)) found.push(`import ${from}`);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      found.push('import()');
    } else if (ts.isIdentifier(node) && GLOBALS.includes(node.text)) {
      // `net.fetch` is Electron's, and goes through Chromium. A key or another object's member of that name is no global.
      const p = node.parent;
      const member = (ts.isPropertyAccessExpression(p) && p.name === node) || (ts.isPropertyAssignment(p) && p.name === node);
      if (!member) found.push(node.text);
    } else if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'process' && ['getBuiltinModule', 'binding'].includes(node.name.text)) {
      found.push(`process.${node.name.text}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe('the main process has no way to the network that the net log misses (GH-3224)', () => {
  const read = (f: string): string => readFileSync(new URL(`../desktop/${f}`, import.meta.url), 'utf8');
  // The packager's own list of what goes into app.asar.
  const packed = [...(/for \(const f of \[([^\]]+)\]\) cpSync\(path\.join\(HERE, f\), path\.join\(appDir, f\)\);/.exec(read('build-local.mjs'))?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]);
  it('reads every file the packager puts into app.asar', () => {
    expect(packed).toEqual(['main.mjs', 'policy.mjs', 'resolve.mjs', 'crash.mjs']);
  });
  it('none of them imports or calls one', () => {
    for (const f of packed) expect(waysOut(f, read(f)), f).toEqual([]);
  });
  it('the one net.fetch reads a bundled file', () => {
    const calls = packed.flatMap((f) => [...read(f).matchAll(/\bnet\.fetch\([^;]*;/g)].map((m) => m[0]));
    expect(calls).toEqual(['net.fetch(pathToFileURL(target).toString());']);
  });
  it.each<[string, string]>([
    ["import https from 'node:https';", 'import node:https'],
    ["import { request } from 'http';", 'import http'],
    ["import net from 'node:net';", 'import node:net'],
    ["export { get } from 'node:https';", 'import node:https'],
    ["import { spawn } from 'node:child_process';", 'import node:child_process'],
    ["import undici from 'undici';", 'import undici'],
    ["const h = await import('node:https');", 'import()'],
    ["const h = require('https');", 'require'],
    ["await fetch('https://x.test/');", 'fetch'],
    ['const f = fetch;', 'fetch'],
    ["globalThis.fetch('https://x.test/');", 'globalThis'],
    ["new WebSocket('wss://x.test/');", 'WebSocket'],
    ["process.getBuiltinModule('https');", 'process.getBuiltinModule'],
  ])('refuses %s', (line, name) => {
    expect(waysOut('x.mjs', line)).toContain(name);
  });
  it('accepts Electron\'s net and a comment or a page script that names one', () => {
    expect(waysOut('x.mjs', "import { net } from 'electron';\n// fetch(\nnet.fetch(u);\nwin.executeJavaScript(`fetch('/a')`);")).toEqual([]);
  });
});

describe('main.mjs: no dictionary is asked for, and the smoke run would see it', () => {
  const main = readFileSync(new URL('../desktop/main.mjs', import.meta.url), 'utf8');
  const ready = main.slice(main.indexOf('app.whenReady()'));
  const at = (text: string): number => {
    const i = ready.indexOf(text);
    expect(i, text).toBeGreaterThan(0);
    return i;
  };
  it('sets no spell-check language, for every bundle, before the window exists', () => {
    expect(ready).toContain('\n  session.defaultSession.setSpellCheckerLanguages([]);\n');
    expect(at('setSpellCheckerLanguages([])')).toBeLessThan(at('createWindow();'));
  });
  it('records the net log before the window, lets only the canary through the filter, and fails on what it finds', () => {
    expect(at('if (SMOKE) await startNetLog();')).toBeLessThan(at('createWindow();'));
    expect(ready).toContain('if (details.url === NET_LOG_CANARY) {\n        callback({});');
    expect(main).toContain('onlyBundle: outside !== null && outside.length === 0,');
    expect(main.indexOf('await readNetLog()')).toBeLessThan(main.indexOf('await forceCrashes(win)'));
  });
  it('types into an input and a textarea, and fails the run when it cannot', () => {
    expect(main).toContain("for (const tag of ['input', 'textarea']) {");
    expect(main).toContain('(save === null || save.pass) && textInput,');
  });
});
