// GH-2070: the desktop build's per-tab memory budget (`judgeTab`, `DESKTOP_TAB_BUDGETS`). Every check here is driven with a hand-built
// reading and has an input that turns it red; the mutation battery that was run over `judgeTab` is in the commit message.
import { describe, expect, it } from 'vitest';
import { DESKTOP_TAB_BUDGETS, judgeTab, MEMORY_BUDGETS, tabBytes, TAB_MARGIN, TAB_MISSION_MAX_TILES, type DesktopTabBudget, type Reading } from './memory-budgets';

const MiB = 1048576;

function reading(
  label: string,
  o: { js?: number; gpu?: number; bmp?: number; ctx?: number; lost?: number; nodes?: number; size?: [number, number] } = {}
): Reading {
  return {
    label,
    atS: 0,
    js: { used: 0, total: 0, backing: 0, embedder: 0, jsTotal: (o.js ?? 50) * MiB },
    dom: { nodes: o.nodes ?? 230, documents: 1, listeners: 0 },
    gpu: {
      liveBytes: (o.gpu ?? 100) * MiB,
      liveContexts: o.ctx ?? 1,
      retainedLostContexts: o.lost ?? 0,
      ledger: { contexts: [], sources: { bytes: 0, count: 0, byKind: {} }, bitmaps: { bytes: (o.bmp ?? 0) * MiB, count: 0 }, audio: { bytes: 0, count: 0 }, unknownFormats: [] },
    },
    process: { total: 1000 * MiB, byType: {}, method: 'test' },
    inventory: null,
    sim: o.size ? { entityCount: 0, tick: 0, flowFields: null, width: o.size[0], height: o.size[1] } : null,
    uasm: null,
  };
}

// Each kind's total is BELOW the sum of its component ceilings, so the total check can fail with every component inside its own.
const TAB: DesktopTabBudget = {
  conditions: 'test',
  menu: { jsTotalMiB: 60, gpuMiB: 120, bitmapsMiB: 16, tabMiB: 180 },
  menuAfter: { jsTotalMiB: 70, gpuMiB: 120, bitmapsMiB: 16, tabMiB: 190 },
  board: { jsTotalMiB: 40, gpuMiB: 80, bitmapsMiB: 16, tabMiB: 120 },
  mission: { jsTotalMiB: 150, gpuMiB: 300, bitmapsMiB: 150, tabMiB: 420 },
  leak: { jsOverMenuPct: 20, gpuOverMenuPct: 2, maxRetainedLostContexts: 0, maxExtraNodes: 50 },
};

const SIZE: [number, number] = [48, 48];
function walk(over: Partial<Record<string, Parameters<typeof reading>[1]>> = {}): Reading[] {
  return [
    reading('menu', { js: 50, gpu: 100, ...over.menu }),
    reading('board', { js: 30, gpu: 50, ...over.board }),
    reading('mission a', { js: 120, gpu: 250, bmp: 40, size: SIZE, ...over.mission }),
    reading('menu after a', { js: 55, gpu: 100, ...over.after }),
  ];
}
const failures = (rs: Reading[], b: DesktopTabBudget = TAB): string[] => judgeTab(rs, b).filter((v) => !v.ok).map((v) => v.detail);

