/**
 * GH-2013 look sheet, the assembly half of `gh2013-look.ts`: one sheet per map from the frames that run wrote.
 * Columns are the variants (today, each K, the haze DEBUG PREVIEW), rows are the times of day, one block for the
 * z1 view and one for the z2.5 close-up. The four dawn reference photos ride along as captions with their links
 * (the lead's rule: links only, no photo is copied in).
 *
 *   pnpm --filter @lions/tools exec tsx src/perf/gh2013-sheet.ts -- --in=/abs/frames --out=/abs/sheets [--png]
 *
 * Writes `<out>/gh2013-<map>.html` (images by relative path, so keep it beside the frames or pass --in under
 * --out) and, with `--png`, a full-page PNG of it (a plain headless page: no GPU, one screenshot per sheet).
 * Report only; nothing here is committed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The four photos read on GH-2013 (2-3 Dec 2026): mean linear luminance of the 960 px renditions. */
export const PHOTO_READINGS: readonly { name: string; url: string; reading: string }[] = [
  { name: 'Negev from Masada at sunrise', url: 'https://commons.wikimedia.org/wiki/File:View_of_the_Negev_from_Masada_at_sunrise_DSF2801.jpg', reading: 'side-lit escarpment, sun ~15 deg, heavy haze: lit:away 2.0-3.1 (matched windows), falling with distance' },
  { name: 'Zin Valley morning mist', url: 'https://commons.wikimedia.org/wiki/File:Morning_mist_at_Zin_Valley,_Negev,_Israel.jpg', reading: 'no direct sun, diffuse skylight and mist: 1.6-2.3' },
  { name: 'Sunrise over the Ramon Crater', url: 'https://commons.wikimedia.org/wiki/File:Sunrise_over_the_Ramon_Crater,_Negev_desert_(33671459324).jpg', reading: 'backlit, sun on the horizon: no lit face; ground ~25x darker than the low sky; ridges lift with distance (haze)' },
  { name: 'Sunrise in Timna', url: 'https://commons.wikimedia.org/wiki/File:Sunrise_in_Timna_2010.jpg', reading: 'backlit silhouette, sun a few deg up: no lit face; exposed for the sun, shadows crushed' },
];

export interface Frame {
  readonly file: string;
  readonly map: string;
  readonly tod: string;
  readonly view: { id: string; x: number; y: number; zoom: number };
  readonly variant: string;
  readonly tick: number;
  readonly renderer: string;
  readonly note?: string;
}

/** Variant columns in reading order: today first, then K ascending, then any debug preview. */
export function variantOrder(variants: readonly string[]): string[] {
  const rank = (v: string): [number, number] => (v === 'today' ? [0, 0] : /^k[\d.]+$/.test(v) ? [1, Number(v.slice(1))] : [2, 0]);
  return [...new Set(variants)].sort((a, b) => {
    const [ra, ka] = rank(a), [rb, kb] = rank(b);
    return ra !== rb ? ra - rb : ka !== kb ? ka - kb : a.localeCompare(b);
  });
}

