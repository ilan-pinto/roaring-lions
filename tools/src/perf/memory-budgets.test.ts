import { describe, expect, it } from 'vitest';
import { gateFor, parseArgs } from './memory-args';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { envKeyFor, judge, MARGIN, MEMORY_BUDGETS, memoryBudgetFor, PREVIEW_INSPECTOR_ON_BUDGETS, PREVIEW_MEMORY_BUDGETS, type MemoryBudget, type Reading } from './memory-budgets';

const MiB = 1048576;

function reading(
  label: string,
  o: { js?: number; gpu?: number; proc?: number; ctx?: number; lost?: number; nodes?: number; bmp?: number } = {}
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
    process: { total: (o.proc ?? 1000) * MiB, byType: {}, method: 'test' },
    inventory: null,
    sim: null,
    uasm: null,
  };
}

const BUDGET: MemoryBudget = {
  conditions: 'test',
  basis: 'dev',
  inspector: 'on',
  menu: { jsTotalMiB: 60, gpuMiB: 120, processMiB: 1200, bitmapsMiB: 16 },
  board: { jsTotalMiB: 40, gpuMiB: 80, processMiB: 800, bitmapsMiB: 16 },
  mission: { jsTotalMiB: 150, gpuMiB: 300, processMiB: 2000, bitmapsMiB: 600 },
  leak: { jsOverMenuPct: 20, gpuOverMenuPct: 2, maxRetainedLostContexts: 0, maxExtraNodes: 50 },
};

function walk(over: Partial<Record<string, Parameters<typeof reading>[1]>> = {}): Reading[] {
  return [
    reading('menu', over.menu),
    reading('board', { js: 30, gpu: 50, proc: 600, ...over.board }),
    reading('start a', { gpu: 240, ...over.start }),
    reading('mission a', { js: 120, gpu: 250, proc: 1800, ...over.mission }),
    reading('late a', { js: 200, gpu: 290, proc: 5000, bmp: 900, ...over.late }),
    reading('orders b', { js: 200, gpu: 290, proc: 5000, bmp: 900, ...over.orders }),
    reading('mixed b', { js: 200, gpu: 290, proc: 5000, bmp: 900, ...over.mixed }),
    reading('menu after a', { js: 55, ...over.after }),
  ];
}

const failures = (rs: Reading[]): string[] => judge(rs, BUDGET).filter((v) => !v.ok).map((v) => v.detail);

describe('judge', () => {
  it('passes a walk inside every budget', () => {
    expect(failures(walk())).toEqual([]);
  });

  it.each([
    ['menu JS', { menu: { js: 61 } }, /menu: JS heap/],
    ['board GPU', { board: { gpu: 81 } }, /board: GPU ledger/],
    ['mission process', { mission: { proc: 2001 } }, /mission a: all Chromium processes/],
    ['mission decoded bitmaps (GH-469 savings 1 and 2 reverted)', { mission: { bmp: 972 } }, /mission a: decoded ImageBitmaps 972\.0 MiB <= 600/],
    ['after-leave JS over the menu', { after: { js: 60.5 } }, /menu after a: JS \+10\.5 MiB \(\+21\.0%\)/],
    ['after-leave GPU over the menu', { after: { gpu: 103 } }, /menu after a: GPU \+3\.0 MiB \(\+3\.0%\)/],
    ['a second live context after leaving', { after: { ctx: 2 } }, /2 live WebGL context/],
    ['a released context still reachable', { after: { lost: 1 } }, /1 released context/],
    ['a left screen\'s DOM still reachable', { after: { nodes: 281 } }, /281 DOM nodes, 51 over/],
  ])('fails on %s', (_name, over, re) => {
    const f = failures(walk(over as never));
    expect(f.length).toBeGreaterThan(0);
    expect(f.some((d) => re.test(d))).toBe(true);
  });

  it('holds the start and the late reading to the mission\'s GPU ceiling, and to nothing else (GH-3173)', () => {
    expect(failures(walk({ start: { gpu: 301 } }))).toEqual(['start a: GPU ledger 301.0 MiB <= 300 (mission)']);
    expect(failures(walk({ late: { gpu: 301, js: 200, proc: 5000 } }))).toEqual(['late a: GPU ledger 301.0 MiB <= 300 (mission)']);
  });

  it('holds the mission with the dearest orders to the same ceiling, and needs its reading (GH-3179)', () => {
    expect(failures(walk({ orders: { gpu: 301 } }))).toEqual(['orders b: GPU ledger 301.0 MiB <= 300 (mission)']);
    expect(failures(walk().filter((r) => r.label !== 'orders b'))).toEqual([
      'no "orders" reading: the mission with the dearest vehicle orders was not read (GH-3179)',
    ]);
  });

  it('holds vehicles and infantry ordered together to the same ceiling, and needs that reading too (GH-3179)', () => {
    expect(failures(walk({ mixed: { gpu: 301 } }))).toEqual(['mixed b: GPU ledger 301.0 MiB <= 300 (mission)']);
    expect(failures(walk().filter((r) => r.label !== 'mixed b'))).toEqual([
      'no "mixed" reading: the mission with vehicles and infantry ordered together was not read (GH-3179)',
    ]);
  });

  it('a walk that did not read the heaviest mission at the start, or late, fails', () => {
    for (const kind of ['start', 'late']) {
      expect(failures(walk().filter((r) => r.label !== `${kind} a`))).toEqual([`no "${kind}" reading: the heaviest mission was not read (GH-3173)`]);
    }
  });

  it('refuses to pass a walk with no baseline or no mission', () => {
    expect(failures(walk().filter((r) => r.label !== 'menu'))).toHaveLength(1);
    expect(failures(walk().filter((r) => !r.label.startsWith('mission')))).toHaveLength(1);
    expect(failures(walk().filter((r) => !r.label.startsWith('menu after')))).toHaveLength(1);
  });
});