describe('judgeTab: the per-tab ceilings', () => {
  it('passes a walk inside every ceiling', () => {
    expect(failures(walk())).toEqual([]);
  });

  it.each([
    ['menu JS', { menu: { js: 61 } }, /menu: JS heap \+ ArrayBuffers 61\.0 MiB <= 60 \(desktop tab, menu\)/],
    ['menu GPU', { menu: { gpu: 121 } }, /menu: GPU ledger 121\.0 MiB <= 120 \(desktop tab, menu\)/],
    ['menu bitmaps', { menu: { bmp: 17 } }, /menu: decoded ImageBitmaps 17\.0 MiB <= 16 \(desktop tab, menu\)/],
    ['board GPU', { board: { gpu: 81 } }, /board: GPU ledger 81\.0 MiB <= 80 \(desktop tab, board\)/],
    ['mission JS', { mission: { js: 151 } }, /mission a: JS heap \+ ArrayBuffers 151\.0 MiB <= 150 \(desktop tab, mission\)/],
    ['mission GPU', { mission: { gpu: 301 } }, /mission a: GPU ledger 301\.0 MiB <= 300 \(desktop tab, mission\)/],
    ['mission bitmaps', { mission: { bmp: 151 } }, /mission a: decoded ImageBitmaps 151\.0 MiB <= 150 \(desktop tab, mission\)/],
    ['a menu after a mission, JS over its own (higher) ceiling', { after: { js: 71 } }, /menu after a: JS heap \+ ArrayBuffers 71\.0 MiB <= 70 \(desktop tab, menu after a mission\)/],
  ])('fails on %s', (_name, over, re) => {
    const f = failures(walk(over as never));
    expect(f.some((d) => re.test(d))).toBe(true);
  });

  it('holds a menu after a leave to ITS ceiling (70), not the first menu\'s (60), and the first menu to 60', () => {
    expect(failures(walk({ menu: { js: 55 }, after: { js: 62 } }))).toEqual([]);
    expect(failures(walk({ menu: { js: 61 } })).some((d) => /^menu: JS heap/.test(d))).toBe(true);
  });

  it('holds the TAB TOTAL when every component is inside its own ceiling', () => {
    // 140 + 290 + 100 = 530 > 420, and 140 <= 150, 290 <= 300, 100 <= 150.
    const f = failures(walk({ mission: { js: 140, gpu: 290, bmp: 100 } }));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatch(/mission a: tab total \(JS \+ GPU \+ bitmaps\) 530\.0 MiB <= 420 \(desktop tab, mission\)/);
  });

  it('a reading exactly AT a ceiling passes, and one byte over fails (<=, not <)', () => {
    // 100 + 250 + 70 = 420, the mission tab total ceiling exactly; each component is inside its own.
    expect(failures(walk({ mission: { js: 100, gpu: 250, bmp: 70 } }))).toEqual([]);
    const over = reading('mission a', { js: 100, gpu: 250, bmp: 70, size: SIZE });
    over.js.jsTotal += 1;
    expect(failures([...walk().filter((r) => r.label !== 'mission a'), over]).some((d) => /tab total/.test(d))).toBe(true);
  });

  it('the tab total is JS + GPU ledger + decoded bitmaps, and nothing else', () => {
    expect(tabBytes(reading('x', { js: 1, gpu: 20, bmp: 300 }))).toBe(321 * MiB);
    // the process total is not in it: a 100 GiB process reading changes nothing
    const huge = reading('x', { js: 1, gpu: 20, bmp: 300 });
    huge.process.total = 100 * 1024 * MiB;
    expect(tabBytes(huge)).toBe(321 * MiB);
  });

  it('refuses a map larger than the 48x48 the ceilings were measured on, and names its size', () => {
    expect(failures(walk({ mission: { size: [48, 48] } }))).toEqual([]);
    const f = failures(walk({ mission: { size: [49, 48] } }));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatch(/map 49x48 \(2352 tiles\) is larger than the 2304 tiles/);
    expect(TAB_MISSION_MAX_TILES).toBe(2304);
  });

  it('a mission whose map size was not read is judged on its ceilings, not refused', () => {
    expect(failures(walk({ mission: { size: undefined } }))).toEqual([]);
  });
});

describe('judgeTab: the leak checks are judge\'s', () => {
  it.each([
    ['JS over the first menu', { after: { js: 61 } }, /menu after a: JS \+11\.0 MiB \(\+22\.0%\)/],
    ['GPU over the first menu', { after: { gpu: 103 } }, /menu after a: GPU \+3\.0 MiB \(\+3\.0%\)/],
    ['a second live context', { after: { ctx: 2 } }, /2 live WebGL context/],
    ['a released context still reachable', { after: { lost: 1 } }, /1 released context/],
    ['a left screen\'s DOM', { after: { nodes: 281 } }, /281 DOM nodes, 51 over/],
  ])('fails on %s', (_name, over, re) => {
    expect(failures(walk(over as never)).some((d) => re.test(d))).toBe(true);
  });
});

describe('judgeTab: a walk that judged nothing is not a pass', () => {
  it('fails with no baseline menu, no mission, or a mission with no after-leave menu', () => {
    expect(failures(walk().filter((r) => r.label !== 'menu'))).toHaveLength(1);
    expect(failures(walk().filter((r) => !r.label.startsWith('mission')))).toHaveLength(1);
    expect(failures(walk().filter((r) => !r.label.startsWith('menu after')))).toHaveLength(1);
  });
});

