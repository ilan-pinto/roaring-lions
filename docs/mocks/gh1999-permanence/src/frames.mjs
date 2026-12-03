/* global process, URL, document, getComputedStyle, console */
// GH-1999 (docs and frames only): the permanence line on the real Stores card, for the lead. A record, not a build step.
//
//   WT=<worktree> PW=<dir holding node_modules/playwright> node --experimental-strip-types frames.mjs
//
// It builds the page from the real `theme.css`, the palette's own `--rl-*` declarations and the real card DOM (`ui/stores.ts` `unitCard`),
// the way GH-1416's C0 mock did (closed PR 1891, branch `claude/gh1416-c0-cosmetics-mock`), but with the art that has since SHIPPED dark
// (`assets/ui/avatars/shelf/`, `assets/ui/badges/`, the three frame rules). No price and no Buy are drawn: the shelf is closed
// (`PURCHASES_OPEN` false) and this note proposes no number. The card carries the name, the item's own line, the permanence line and the
// "Not on sale" state, so the row heights are SHORTER than the finished card's; wrapping depends on the body's width only, which is exact.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const WT = process.env.WT;
const PW = process.env.PW;
const HERE = new URL('..', import.meta.url).pathname;
const OUT = join(HERE, 'frames');
mkdirSync(OUT, { recursive: true });
const { chromium } = createRequire(join(PW, 'x.js'))('playwright');
const { paletteDeclarations } = await import(pathToFileURL(join(WT, 'packages/app/vite-plugin-palette.ts')).href);
const palette = JSON.parse(readFileSync(join(WT, 'data/palette.json'), 'utf8'));
const fonts = pathToFileURL(join(WT, 'assets/fonts')).href;
const themeCss = readFileSync(join(WT, 'packages/app/src/ui/theme.css'), 'utf8').replace(/url\('\/fonts\//g, `url('${fonts}/`);
const A = (p) => pathToFileURL(join(WT, 'assets', p)).href;
const svgInline = (p) => readFileSync(join(WT, 'assets/ui/badges', p + '.svg'), 'utf8').trim();
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

// ---- the candidates (en). D-C4: the design's placeholder, plus two alternatives; the recommended one first.
export const CANDIDATES = [
  { id: 'A', role: 'recommended', text: 'Yours to keep. It never expires and stays on your account.' },
  { id: 'B', role: 'the design placeholder', text: 'Permanent: yours for good, and kept on your account.' },
  { id: 'C', role: 'shortest', text: 'Kept on your account. Never expires.' },
];
const RECOMMENDED = CANDIDATES[0].text;

// the mock-only look of the line: the card's own secondary-text size and colour (`.rl-stores__path`), italic as in C0. C6 picks the real class.
const mockCss = `
body { margin: 0; background: var(--panel-bg); color: var(--ink); }
.c0 { box-sizing: border-box; padding: 1.25rem 1.5rem 1rem; }
.c0 .rl-menu.rl-menu--garage { position: static; transform: none; display: block; inset: auto; width: auto; height: auto; max-height: none; overflow: visible; padding: 0; background: transparent; border: 0; }
.c0__cap { margin-top: 1rem; padding-top: 0.5rem; border-top: 1px dashed var(--panel-frame); font-size: var(--t-band); color: var(--ink-mute); letter-spacing: var(--track-label); text-transform: uppercase; }
.c0__perm { font-size: var(--t-band); color: var(--ink-mute); font-style: italic; }
.c0 .rl-stores__card-art { padding: 0.5rem; box-sizing: border-box; }
.c0 .rl-stores__card-art--set { display: flex; flex-wrap: wrap; align-content: center; justify-content: center; gap: 0.25rem; color: var(--rl-limestone-1); padding: 0.25rem; }
.c0 .rl-stores__card-art--set > span { width: 2rem; height: 2rem; display: block; }
.c0 .rl-stores__card-art--set svg { width: 100%; height: 100%; }
.c0 .rl-stores__card-art--frame { display: flex; align-items: center; justify-content: center; }
.c0 .rl-stores__card-art--frame .rl-avatar { width: 4.75rem; height: 4.75rem; }
.c0 .rl-stores__card-art--banner { padding: 0; width: 6.5rem; height: 6.5rem; }
.c0__skimg { width: 100%; height: 100%; background-size: cover; background-position: center; filter: sepia(0.55) saturate(1.5) hue-rotate(-14deg) brightness(0.9) contrast(1.05); }
.c0--min .rl-stores__cards { grid-template-columns: 22rem; }
`;
const card = ({ art, name, line, perm }) => `
  <article class="rl-stores__card" data-item="mock" data-state="offSale">
    ${art}
    <div class="rl-stores__card-body">
      <h4 class="rl-stores__card-name">${esc(name)}</h4>
      <div class="rl-stores__path">${esc(line)}</div>
      <div class="c0__perm" data-perm>${esc(perm)}</div>
      <span class="rl-stores__state rl-stores__state--offSale">Not on sale yet</span>
    </div>
  </article>`;
const crestArt = (file) => `<img class="rl-stores__card-art" src="${A('ui/avatars/shelf/' + file + '.svg')}" alt="">`;
const frameArt = `<div class="rl-stores__card-art rl-stores__card-art--frame"><span class="rl-avatar" data-frame="rope"><img class="rl-avatar__img" src="${A('ui/avatars/crests/crest-lion.svg')}" alt=""></span></div>`;
const setArt = (ids) => `<div class="rl-stores__card-art rl-stores__card-art--set">${ids.map((i) => `<span>${svgInline(i)}</span>`).join('')}</div>`;
const bannerArt = `<div class="rl-stores__card-art rl-stores__card-art--banner"><div class="c0__skimg" style="background-image:url('${A('ui/menu_host_plate.jpg')}')"></div></div>`;
const KINDS = [
  { file: '1-crest', kind: 'crest', h: 'Brigade crest', art: crestArt('crest-ariim-shield'), name: "Ari'im crest · shield", line: 'A brigade crest' },
  { file: '2-frame', kind: 'frame', h: 'Crest frame', art: frameArt, name: 'Rope frame', line: 'Fits any crest' },
  { file: '3-badge', kind: 'badge', h: 'Unit badge', art: setArt(['tab-alef', 'tab-bet', 'tab-gimel']), name: 'Company tabs · 1, 2, 3 bars', line: 'A set of three' },
  { file: '4-banner', kind: 'banner', h: 'Menu banner', art: bannerArt, name: 'Dawn parade', line: 'A banner for the main menu' },
];
const head = `<div class="rl-stores__bar"><div class="rl-stores__shelves" role="tablist"><button class="rl-stores__shelf" role="tab" aria-selected="false">Early access</button><button class="rl-stores__shelf" role="tab" aria-selected="true">Cosmetics</button><button class="rl-stores__shelf" role="tab" aria-selected="false">Receipts</button></div></div>`;
const page = ({ cls, cards, cap }) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>permanence line</title>
<style>:root{\n${paletteDeclarations(palette).join('\n')}\n}</style><style>${themeCss}</style><style>${mockCss}</style></head>
<body><div class="c0 ${cls}"><div class="rl-menu rl-menu--garage"><section class="rl-stores" aria-label="The Stores">${head}
<div class="rl-stores__cards">${cards}</div></section></div>${cap ? `<div class="c0__cap">${esc(cap)}</div>` : ''}</div></body></html>`;

const browser = await chromium.launch({ headless: true, executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const lines = async (html, w, dpr, shot) => {
  const p = await browser.newPage({ viewport: { width: w, height: 200 }, deviceScaleFactor: dpr });
  const f = join(OUT, '..', 'src', '.page.html');
  writeFileSync(f, html);
  await p.goto(pathToFileURL(f).href);
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(200);
  const r = await p.evaluate(() => [...document.querySelectorAll('[data-perm]')].map((e) => {
    const rg = document.createRange(); rg.selectNodeContents(e);
    const tops = new Set([...rg.getClientRects()].map((q) => Math.round(q.top)));
    const body = e.parentElement.getBoundingClientRect().width;
    return { lines: tops.size, bodyPx: Math.round(body), font: getComputedStyle(e).fontSize };
  }));
  if (shot) await p.screenshot({ path: shot, fullPage: true });
  await p.close();
  return r;
};
const cap = 'GH-1999 · placeholder names · the shelf is closed: nothing is on sale and no price is shown · the permanence line is the recommended wording (candidate A)';
const results = {};
// the four frames, recommended line, at 1x and 2x, on the C0 page width (three cards a row)
for (const k of KINDS) {
  const html = page({ cls: '', cards: card({ art: k.art, name: k.name, line: k.line, perm: RECOMMENDED }), cap });
  for (const dpr of [1, 2]) {
    const r = await lines(html, 1180, dpr, join(OUT, `${k.file}@${dpr}x.png`));
    results[`frame ${k.kind} @${dpr}x`] = r[0];
  }
}
// the measurement: each candidate and a x1.4 length stress (a long-language margin), on the real grid at its tightest (22rem, the grid's minimum) and at the C0 page width
const stress = (s) => s + ' ' + s.split(' ').slice(0, Math.ceil(s.split(' ').length * 0.4)).join(' ');
const rows = [];
for (const c of CANDIDATES) {
  for (const [label, text] of [['en', c.text], ['x1.4 stress', stress(c.text)]]) {
    const row = { id: c.id, role: c.role, variant: label, chars: text.length };
    for (const [wl, cls, w] of [['tightest (22rem card)', 'c0--min', 1180], ['C0 page (1180 px)', '', 1180]]) {
      for (const dpr of [1, 2]) {
        const html = page({ cls, cards: card({ art: KINDS[0].art, name: KINDS[0].name, line: KINDS[0].line, perm: text }) });
        const r = await lines(html, w, dpr, null);
        row[`${wl} @${dpr}x`] = `${r[0].lines} line(s), body ${r[0].bodyPx}px`;
      }
    }
    rows.push(row);
  }
}
// the instrument's own controls (it has to be able to read 1 and read many, or "2 lines" means nothing): a two-letter line must read 1, a 160-character one at least 5
const ctl = async (text) => (await lines(page({ cls: 'c0--min', cards: card({ art: KINDS[0].art, name: KINDS[0].name, line: KINDS[0].line, perm: text }) }), 1180, 1, null))[0].lines;
const shortRead = await ctl('OK');
const longRead = await ctl('word '.repeat(32).trim());
if (shortRead !== 1 || longRead < 5) throw new Error(`the line counter cannot tell short from long: ${shortRead}, ${longRead}`);
results.controls = { 'OK': shortRead, '160 characters': longRead };
await browser.close();
writeFileSync(join(HERE, 'measure.json'), JSON.stringify({ frames: results, candidates: rows, candidatesText: CANDIDATES }, null, 2) + '\n');
console.log(JSON.stringify(results, null, 1));
for (const r of rows) console.log(r.id, r.variant, r.chars, JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => k.includes('@')))));