describe('the after-leave JS ceiling (lead ruling 10 Nov, GH-746)', () => {
  const AFTER: MemoryBudget = { ...BUDGET, menuAfterJsTotalMiB: 64 };
  const fails = (rs: Reading[]): string[] => judge(rs, AFTER).filter((v) => !v.ok).map((v) => v.detail);
  it('holds a menu after leaving to its own ceiling, and only that reading', () => {
    expect(fails(walk({ menu: { js: 55 }, after: { js: 63 } }))).toEqual([]);
    expect(fails(walk({ menu: { js: 55 }, after: { js: 64.5 } }))).toEqual([expect.stringMatching(/menu after a: JS heap \+ ArrayBuffers 64\.5 MiB <= 64 \(menu after a mission\)/)]);
    // the first menu keeps the menu ceiling (60 here)
    expect(fails(walk({ menu: { js: 61 }, after: { js: 63 } })).some((d) => /^menu: JS heap/.test(d))).toBe(true);
  });
  it('the shipped CI budget: 78 after leaving, 65 for the first menu', () => {
    const ci = MEMORY_BUDGETS['linux-x64-swiftshader'];
    // lead ruling 10 Nov (GH-1197 P1): 72. Was 70. Lead ruling 20 Nov 2026 (GH-1400, ragdolls ON, the Rapier module): 78. Was 72.
    expect(ci.menuAfterJsTotalMiB).toBe(78);
    expect(ci.menu.jsTotalMiB).toBe(65);
  });
});

describe('the after-leave PROCESS ceiling (GH-2905)', () => {
  const withAfter: MemoryBudget = { ...BUDGET, menuAfterProcessMiB: 1500 };
  const procFails = (rs: Reading[], b: MemoryBudget): string[] => judge(rs, b).filter((v) => !v.ok && /all Chromium processes/.test(v.detail)).map((v) => v.detail);
  it('holds a menu after leaving to its own process ceiling, and the first menu still to the menu one', () => {
    expect(procFails(walk({ after: { proc: 1400 } }), withAfter)).toEqual([]);
    expect(procFails(walk({ after: { proc: 1501 } }), withAfter)).toEqual(['menu after a: all Chromium processes 1501.0 MiB <= 1500 (menu after a mission)']);
    expect(procFails(walk({ menu: { proc: 1201 }, after: { proc: 1400 } }), withAfter)).toEqual(['menu: all Chromium processes 1201.0 MiB <= 1200 (menu)']);
  });
  it('without the field, a menu after leaving is held to the menu ceiling, as before', () => {
    expect(procFails(walk({ after: { proc: 1201 } }), BUDGET)).toEqual(['menu after a: all Chromium processes 1201.0 MiB <= 1200 (menu)']);
  });
  it('the process field alone leaves the after-leave JS ceiling at the menu one', () => {
    const js = judge(walk({ after: { js: 61, proc: 1400 } }), withAfter).filter((v) => !v.ok).map((v) => v.detail);
    expect(js.some((d) => /^menu after a: JS heap \+ ArrayBuffers 61\.0 MiB <= 60 \(menu after a mission\)/.test(d))).toBe(true);
  });
});

