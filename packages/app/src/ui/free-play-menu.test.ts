// @vitest-environment jsdom
//
// GH-2751, the lead (18 Dec): "hide it from the menu, keep the addresses for dev". Free Play leaves the main menu in every build
// but a DEV one, and no other player screen links to it; its addresses stay. Every oracle here is a literal: the path, the files.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { freePlayInMenu, showMenu } from './menu';
import type { ParsedWorld } from '../campaign';

const world = { name: 'The Sahar Basin' } as unknown as ParsedWorld;
const tutorial = { id: 'beit_sahwan_0_tutorial', name: 'Tutorial', done: true };

const freePlayLinks = (): string[] => {
  const stage = document.createElement('div');
  showMenu(stage, { base: '/', version: '0.0.0', world, tutorial });
  return [...stage.querySelectorAll<HTMLAnchorElement>('a')].map((a) => a.getAttribute('href') ?? '').filter((h) => h.startsWith('/free-play'));
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('the menu offers Free Play only in a DEV build', () => {
  it('freePlayInMenu: DEV and not a demo cut, nothing else', () => {
    expect(freePlayInMenu(true, true)).toBe(true);
    expect(freePlayInMenu(false, true)).toBe(false);
    expect(freePlayInMenu(true, false)).toBe(false);
    expect(freePlayInMenu(false, false)).toBe(false);
  });
  it('a production build draws no Free Play entry', () => {
    vi.stubEnv('DEV', false);
    expect(import.meta.env.DEV).toBe(false);
    expect(freePlayLinks()).toEqual([]);
  });
  it('a DEV build keeps the one-click way in', () => {
    vi.stubEnv('DEV', true);
    expect(freePlayLinks()).toEqual(['/free-play']);
  });
});

// The source scan the issue asks for. Code only: comments are dropped by TypeScript's own printer (a regex cannot tell a `/*` in
// a string or a `//` in a regex literal from a comment, and ate whole spans of live code), so a doc comment naming the path is
// not a link and nothing else is skipped. In `ui/menu.ts` the picker itself (`showSandbox`, the Free Play screen) is cut out
// too: its map cards are Free Play's own links. What this cannot see is a link built indirectly (`routes['freePlay']()`, a
// destructured `freePlay`, a path split across a `+`); those would be written on purpose.
const SRC = join(import.meta.dirname, '..');
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sources(p);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [p] : [];
  });
}
const printer = ts.createPrinter({ removeComments: true });
function code(p: string, rel: string): string {
  const sf = ts.createSourceFile(p, readFileSync(p, 'utf8'), ts.ScriptTarget.Latest, true);
  if (rel !== 'ui/menu.ts') return printer.printFile(sf);
  // The picker's body goes: its cards link into Free Play by design, and only from inside it.
  const kept = sf.statements.filter((st) => !(ts.isFunctionDeclaration(st) && st.name?.text === 'showSandbox'));
  expect(kept.length).toBe(sf.statements.length - 1);
  return printer.printFile(ts.factory.updateSourceFile(sf, kept));
}
const FILES = sources(SRC).map((p) => {
  const rel = relative(SRC, p);
  return { rel, text: code(p, rel) };
});
const callers = (call: string): string[] => FILES.filter((f) => f.text.includes(call)).map((f) => f.rel).sort();

describe('no player screen links to Free Play (the source scan)', () => {
  it('the scan reads the app\'s sources, comments cut and code kept', () => {
    expect(FILES.length).toBeGreaterThan(100);
    // Two files whose code a regex once swallowed (a `/*` in a comment or a glob string): their late code is still read.
    expect(FILES.find((f) => f.rel === 'ui/production.ts')!.text).toContain('export function');
    expect(FILES.find((f) => f.rel === 'telemetry/events.ts')!.text).toContain("replace(/^\\//, '')");
  });
  it('routes.freePlay() is called by the menu\'s DEV branch and the leave copy, and nothing else', () => {
    expect(callers('routes.freePlay(')).toEqual(['ui/leave-copy.ts', 'ui/menu.ts']);
    const menu = FILES.find((f) => f.rel === 'ui/menu.ts')!.text;
    expect(menu.match(/routes\.freePlay\(/g)).toHaveLength(1);
    expect(menu).toMatch(/if \(freePlayInMenu\(\)\)\s*addAside\(t\('menu\.aside\.freePlay'\), routes\.freePlay\(\)\)/);
  });
  it('the two hrefs that can return the picker are reached only from a free-play run\'s own leave and quit', () => {
    // `leaveHref(true)` and `quitHref(false, true)` are the picker's path; main.ts calls them with `!mission`, inside a run.
    expect(callers('leaveHref(')).toEqual(['main.ts', 'net/room-pause.ts', 'ui/leave-copy.ts']);
    expect(callers('quitHref(')).toEqual(['main.ts', 'net/room-pause.ts']);
  });
  it('a free-play map link outside the picker is a versus room (`?net=`), never a way into Free Play', () => {
    const offenders = FILES.flatMap((f) =>
      f.text.split('\n').filter((l) => l.includes('routes.sandbox(') && !l.includes('?net=')).map((l) => `${f.rel}: ${l.trim()}`),
    );
    expect(offenders).toEqual([]);
  });
  it('the path is spelled only by the route table, the router\'s redirects, the link table and the dev help', () => {
    expect(callers('/free-play')).toEqual(['main.ts', 'sandbox-help.ts', 'shell/links.ts', 'shell/router.ts']);
  });
});
