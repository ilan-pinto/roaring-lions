import { describe, expect, it } from 'vitest';
import { envKeyFor, judge, MEMORY_BUDGETS, type MemoryBudget, type Reading } from './memory-budgets';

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
  menu: { jsTotalMiB: 60, gpuMiB: 120, processMiB: 1200, bitmapsMiB: 16 },
  board: { jsTotalMiB: 40, gpuMiB: 80, processMiB: 800, bitmapsMiB: 16 },
  mission: { jsTotalMiB: 150, gpuMiB: 300, processMiB: 2000, bitmapsMiB: 600 },
  leak: { jsOverMenuPct: 20, gpuOverMenuPct: 2, maxRetainedLostContexts: 0, maxExtraNodes: 50 },
};

function walk(over: Partial<Record<string, Parameters<typeof reading>[1]>> = {}): Reading[] {
  return [
    reading('menu', over.menu),
    reading('board', { js: 30, gpu: 50, proc: 600, ...over.board }),
    reading('mission a', { js: 120, gpu: 250, proc: 1800, ...over.mission }),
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
  it('the shipped CI budget: 72 after leaving, 65 for the first menu', () => {
    const ci = MEMORY_BUDGETS['linux-x64-swiftshader'];
    // lead ruling 10 Nov (GH-1197 P1): 72. Was 70.
    expect(ci.menuAfterJsTotalMiB).toBe(72);
    expect(ci.menu.jsTotalMiB).toBe(65);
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

describe('the shipped CI mission JS ceiling (GH-1739 R7: 160 -> 154)', () => {
  const ci = MEMORY_BUDGETS['linux-x64-swiftshader'];
  const missionJs = (js: number): boolean | undefined =>
    judge(walk({ mission: { js } }), ci).find((v) => /^mission a: JS heap/.test(v.detail))?.ok;
  it('passes the worst post-trim dev reading and fails the pre-trim one', () => {
    // literals: umm_zeitoun_4 138.2 MiB (run 45789675144, after PR 1794) and 154.5 (PR 1684's run, 22 Nov)
    expect(missionJs(138.2)).toBe(true);
    expect(missionJs(154.5)).toBe(false);
    expect(missionJs(154)).toBe(true);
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