// Lead ruling 20 Nov 2026 (GH-1400): exactly two limits moved, and every other one is pinned here at its value before the
// ruling, so a drive-by loosening of another reads red. The Metal target is local only and was not touched.
describe('the shipped CI limits after the GH-1400 ruling', () => {
  const ci = MEMORY_BUDGETS['linux-x64-swiftshader'];
  it('moved: the JS leak bound is +27% (lead, 26 Nov; +25% from 20 Nov before it)', () => {
    expect(ci.leak.jsOverMenuPct).toBe(27);
  });
  it('did not move: every other memory and GPU limit', () => {
    expect(ci.menu).toEqual({ jsTotalMiB: 65, gpuMiB: 266, processMiB: 1406, bitmapsMiB: 16 });
    // board JS is the lead's ruling of 21 Dec 2026 (GH-73 fortification code, 27 -> 28); GPU, process and bitmaps did not move.
    expect(ci.board).toEqual({ jsTotalMiB: 28, gpuMiB: 159, processMiB: 810, bitmapsMiB: 16 });
    // mission JS and bitmaps are the GH-2177 ratchet's (154 -> 149, 161 -> 148, from run 48703957421); GPU and process
    // did not move.
    expect(ci.mission).toEqual({ jsTotalMiB: 149, gpuMiB: 1015, processMiB: 2511, bitmapsMiB: 148 });
    expect(ci.leak.gpuOverMenuPct).toBe(2);
    expect(ci.leak.maxRetainedLostContexts).toBe(0);
    expect(ci.leak.maxExtraNodes).toBe(50);
    expect(MEMORY_BUDGETS['darwin-arm64-metal'].leak.jsOverMenuPct).toBe(30);
    expect(MEMORY_BUDGETS['darwin-arm64-metal'].menuAfterJsTotalMiB).toBeUndefined();
  });

  // The CI walk's own first menu is 62.2 MiB (run 44578814135); the readings below are that walk with the Rapier module
  // resident (the three CI readings) and then with a leak added on top of it.
  const FIRST = 62.2;
  const withModule = (after: { js?: number; gpu?: number; ctx?: number; nodes?: number; lost?: number }): string[] =>
    judge(
      [
        reading('menu', { js: FIRST, gpu: 243, proc: 842, nodes: 501 }),
        reading('board', { js: 25.2, gpu: 138, proc: 625, nodes: 650 }),
        reading('start a'),
        reading('mission a', { js: 147, gpu: 889, proc: 2046, bmp: 64 }),
        reading('late a'), reading('orders b'), reading('mixed b'),
        reading('menu after a', { js: 77.6, gpu: 243, proc: 1183, nodes: 501, ...after }),
      ],
      ci
    )
      .filter((v) => !v.ok)
      .map((v) => v.detail);

  it('now passes the three readings that were red (77.6, 74.8, 75.8) and nothing else', () => {
    expect(withModule({})).toEqual([]);
    expect(withModule({ js: 74.8 })).toEqual([]);
    expect(withModule({ js: 75.8 })).toEqual([]);
  });

  it('still goes red at the edge of both raised limits', () => {
    // 78.5 is over the 78 ceiling; +27% of 62.2 is 79.0, so the ceiling is the binding one there, and a walk with a
    // lower first menu shows the percentage on its own below.
    expect(withModule({ js: 78.5 }).some((d) => /JS heap \+ ArrayBuffers 78\.5 MiB <= 78 \(menu after a mission\)/.test(d))).toBe(true);
    const bound = judge(
      [reading('menu', { js: 40, gpu: 243, proc: 842, nodes: 501 }), reading('board', { js: 25.2, gpu: 138, proc: 625 }), reading('start a'), reading('late a'), reading('orders b'), reading('mixed b'), reading('mission a', { js: 100, gpu: 889, proc: 2046, bmp: 64 }), reading('menu after a', { js: 50.2, gpu: 243, proc: 1183, nodes: 501 })],
      ci
    )
      .filter((v) => !v.ok)
      .map((v) => v.detail);
    expect(bound).toEqual([]);
    // +27.5% still fails (51.0 over a first menu of 40.0), and exactly +27% passes (50.8).
    const leakOf = (after: number): string[] =>
      judge([reading('menu', { js: 40 }), reading('board', { js: 25.2 }), reading('start a'), reading('late a'), reading('orders b'), reading('mixed b'), reading('mission a', { js: 100, gpu: 889, proc: 2046, bmp: 64 }), reading('menu after a', { js: after })], ci)
        .filter((v) => !v.ok && /\(leak\)/.test(v.detail))
        .map((v) => v.detail);
    expect(leakOf(51.0).some((d) => /JS \+11\.0 MiB \(\+27\.5%\) over the first menu's 40\.0 <= \+27% \(leak\)/.test(d))).toBe(true);
    expect(leakOf(50.8)).toEqual([]);
    // The CI reading the ruling answers (run 45855445130): +26.9% over a first menu of 58.5 now passes.
    expect(judge([reading('menu', { js: 58.5 }), reading('board', { js: 25.6 }), reading('start a'), reading('late a'), reading('orders b'), reading('mixed b'), reading('mission a', { js: 142.2, gpu: 891, proc: 2068, bmp: 64 }), reading('menu after a', { js: 74.2 })], ci).filter((v) => !v.ok && /\(leak\)/.test(v.detail))).toEqual([]);
  });

  it('a mission\'s world left alive per mission still goes red, on the limits that were not moved', () => {
    // A retained renderer and scene shows as a second live WebGL context, extra GPU ledger bytes, and DOM nodes.
    const leaky = withModule({ gpu: 243 + 40, ctx: 2, nodes: 501 + 80 });
    expect(leaky.some((d) => /2 live WebGL context/.test(d))).toBe(true);
    expect(leaky.some((d) => /GPU \+40\.0 MiB/.test(d))).toBe(true);
    expect(leaky.some((d) => /80 over the first menu's 501/.test(d))).toBe(true);
    // ...and a context released but still reachable after GC.
    expect(withModule({ lost: 1 }).some((d) => /1 released context/.test(d))).toBe(true);
    // The Rapier module alone (JS only, no context, GPU or DOM growth) is exactly what the two raised limits admit.
    expect(withModule({ js: 77.6 })).toEqual([]);
  });
});

// GH-1818: the darwin mission JS ceiling by map size. The numbers are literals from GH-1816's Metal readings and the
// lead's ruling (153 MiB up to 48x48, 512 MiB up to 128x128), never read back from the budget under test.
describe('the mission JS ceiling by map size (GH-1818)', () => {
  const darwin = MEMORY_BUDGETS['darwin-arm64-metal'];
  /** The shipped darwin budget's own checks, for one mission on a w x h map at `js` MiB. */
  const fails = (js: number, w: number | null, h = w): string[] => {
    const rs = walk({ mission: { js, gpu: 250, proc: 1800 } }).map((r) =>
      r.label === 'mission a' ? { ...r, sim: w === null || h === null ? null : { entityCount: 0, tick: 0, flowFields: null, width: w, height: h } } : r
    );
    return judge(rs, darwin).filter((v) => !v.ok && v.detail.startsWith('mission a')).map((v) => v.detail);
  };

  it("passes the shipped large maps at GH-1816's highest readings", () => {
    expect(fails(132.5, 48)).toEqual([]); // milh_flats
    expect(fails(157.2, 80)).toEqual([]); // rujm_sawda
    expect(fails(173.0, 96)).toEqual([]); // milh_flats_l
    expect(fails(174.0, 96)).toEqual([]); // wadi_tarfan_l
  });

  it('a 48x48 mission is still held to 153', () => {
    expect(fails(153, 48)).toEqual([]);
    expect(fails(153.5, 48)).toEqual([expect.stringMatching(/mission a: JS heap \+ ArrayBuffers 153\.5 MiB <= 153 \(mission, map 48x48: class up to 48x48\)/)]);
    expect(fails(153.5, 32)).toHaveLength(1); // a smaller map takes the same class
  });

  it('a large map pushed past its class ceiling fails', () => {
    expect(fails(512, 96)).toEqual([]);
    expect(fails(512.5, 96)).toEqual([expect.stringMatching(/JS heap \+ ArrayBuffers 512\.5 MiB <= 512 \(mission, map 96x96: class up to 128x128\)/)]);
    expect(fails(512.5, 128)).toHaveLength(1);
    expect(fails(512.5, 49, 48)).toHaveLength(1); // one tile over 48x48 is already the large class
    expect(fails(153.5, 49, 48)).toEqual([]);
  });

  it('a map larger than 128x128 has no class and fails, whatever its JS', () => {
    expect(fails(100, 129, 128)).toEqual([expect.stringMatching(/map 129x128 \(16512 tiles\) is larger than every mission size class/)]);
  });

  it('an oversize map still has its GPU, process and bitmap checks, and no second JS line', () => {
    const rs = walk({ mission: { js: 9999, gpu: 2000, proc: 9000, bmp: 999 } }).map((r) =>
      r.label === 'mission a' ? { ...r, sim: { entityCount: 0, tick: 0, flowFields: null, width: 129, height: 128 } } : r
    );
    const all = judge(rs, darwin).filter((v) => v.detail.startsWith('mission a'));
    expect(all.filter((v) => v.detail.includes('JS heap'))).toEqual([]);
    expect(all.filter((v) => !v.ok).map((v) => v.detail)).toEqual([
      expect.stringMatching(/larger than every mission size class/),
      expect.stringMatching(/GPU ledger 2000\.0 MiB <= 1015/),
      expect.stringMatching(/all Chromium processes 9000\.0 MiB <= 2880/),
      expect.stringMatching(/decoded ImageBitmaps 999\.0 MiB <= 161/),
    ]);
  });

  it('the large class still enforces GPU, process and bitmaps', () => {
    const rs = walk({ mission: { js: 174, gpu: 1100, proc: 2900, bmp: 200 } }).map((r) =>
      r.label === 'mission a' ? { ...r, sim: { entityCount: 0, tick: 0, flowFields: null, width: 96, height: 96 } } : r
    );
    expect(judge(rs, darwin).filter((v) => !v.ok && v.detail.startsWith('mission a')).map((v) => v.detail)).toEqual([
      expect.stringMatching(/mission a: GPU ledger 1100\.0 MiB <= 1015/),
      expect.stringMatching(/mission a: all Chromium processes 2900\.0 MiB <= 2880/),
      expect.stringMatching(/mission a: decoded ImageBitmaps 200\.0 MiB <= 161/),
    ]);
  });

  it('every shipped size-class table is strictly ascending by maxTiles (find() takes the first fit)', () => {
    for (const b of Object.values(MEMORY_BUDGETS)) {
      const t = (b.missionJsBySize ?? []).map((c) => c.maxTiles);
      for (let i = 1; i < t.length; i++) expect(t[i]).toBeGreaterThan(t[i - 1]);
    }
    expect(darwin.missionJsBySize?.map((c) => [c.maxTiles, c.jsTotalMiB])).toEqual([[2304, 153], [16384, 512]]);
  });

  it('a mission whose map size was not read is held to the strictest ceiling, 153', () => {
    expect(fails(153, null)).toEqual([]);
    expect(fails(174.0, null)).toEqual([expect.stringMatching(/174\.0 MiB <= 153 \(mission, map size unread: the strictest class\)/)]);
  });

  // No literal for linux's own ceiling here: it moves under its own rulings (PR 1833 lowers it), and this test is only
  // about the split.
  it('linux is not split: one mission ceiling for every map size', () => {
    expect(MEMORY_BUDGETS['linux-x64-swiftshader'].missionJsBySize).toBeUndefined();
  });
});

describe('the shipped CI mission ceilings (GH-1739 R7: 160 -> 154; GH-2177 ratchet: 154 -> 149, bitmaps 161 -> 148)', () => {
  const ci = MEMORY_BUDGETS['linux-x64-swiftshader'];
  const missionJs = (js: number): boolean | undefined =>
    judge(walk({ mission: { js } }), ci).find((v) => /^mission a: JS heap/.test(v.detail))?.ok;
  const missionBitmaps = (bmp: number): boolean | undefined =>
    judge(walk({ mission: { bmp } }), ci).find((v) => /^mission a: decoded ImageBitmaps/.test(v.detail))?.ok;
  it('passes the worst reading of dev run 48703957421 and fails one the old ceiling let through', () => {
    // literals: umm_zeitoun_4 119.2 MiB and khan_rafid_3 128.0 MiB of bitmaps (dev push run 48703957421, after PR 2180)
    expect(missionJs(119.2)).toBe(true);
    expect(missionJs(149)).toBe(true);
    expect(missionJs(149.1)).toBe(false);
    // 150 passed at 154; the pre-trim 154.5 (PR 1684's run, 22 Nov) still fails
    expect(missionJs(150)).toBe(false);
    expect(missionJs(154.5)).toBe(false);
    expect(missionBitmaps(128)).toBe(true);
    expect(missionBitmaps(148)).toBe(true);
    expect(missionBitmaps(148.1)).toBe(false);
    expect(missionBitmaps(161)).toBe(false);
  });
});

describe('envKeyFor', () => {
  it('keys on the rasteriser the browser reported', () => {
    expect(envKeyFor('linux', 'x64', 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)')).toBe(
      'linux-x64-swiftshader'
    );
    expect(envKeyFor('darwin', 'arm64', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)')).toBe(
      'darwin-arm64-metal'
    );
  });

  it('has no budget it was never measured for', () => {
    for (const k of Object.keys(MEMORY_BUDGETS)) expect(k).toMatch(/^(linux|darwin)-(x64|arm64)-(swiftshader|metal)$/);
  });
});

// GH-2905: the gate judges the production bundle. Literal oracles: the 8 Dec production readings (GH-2070's walks) are written
// here, not imported, and every seed ceiling is recomputed from them.
describe('the production-bundle budgets (GH-2905)', () => {
  const up = (x: number, m: number): number => Math.ceil(x * m);
  it('judges a walk only by a budget measured on its own basis', () => {
    for (const env of ['linux-x64-swiftshader', 'darwin-arm64-metal']) {
      expect(memoryBudgetFor(env, 'preview', 'on')?.basis).toBe('preview');
      expect(memoryBudgetFor(env, 'dev', 'on')?.basis).toBe('dev');
      // GH-3071: the Linux runner's production budget is measured with the inspector off; the one it had with it on is kept beside it.
      const linux = env === 'linux-x64-swiftshader';
      expect(memoryBudgetFor(env, 'preview', 'on')).toBe((linux ? PREVIEW_INSPECTOR_ON_BUDGETS : PREVIEW_MEMORY_BUDGETS)[env]);
      expect(memoryBudgetFor(env, 'preview', 'off')).toBe(linux ? PREVIEW_MEMORY_BUDGETS[env] : undefined);
      expect(memoryBudgetFor(env, 'dev', 'on')).toBe(MEMORY_BUDGETS[env]);
      expect(memoryBudgetFor(env, 'dev', 'off')).toBeUndefined();
    }
    expect(memoryBudgetFor('linux-x64-gpu', 'preview', 'on')).toBeUndefined();
    expect(memoryBudgetFor('linux-x64-gpu', 'dev', 'on')).toBeUndefined();
    for (const b of Object.values(MEMORY_BUDGETS)) expect(b.basis).toBe('dev');
    for (const b of Object.values(PREVIEW_MEMORY_BUDGETS)) expect(b.basis).toBe('preview');
  });

  it('every JS, GPU and bitmap seed is min(the dev ceiling, the 8 Dec production reading x MARGIN, rounded up)', () => {
    const READ = {
      'linux-x64-swiftshader': { menu: [50.47, 239.35], menuAfter: 59.83, board: [15.91, 138.25], mission: [135.36, 960.44] },
      'darwin-arm64-metal': { menu: [52.1, 239.35], menuAfter: 60.82, board: [16.37, 138.22], mission: [131.95, 960.44] },
    } as const;
    for (const [env, r] of Object.entries(READ)) {
      const dev = MEMORY_BUDGETS[env];
      const p = PREVIEW_MEMORY_BUDGETS[env];
      for (const kind of ['menu', 'board', 'mission'] as const) {
        expect(p[kind].jsTotalMiB, `${env} ${kind} js`).toBe(Math.min(dev[kind].jsTotalMiB, up(r[kind][0], MARGIN.js)));
        expect(p[kind].gpuMiB, `${env} ${kind} gpu`).toBe(Math.min(dev[kind].gpuMiB, up(r[kind][1], MARGIN.gpu)));
        expect(p[kind].bitmapsMiB, `${env} ${kind} bitmaps`).toBe(dev[kind].bitmapsMiB);
      }
      const devAfter = dev.menuAfterJsTotalMiB ?? dev.menu.jsTotalMiB;
      expect(p.menuAfterJsTotalMiB, `${env} menu after`).toBe(Math.min(devAfter, up(r.menuAfter, MARGIN.js)));
      expect(p.leak).toEqual(dev.leak);
    }
    // The literal values, so a change to MARGIN or a dev ceiling shows here as a number.
    expect(PREVIEW_MEMORY_BUDGETS['linux-x64-swiftshader'].board.jsTotalMiB).toBe(20);
    expect(PREVIEW_MEMORY_BUDGETS['linux-x64-swiftshader'].menu.jsTotalMiB).toBe(64);
    expect(PREVIEW_MEMORY_BUDGETS['linux-x64-swiftshader'].menuAfterJsTotalMiB).toBe(75);
    expect(PREVIEW_MEMORY_BUDGETS['darwin-arm64-metal'].board.jsTotalMiB).toBe(21);
    for (const env of ['linux-x64-swiftshader', 'darwin-arm64-metal']) {
      const p = PREVIEW_MEMORY_BUDGETS[env];
      expect([p.menu.gpuMiB, p.board.gpuMiB, p.mission.gpuMiB], `${env} gpu`).toEqual([266, 159, 1015]);
      expect([p.menu.bitmapsMiB, p.board.bitmapsMiB], `${env} bitmaps`).toEqual([16, 16]);
    }
    expect(PREVIEW_MEMORY_BUDGETS['linux-x64-swiftshader'].mission.bitmapsMiB).toBe(148);
    expect(PREVIEW_MEMORY_BUDGETS['darwin-arm64-metal'].mission.bitmapsMiB).toBe(161);
  });

  // GH-3071. Literal oracle: the all-Chromium-processes readings of CI run 51234202386 (PR 3079, three attempts of the `memory` job, the same walk
  // with the network inspector off, three missions each), copied from its logs: the LARGEST of each kind over the 3 x 3 walks.
  //   menu (first menu and the one after the board, n=6) 765.5 .. 838.4   board (n=3) 537 .. 561.1   mission (n=9) 1724 .. 1872.6   menu after a leave (n=9) 867 .. 915.9
  // Each ceiling is that x MARGIN.processOff 1.07, rounded up. The 1.07 is not a feeling: leaving one whole run out and ceiling-ing the other two
  // from their largest reading, the unseen run's largest read at most 1.038 over it (menu 1.037, board 1.038, mission 1.020, menu after 1.010), so
  // 1.07 is 1.9 times the worst run-to-run excess measured, and 4% to 5% of the walk's own spread above the largest reading seen.
  it('the linux process ceilings (inspector off) are the PR 3079 CI readings x 1.07, rounded up, and every one is lower than before', () => {
    const p = PREVIEW_MEMORY_BUDGETS['linux-x64-swiftshader'];
    const was = PREVIEW_INSPECTOR_ON_BUDGETS['linux-x64-swiftshader'];
    expect(p.inspector).toBe('off');
    expect(p.menu.processMiB).toBe(up(838.4, MARGIN.processOff)); // the first "menu" of attempt 3
    expect(p.menuAfterProcessMiB).toBe(up(915.9, MARGIN.processOff)); // "menu after umm_zeitoun_4_clearance", attempt 2
    expect(p.mission.processMiB).toBe(up(1872.6, MARGIN.processOff)); // "mission umm_zeitoun_4_clearance", attempt 1
    expect(p.board.processMiB).toBe(up(561.1, MARGIN.processOff));
    expect([p.menu.processMiB, p.menuAfterProcessMiB, p.board.processMiB, p.mission.processMiB]).toEqual([898, 981, 601, 2004]);
    expect(MARGIN.processOff).toBe(1.07);
    expect(p.menu.processMiB).toBeLessThan(was.menu.processMiB);
    expect(p.menuAfterProcessMiB ?? 0).toBeLessThan(was.menuAfterProcessMiB ?? 0);
    expect(p.board.processMiB).toBeLessThan(was.board.processMiB);
    expect(p.mission.processMiB).toBeLessThan(was.mission.processMiB);
    // The logical ceilings (JS, GPU, bitmaps) do not depend on the inspector and did not move.
    for (const kind of ['menu', 'board', 'mission'] as const) {
      for (const k of ['jsTotalMiB', 'gpuMiB', 'bitmapsMiB'] as const) expect(p[kind][k], `${kind} ${k}`).toBe(was[kind][k]);
    }
    expect(p.menuAfterJsTotalMiB).toBe(was.menuAfterJsTotalMiB);
    expect(p.leak).toEqual(was.leak);
  });

  it('the inspector-on linux budget is today\'s, unchanged (PR 2913\'s CI n=1 x 1.25)', () => {
    const was = PREVIEW_INSPECTOR_ON_BUDGETS['linux-x64-swiftshader'];
    expect(was.inspector).toBe('on');
    expect(was.menu.processMiB).toBe(up(1038.7559, 1.25));
    expect(was.menuAfterProcessMiB).toBe(up(1566.5176, 1.25));
    expect(was.mission.processMiB).toBe(up(2428.8613, 1.25));
    expect([was.menu.processMiB, was.menuAfterProcessMiB, was.board.processMiB, was.mission.processMiB]).toEqual([1299, 1959, 810, 3037]);
  });

  // GH-3071 acceptance: a leak of about 100 MiB that today's gate misses and the new one catches. Literal oracle: the readings of CI run
  // 51234202386 attempt 1, the same walk, each way: the menu after the third leave read 1659.4 MiB with the inspector on and 906.0 with it off.
  // The leak is added to each reading the way a retained 100 MiB buffer adds to a process total, once the mission is left.
  describe('an injected leak is invisible to the old gate and red on the new one', () => {
    const withLeak = (afterProc: number, leakMiB: number): Reading[] => [
      reading('menu', { js: 40.4, gpu: 242.4, proc: 783.1 }),
      reading('board', { js: 15.7, gpu: 138.3, proc: 561.1 }),
      reading('menu (again, after the board)', { js: 40.9, gpu: 242.4, proc: 808.2 }),
      reading('mission a', { js: 89.6, gpu: 884.2, proc: 1792.5, bmp: 128 }),
      reading('menu after a', { js: 48.4, gpu: 242.4, proc: afterProc + leakMiB }),
    ];
    const bad = (rs: Reading[], b: MemoryBudget): string[] => judge(rs, b).filter((v) => !v.ok && /all Chromium processes/.test(v.detail)).map((v) => v.detail);
    const off = PREVIEW_MEMORY_BUDGETS['linux-x64-swiftshader'];
    const on = PREVIEW_INSPECTOR_ON_BUDGETS['linux-x64-swiftshader'];
    it('no leak: both gates pass their own walk', () => {
      expect(bad(withLeak(906.0, 0), off)).toEqual([]);
      expect(bad(withLeak(1659.4, 0), on)).toEqual([]);
    });
    it('125 MiB held after the leave: the old gate passes it, the new one fails it', () => {
      expect(bad(withLeak(1659.4, 125), on)).toEqual([]); // 1784.4 <= 1959
      expect(bad(withLeak(906.0, 125), off)).toEqual(['menu after a: all Chromium processes 1031.0 MiB <= 981 (menu after a mission)']);
    });
    it('the old gate misses a leak up to 299 MiB on that reading and the new one catches it from 76 MiB', () => {
      expect(bad(withLeak(1659.4, 299), on)).toEqual([]); // 1958.4 <= 1959
      expect(bad(withLeak(1659.4, 300), on).length).toBe(1);
      expect(bad(withLeak(906.0, 74), off)).toEqual([]); // 980.0 <= 981
      expect(bad(withLeak(906.0, 76), off).length).toBe(1);
    });
  });

  // GH-3174, 27 Dec: re-read on the production bundle, none moved. The board is crossed (670.4 by `perf:memory`, 683.2 without
  // inspection) and stays until the growth over the reading behind 662 is understood.
  it('darwin keeps the dev process ceilings: re-read on GH-3174, none moved', () => {
    const p = PREVIEW_MEMORY_BUDGETS['darwin-arm64-metal'];
    const dev = MEMORY_BUDGETS['darwin-arm64-metal'];
    for (const kind of ['menu', 'board', 'mission'] as const) expect(p[kind].processMiB, kind).toBe(dev[kind].processMiB);
    expect([p.menu.processMiB, p.board.processMiB, p.mission.processMiB]).toEqual([1743, 662, 2880]);
    expect(p.menuAfterProcessMiB).toBeUndefined();
    expect(judge(walk({ board: { proc: 670.4 } }), p).filter((v) => v.detail.startsWith('board: all Chromium'))).toMatchObject([{ ok: false }]);
  });

  it('no production ceiling is looser than the dev one (GH-3071: the process exemptions the lead ruled for the inspector-on walk are gone)', () => {
    for (const [env, p] of Object.entries(PREVIEW_MEMORY_BUDGETS)) {
      const dev = MEMORY_BUDGETS[env];
      for (const kind of ['menu', 'board', 'mission'] as const) {
        for (const k of ['jsTotalMiB', 'gpuMiB', 'bitmapsMiB'] as const) expect(p[kind][k], `${env} ${kind} ${k}`).toBeLessThanOrEqual(dev[kind][k]);
        expect(p[kind].processMiB, `${env} ${kind} process`).toBeLessThanOrEqual(dev[kind].processMiB);
      }
      expect(p.menuAfterJsTotalMiB ?? p.menu.jsTotalMiB).toBeLessThanOrEqual(dev.menuAfterJsTotalMiB ?? dev.menu.jsTotalMiB);
      expect(p.menuAfterProcessMiB ?? p.menu.processMiB).toBeLessThanOrEqual(dev.menuAfterProcessMiB ?? dev.menu.processMiB);
    }
  });

  it('PR 2913\'s CI walk passes every process ceiling, and a reading just over each fails', () => {
    const p = PREVIEW_INSPECTOR_ON_BUDGETS['linux-x64-swiftshader']; // the inspector-on budget: PR 2913's walk was read with it on
    const proc = (rs: Reading[]): string[] => judge(rs, p).filter((v) => !v.ok && /all Chromium processes/.test(v.detail)).map((v) => v.detail);
    const ci = (o: { menu?: number; after?: number; mission?: number; board?: number } = {}): Reading[] => [
      reading('menu', { js: 40.6, gpu: 242.4, proc: 911.4 }),
      reading('board', { js: 16.3, gpu: 138.3, proc: o.board ?? 680.2 }),
      reading('menu (again, after the board)', { js: 41.5, gpu: 242.4, proc: o.menu ?? 1038.8 }),
      reading('start a'),
      reading('mission a', { js: 90.5, gpu: 884.2, proc: o.mission ?? 2428.9, bmp: 128 }),
      reading('late a'), reading('orders b'), reading('mixed b'),
      reading('menu after a', { js: 49.8, gpu: 242.4, proc: o.after ?? 1566.5 }),
    ];
    expect(proc(ci())).toEqual([]);
    expect(proc(ci({ menu: 1299.5 }))).toEqual(['menu (again, after the board): all Chromium processes 1299.5 MiB <= 1299 (menu)']);
    expect(proc(ci({ after: 1959.5 }))).toEqual(['menu after a: all Chromium processes 1959.5 MiB <= 1959 (menu after a mission)']);
    expect(proc(ci({ board: 810.5 }))).toEqual(['board: all Chromium processes 810.5 MiB <= 810 (board)']);
    expect(proc(ci({ mission: 3037.5 }))).toEqual(['mission a: all Chromium processes 3037.5 MiB <= 3037 (mission)']);
  });

  it("CI's memory job builds the bundle and walks it with --serve=preview; the census stays on the dev server", () => {
    const ci = readFileSync(join(import.meta.dirname, '..', '..', '..', '.github', 'workflows', 'ci.yml'), 'utf8');
    const build = ci.indexOf('name: memory -- build the production bundle');
    const walk = ci.indexOf('run: pnpm perf:memory -- --part=${{ matrix.part }} --serve=preview --inspector=off --port=5179');
    expect(build).toBeGreaterThan(0);
    expect(walk).toBeGreaterThan(build);
    expect(ci.slice(build, walk)).toContain('run: pnpm build');
    expect(ci).toContain('run: pnpm perf:census -- --port=5183');
  });

  // GH-3071: the gate's walk says which inspector it is judged with, and it is the budget measured that way (a walk made the other way is exit 3).
  // GH-3430: one walk line, run once per part, and one line that judges the two files it writes.
  // GH-3448: the matrix has a third leg, the census, which the walk step skips; the walk's parts are still the two the judge reads.
  it("CI's gate walk is the inspector-off walk, judged by the inspector-off budget, and it is the only perf:memory walk in the job", () => {
    const ci = readFileSync(join(import.meta.dirname, '..', '..', '..', '.github', 'workflows', 'ci.yml'), 'utf8');
    const lines = ci.split('\n').filter((l) => /run: pnpm perf:memory -- /.test(l));
    expect(lines.length).toBe(2);
    const flags = (line: string) => /run: pnpm perf:memory -- (.+)$/.exec(line)![1]!.replace(/\$\{\{ matrix\.part \}\}/g, '{p}').trim().split(/\s+/);
    expect(ci).toContain('part: [walk, orders, census]');
    expect(ci).toMatch(/name: memory -- the walk, and the leave \(this part\)\n {8}if: matrix\.part != 'census'\n/);
    const parts = ['walk', 'orders'].map((p) => parseArgs(flags(lines[0]!).map((f) => f.replace('{p}', p)), '/repo'));
    for (const args of parts) {
      expect(args).toMatchObject({ gate: false, inspector: 'off', serve: 'preview' });
      expect(gateFor('linux-x64-swiftshader', args)?.conditions).toBe(PREVIEW_MEMORY_BUDGETS['linux-x64-swiftshader'].conditions);
    }
    const judged = parseArgs(flags(lines[1]!), '/repo');
    expect(judged.gate).toBe(true);
    expect(judged.judgeFiles).toEqual(parts.map((a) => a.out));
  });
});
