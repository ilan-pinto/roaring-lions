// GH-3094, report-only. Old sim against new in headless Chromium: the sim alone, no game, no server, no music.
//   node tools/src/perf/target-scan-bench.mjs [pairs=12]      (after pnpm install; `dense` is the worst case, `apart` the usual one)
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, cpSync, readdirSync } from 'node:fs';
import { tmpdir, loadavg } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..'), pairs = Number(process.argv[2] ?? 12), OLD = '586b5549c';
const pn = path.join(root, 'node_modules/.pnpm'), es = path.join(pn, readdirSync(pn).filter((d) => d.startsWith('esbuild@')).at(-1), 'node_modules/esbuild/bin/esbuild');
const tmp = mkdtempSync(path.join(tmpdir(), 'gh3094-')); const js = {};
for (const v of ['old', 'new']) {
  const src = path.join(tmp, v); cpSync(path.join(root, 'packages/sim/src'), src, { recursive: true });
  if (v === 'old') writeFileSync(path.join(src, 'sim.ts'), execFileSync('git', ['show', `${OLD}:packages/sim/src/sim.ts`], { cwd: root, maxBuffer: 1e8 }));
  execFileSync(es, [path.join(here, 'target-scan-bench-scene.ts'), '--bundle', '--format=iife', `--alias:@lions/sim=${path.join(src, 'index.ts')}`, `--outfile=${path.join(tmp, v + '.js')}`], { stdio: 'pipe' });
  js[v] = readFileSync(path.join(tmp, v + '.js'), 'utf8');
}
if (js.old === js.new) throw new Error('both bundles are the same code: nothing to compare');
const browser = await chromium.launch({ headless: true });
console.log('Chromium', browser.version(), '| load', loadavg().map((x) => x.toFixed(1)).join(' '));
const run = async (v, mode, seed) => { const p = await browser.newPage(); await p.addScriptTag({ content: js[v] }); const r = await p.evaluate(([m, s]) => globalThis.bench(m, s), [mode, seed]); await p.close(); return r; };
const mid = (a) => [...a].sort((x, y) => x - y)[a.length >> 1], pc = (a) => `${(100 * mid(a)).toFixed(1)}% (${(100 * Math.min(...a)).toFixed(1)} to ${(100 * Math.max(...a)).toFixed(1)})`;
try {
  for (const mode of ['apart', 'dense']) {
    const d = { total: [], median: [], p95: [] }; let same = true, fires = 0, ms = 0;
    for (let i = 0; i < pairs; i++) { const seed = 1 + (i % 4); const x = {}; for (const v of i % 2 ? ['old', 'new'] : ['new', 'old']) x[v] = await run(v, mode, seed); same &&= x.old.hash === x.new.hash && x.old.fires === x.new.fires; fires = x.new.fires; ms = x.new.median; for (const k in d) d[k].push(x.new[k] / x.old[k] - 1); }
    console.log(`${mode}: ${pairs} pairs, hashes ${same ? 'equal' : 'DIFFER'}, ${fires} shots, new median tick ${ms.toFixed(2)} ms | new against old: all ticks ${pc(d.total)}, median ${pc(d.median)}, p95 ${pc(d.p95)}`);
  }
} finally { await browser.close(); }
