import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_MISSIONS, gateFor, HEAVIEST_MISSION, parseArgs } from './memory-args';
import { DESKTOP_TAB_BUDGETS, MEMORY_BUDGETS, PREVIEW_INSPECTOR_ON_BUDGETS, PREVIEW_MEMORY_BUDGETS, type Reading } from './memory-budgets';

const MiB = 1048576;
const LINUX = 'linux-x64-swiftshader';

function reading(label: string, js: number, gpu: number, proc: number, bmp = 0): Reading {
  return {
    label,
    atS: 0,
    js: { used: 0, total: 0, backing: 0, embedder: 0, jsTotal: js * MiB },
    dom: { nodes: 576, documents: 1, listeners: 0 },
    gpu: {
      liveBytes: gpu * MiB,
      liveContexts: 1,
      retainedLostContexts: 0,
      ledger: { contexts: [], sources: { bytes: 0, count: 0, byKind: {} }, bitmaps: { bytes: bmp * MiB, count: 0 }, audio: { bytes: 0, count: 0 }, unknownFormats: [] },
    },
    process: { total: proc * MiB, byType: {}, method: 'test' },
    inventory: null,
    sim: null,
    uasm: null,
  };
}

// GH-2905: `perf:memory --gate` judges a walk by the budget measured on its own --serve basis. Literal oracle: a walk whose menu
// after a mission reads 1566.5 MiB of process (PR 2913's CI reading) passes the production budget (1959) and fails the dev one (1406).
describe('GH-3173: the heaviest mission is read in a page of its own', () => {
  const apart = (...argv: string[]): string[] => parseArgs(argv, '/repo').apart;
  it('on the default walk and on every gated one, and it is not one of the walk', () => {
    expect([apart(), apart('--gate'), apart('--gate', '--missions=a'), apart('--gate', '--sandbox=b')]).toEqual(Array(4).fill([HEAVIEST_MISSION]));
    expect(DEFAULT_MISSIONS).toHaveLength(3);
    expect(DEFAULT_MISSIONS).not.toContain(HEAVIEST_MISSION);
  });
  it('not on a sweep of chosen missions, nor under --desktop', () => {
    expect([apart('--missions=a'), apart('--sandbox=b'), apart('--desktop', '--gate')]).toEqual([[], [], []]);
  });
});

describe('perf:memory picks its budget by --serve (GH-2905)', () => {
  const walk = [
    reading('menu', 40.6, 242.4, 911.4),
    reading('board', 16.3, 138.3, 680.2),
    reading('mission a', 90.5, 884.2, 2428.9, 128),
    reading('menu after a', 49.8, 242.4, 1566.5),
  ];
  const procFails = (serve: string[]): string[] =>
    (gateFor(LINUX, parseArgs(['--gate', ...serve], '/repo'))?.judge(walk) ?? []).filter((v) => !v.ok && /all Chromium processes/.test(v.detail)).map((v) => v.detail);

  it('the default is the production bundle, judged by the production budget', () => {
    expect(parseArgs(['--gate'], '/repo').serve).toBe('preview');
    expect(gateFor(LINUX, parseArgs(['--gate'], '/repo'))?.conditions).toBe(PREVIEW_MEMORY_BUDGETS[LINUX].conditions);
    expect(gateFor(LINUX, parseArgs(['--gate', '--inspector=on'], '/repo'))?.conditions).toBe(PREVIEW_INSPECTOR_ON_BUDGETS[LINUX].conditions);
    expect(procFails(['--inspector=on'])).toEqual([]);
  });
  it('--serve=dev is judged by the dev-server budget, never the production one', () => {
    expect(gateFor(LINUX, parseArgs(['--gate', '--serve=dev', '--inspector=on'], '/repo'))?.conditions).toBe(MEMORY_BUDGETS[LINUX].conditions);
    expect(procFails(['--serve=dev', '--inspector=on'])).toEqual(['menu after a: all Chromium processes 1566.5 MiB <= 1406 (menu after a mission)']);
  });
  it('--desktop is judged by the desktop tab budget', () => {
    expect(gateFor(LINUX, parseArgs(['--gate', '--desktop'], '/repo'))?.conditions).toBe(DESKTOP_TAB_BUDGETS[LINUX].conditions);
  });
  it('no budget for an unmeasured environment, so the gate exits 3 rather than passing', () => {
    expect(gateFor('linux-x64-gpu', parseArgs(['--gate', '--inspector=on'], '/repo'))).toBeUndefined();
    expect(gateFor('linux-x64-gpu', parseArgs(['--gate', '--serve=dev', '--inspector=on'], '/repo'))).toBeUndefined();
  });
  // GH-3071: the browser's network inspector keeps a copy of every download (about 200 MiB of the process total after a mission), so a
  // ceiling read with it on judges the measuring tool as well as the game. A budget only ever judges a walk made the way it was measured.
  it('--inspector defaults to off, and a walk is judged only by a budget measured with the inspector the same way', () => {
    expect(parseArgs(['--gate'], '/repo').inspector).toBe('off');
    expect(parseArgs(['--gate', '--inspector=on'], '/repo').inspector).toBe('on');
    expect(() => parseArgs(['--inspector=maybe'], '/repo')).toThrow(/--inspector must be on or off/);
    const g = (extra: string[], env = LINUX) => gateFor(env, parseArgs(['--gate', ...extra], '/repo'));
    // The Linux production walk has a budget of each kind, and they are not the same budget.
    expect(g(['--inspector=off'])?.conditions).toBe(PREVIEW_MEMORY_BUDGETS[LINUX].conditions);
    expect(g(['--inspector=on'])?.conditions).toBe(PREVIEW_INSPECTOR_ON_BUDGETS[LINUX].conditions);
    expect(g(['--inspector=off'])?.conditions).not.toBe(g(['--inspector=on'])?.conditions);
    // Everything else was measured with the inspector on, so an off walk of it has no budget (exit 3), never a pass.
    expect(g(['--serve=dev', '--inspector=on'])?.conditions).toBe(MEMORY_BUDGETS[LINUX].conditions);
    expect(g(['--serve=dev', '--inspector=off'])).toBeUndefined();
    expect(g(['--inspector=off'], 'darwin-arm64-metal')).toBeUndefined();
    expect(g(['--inspector=on'], 'darwin-arm64-metal')?.conditions).toBe(PREVIEW_MEMORY_BUDGETS['darwin-arm64-metal'].conditions);
  });
  it('memory.ts takes its gate from gateFor and nothing else', () => {
    const src = readFileSync(join(import.meta.dirname, 'memory.ts'), 'utf8');
    expect(src).toContain('const budget = gateFor(env, args);');
    expect(src).toContain('const verdicts = budget.judge(readings);');
    expect(src).not.toMatch(/memoryBudgetFor\(|DESKTOP_TAB_BUDGETS\[/);
  });
});