export function columnLabel(variant: string): string {
  if (variant === 'today') return 'today (dev)';
  if (/^k[\d.]+$/.test(variant)) return `K ${variant.slice(1)} (mock, &lowsun)`;
  if (/^haze/.test(variant)) return `${variant.replace(/^haze/, 'haze ')}: DEBUG PREVIEW (uHazeAmp), not a shipped flag`;
  return variant;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function sheetHtml(map: string, frames: readonly Frame[], relDir: string, notes: readonly string[] = []): string {
  const mine = frames.filter((f) => f.map === map);
  const variants = variantOrder(mine.map((f) => f.variant));
  const tods = [...new Set(mine.map((f) => f.tod))];
  const views = [...new Set(mine.map((f) => f.view.id))];
  const find = (tod: string, view: string, variant: string): Frame | undefined => mine.find((f) => f.tod === tod && f.view.id === view && f.variant === variant);
  const sample = mine[0];
  const blocks = views.map((view) => {
    const v = mine.find((f) => f.view.id === view)?.view;
    const head = `<tr><th></th>${variants.map((c) => `<th>${esc(columnLabel(c))}</th>`).join('')}</tr>`;
    const rows = tods.map((tod) => `<tr><th class="rowh">${esc(tod)}</th>${variants.map((c) => {
      const f = find(tod, view, c);
      return f ? `<td><img src="${esc(path.posix.join(relDir, f.file))}" alt="${esc(f.file)}"></td>` : '<td class="missing">not captured</td>';
    }).join('')}</tr>`).join('');
    return `<h2>${esc(view)}${v ? ` &mdash; camera (${v.x}, ${v.y}), zoom ${v.zoom}` : ''}</h2><table>${head}${rows}</table>`;
  }).join('');
  const photos = PHOTO_READINGS.map((p) => `<li><a href="${esc(p.url)}">${esc(p.name)}</a>: ${esc(p.reading)}</li>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>GH-2013 look sheet: ${esc(map)}</title><style>
body{font:14px/1.4 -apple-system,Helvetica,Arial,sans-serif;background:#1d1d1b;color:#ecebe4;margin:24px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:22px 0 8px}
table{border-collapse:collapse}th{font-weight:600;padding:4px 8px;text-align:center;vertical-align:bottom}
th.rowh{writing-mode:vertical-rl;transform:rotate(180deg)}td{padding:4px}img{width:620px;display:block}
td.missing{width:620px;height:388px;text-align:center;color:#999;border:1px dashed #555}
.cond{color:#bdbbb2;font-size:12px}.note{margin:8px 0;padding:6px 10px;border-left:3px solid #e0b050;background:#2a2822;max-width:1700px}ul{margin:6px 0 0 18px;padding:0}a{color:#9fc6ff}
</style></head><body><h1>GH-2013 low-sun slope shade &mdash; ${esc(map)}</h1>
<div class="cond">${sample ? `${esc(sample.renderer)}, 1440x900 DPR 2, high, tick ${sample.tick}, HUD / minimap / overlays / fog hidden, music off.` : ''} Report only; a mock, not a ruling.</div>
${notes.map((n) => `<div class="note">${esc(n)}</div>`).join('')}
${blocks}
<h2>The four dawn reference photos (links only), lit:away read as mean linear luminance</h2><ul>${photos}</ul>
<div class="cond">The game reads about 4:1 today. JPEG tone curves add contrast, so the photo ratios likely overstate the scene.</div>
</body></html>`;
}

const arg = (name: string, fallback: string): string => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit === undefined ? fallback : hit.slice(name.length + 3);
};

async function main(): Promise<void> {
  const inDir = path.resolve(arg('in', ''));
  const outDir = path.resolve(arg('out', inDir));
  if (!fs.existsSync(inDir)) throw new Error(`--in=${inDir} does not exist`);
  // --skip=<variant,...> leaves variants off the sheet (a check frame, say); --note=<text> (repeatable) is printed under the title.
  const skip = new Set(arg('skip', '').split(',').map((v) => v.trim()).filter((v) => v.length > 0));
  const notes = process.argv.filter((a) => a.startsWith('--note=')).map((a) => a.slice('--note='.length));
  const frames: Frame[] = fs.readdirSync(inDir).filter((f) => f.endsWith('.json') && f !== 'shots.json').map((f) => JSON.parse(fs.readFileSync(path.join(inDir, f), 'utf8')) as Frame).filter((f) => !skip.has(f.variant));
  if (frames.length === 0) throw new Error(`no frame JSON in ${inDir}`);
  fs.mkdirSync(outDir, { recursive: true });
  const rel = path.relative(outDir, inDir).split(path.sep).join('/') || '.';
  const maps = [...new Set(frames.map((f) => f.map))];
  const written: string[] = [];
  for (const map of maps) {
    const file = path.join(outDir, `gh2013-${map}.html`);
    fs.writeFileSync(file, sheetHtml(map, frames, rel, notes));
    written.push(file);
  }
  if (process.argv.includes('--png')) {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    try {
      for (const html of written) {
        const page = await browser.newPage({ viewport: { width: 2700, height: 1000 }, deviceScaleFactor: 1 });
        await page.goto(`file://${html}`, { waitUntil: 'load' });
        const png = html.replace(/\.html$/, '.png');
        await page.screenshot({ path: png, fullPage: true });
        written.push(png);
        await page.close();
      }
    } finally {
      await browser.close();
    }
  }
  for (const w of written) console.log(w);
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