// Largest reading of each kind over the walks (docs/PERFORMANCE.md, "The desktop tab budget"); literals, never read from the table.
const WALKED: Record<string, string> = {
  'linux-x64-swiftshader': '{"menu":{"js":50.47,"gpu":239.35,"bmp":0,"tab":289.83},"menuAfter":{"js":59.83,"gpu":239.35,"bmp":0,"tab":299.18},"board":{"js":15.91,"gpu":138.25,"bmp":0,"tab":154.16},"mission":{"js":135.36,"gpu":960.44,"bmp":128,"tab":1175.8}}',
  'darwin-arm64-metal': '{"menu":{"js":52.10,"gpu":239.35,"bmp":0,"tab":291.45},"menuAfter":{"js":60.82,"gpu":239.35,"bmp":0,"tab":300.17},"board":{"js":16.37,"gpu":138.22,"bmp":0,"tab":154.59},"mission":{"js":131.95,"gpu":960.44,"bmp":128,"tab":1172.4}}',
};

describe('the shipped desktop tab budget', () => {
  it('is keyed like the dev budgets and has only environments it was walked on', () => {
    for (const k of Object.keys(DESKTOP_TAB_BUDGETS)) expect(k).toMatch(/^(linux|darwin)-(x64|arm64)-(swiftshader|metal)$/);
    expect(Object.keys(DESKTOP_TAB_BUDGETS).sort()).toEqual(['darwin-arm64-metal', 'linux-x64-swiftshader']);
    expect(Object.keys(WALKED).sort()).toEqual(Object.keys(DESKTOP_TAB_BUDGETS).sort());
  });
});

describe.each(['linux-x64-swiftshader', 'darwin-arm64-metal'])('the shipped desktop tab budget, %s', (env) => {
  const ci = DESKTOP_TAB_BUDGETS[env];
  const dev = MEMORY_BUDGETS[env];

  it('no ceiling is looser than the dev budget\'s for the same kind and component', () => {
    expect(ci.menu.gpuMiB).toBeLessThanOrEqual(dev.menu.gpuMiB);
    expect(ci.menuAfter.gpuMiB).toBeLessThanOrEqual(dev.menu.gpuMiB);
    expect(ci.board.gpuMiB).toBeLessThanOrEqual(dev.board.gpuMiB);
    expect(ci.mission.gpuMiB).toBeLessThanOrEqual(dev.mission.gpuMiB);
    expect(ci.menu.bitmapsMiB).toBeLessThanOrEqual(dev.menu.bitmapsMiB);
    expect(ci.board.bitmapsMiB).toBeLessThanOrEqual(dev.board.bitmapsMiB);
    expect(ci.mission.bitmapsMiB).toBeLessThanOrEqual(dev.mission.bitmapsMiB);
    expect(ci.menu.jsTotalMiB).toBeLessThanOrEqual(dev.menu.jsTotalMiB);
    expect(ci.menuAfter.jsTotalMiB).toBeLessThanOrEqual(dev.menuAfterJsTotalMiB ?? dev.menu.jsTotalMiB);
    expect(ci.board.jsTotalMiB).toBeLessThanOrEqual(dev.board.jsTotalMiB);
    expect(ci.mission.jsTotalMiB).toBeLessThanOrEqual(dev.mission.jsTotalMiB);
  });

  it('the leak bounds are the dev budget\'s, not looser', () => {
    expect(ci.leak).toEqual(dev.leak);
  });

  it('every tab total is below the sum of its component ceilings (else the total check can never fail on its own)', () => {
    for (const c of [ci.menu, ci.menuAfter, ci.board, ci.mission]) expect(c.tabMiB).toBeLessThan(c.jsTotalMiB + c.gpuMiB + c.bitmapsMiB);
  });

  it('each ceiling is the largest measured reading x its margin, rounded up (the readings are the literals of the walks)', () => {
    const M = JSON.parse(WALKED[env]) as Record<string, { js: number; gpu: number; bmp: number; tab: number }>;
    const up = (x: number): number => Math.ceil(x - 1e-9);
    for (const [kind, c] of [['menu', ci.menu], ['menuAfter', ci.menuAfter], ['board', ci.board], ['mission', ci.mission]] as const) {
      expect(c.jsTotalMiB, `${kind} JS`).toBe(up(M[kind].js * TAB_MARGIN.js));
      expect(c.gpuMiB, `${kind} GPU`).toBe(up(M[kind].gpu * TAB_MARGIN.gpu));
      expect(c.bitmapsMiB, `${kind} bitmaps`).toBe(Math.max(16, up(M[kind].bmp * TAB_MARGIN.bitmaps)));
      expect(c.tabMiB, `${kind} tab`).toBe(up(M[kind].tab * TAB_MARGIN.tab));
    }
  });
});
