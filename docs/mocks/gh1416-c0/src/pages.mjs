// GH-1416 C0 (mock only): the frames, on the REAL Stores card CSS.
//
//   WT=<worktree> node --experimental-strip-types pages.mjs
//
// The page carries the real environment: the palette's own `--rl-*` declarations (vite-plugin-palette.ts's `paletteDeclarations`),
// the real theme.css (only its font URLs are pointed at assets/fonts), the real class names and DOM shape of the Stores card
// (`ui/stores.ts` unitCard / priceLine / coinBuy), the selection chip (`hud.ts` renderChips), the dock tile (`production.ts`
// buildUnitTile) and the HUD card (`hud.ts` card frame). Nothing here ships: it is a picture for the lead.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const WT = process.env.WT;
const HERE = new URL('./', import.meta.url).pathname;
const OUT = join(HERE, 'out');
mkdirSync(join(OUT, 'pages'), { recursive: true });
const { paletteDeclarations } = await import(pathToFileURL(join(WT, 'packages/app/vite-plugin-palette.ts')).href);
const palette = JSON.parse(readFileSync(join(WT, 'data/palette.json'), 'utf8'));
const fonts = pathToFileURL(join(WT, 'assets/fonts')).href;
const themeCss = readFileSync(join(WT, 'packages/app/src/ui/theme.css'), 'utf8').replace(/url\('\/fonts\//g, `url('${fonts}/`);
const A = (p) => pathToFileURL(join(WT, 'assets', p)).href;
const O = (p) => pathToFileURL(join(OUT, p)).href;
const svgInline = (p) => readFileSync(join(OUT, 'badges', p + '.svg'), 'utf8').trim();
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

// ---- the mock-only CSS: the three crest frames (data-frame on .rl-avatar), the badge corner, the frame caption.
// Frames are drawn INSIDE the roundel (the avatar clips its overflow), from palette ramps only. A real build names semantic tokens.
const mockCss = `
body { margin: 0; background: var(--panel-bg); color: var(--ink); }
.c0 { box-sizing: border-box; padding: 1.25rem 1.5rem 1rem; width: 1180px; }
.c0 .rl-menu.rl-menu--garage { position: static; transform: none; display: block; inset: auto; width: auto; height: auto; max-height: none; overflow: visible; padding: 0; background: transparent; border: 0; }
.c0__cap { margin-top: 1rem; padding-top: 0.5rem; border-top: 1px dashed var(--panel-frame); font-size: var(--t-band); color: var(--ink-mute); letter-spacing: var(--track-label); text-transform: uppercase; }
.c0__perm { font-size: var(--t-band); color: var(--ink-mute); font-style: italic; }
.c0__only { font-size: var(--t-band); color: var(--ink-dim); }
.c0__prev { margin-top: var(--s5); padding: var(--s4); background: var(--tile-bg); border: 1px solid var(--panel-frame); }
.c0__prev h4 { margin: 0 0 var(--s3); font-family: var(--font-display); font-size: var(--t-band); letter-spacing: var(--track-label); text-transform: uppercase; color: var(--ink-label); }
.c0__row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s5); }
.c0__who { display: flex; align-items: center; gap: var(--s3); font-size: var(--t-body); }
.c0__surf { display: flex; flex-direction: column; gap: var(--s2); align-items: flex-start; }
.c0__surf small { font-size: var(--t-band); color: var(--ink-mute); text-transform: uppercase; letter-spacing: var(--track-label); }
.c0__surfs { display: flex; flex-wrap: wrap; gap: var(--s6); align-items: flex-start; }
.c0 .rl-avatar { position: relative; }
/* frames: a ring inside the roundel, 9% of its width */
.rl-avatar[data-frame] ::selection { background: transparent; }
.rl-avatar[data-frame]::after { content: ''; position: absolute; inset: 0; border-radius: 50%; pointer-events: none; --w: 9%;
  -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - var(--w)), #000 calc(100% - var(--w) + 0.5px)); mask: radial-gradient(farthest-side, transparent calc(100% - var(--w)), #000 calc(100% - var(--w) + 0.5px)); }
.rl-avatar[data-frame='steel']::after { background: linear-gradient(135deg, var(--rl-gunmetal-0), var(--rl-gunmetal-2) 45%, var(--rl-gunmetal-0) 55%, var(--rl-gunmetal-3)); }
.rl-avatar[data-frame='wreath']::after { background: repeating-conic-gradient(from 8deg, var(--rl-olive-0) 0 11deg, var(--rl-olive-2) 11deg 20deg, var(--rl-olive-1) 20deg 29deg, var(--rl-olive-3) 29deg 36deg); --w: 13%; }
.rl-avatar[data-frame='rope']::after { background: repeating-conic-gradient(var(--rl-dust-0) 0 6deg, var(--rl-dust-3) 6deg 9deg, var(--rl-dust-1) 9deg 15deg, var(--rl-dust-5) 15deg 18deg); --w: 11%; }
/* the unit badge: absolute in a corner the surface leaves free (the kit sign owns top-right) */
.rl-badge { position: absolute; line-height: 0; pointer-events: none; color: var(--rl-limestone-1); filter: drop-shadow(0 0 1px var(--rl-shadow-1)); }
.rl-badge svg { width: 100%; height: 100%; display: block; }
.rl-badge--bl { inset-inline-start: 2px; bottom: 2px; }
.rl-badge--br { inset-inline-end: 2px; bottom: 2px; }
.rl-badge--tab { width: 1rem; height: 1rem; }
.rl-badge--plate { width: 1.125rem; height: 1.125rem; }
.rl-badge--tape { inset-inline: 2px; bottom: 2px; width: auto; height: 0.375rem; }
.rl-card__frame .rl-badge--tab { width: 1.25rem; height: 1.25rem; }
.rl-card__frame .rl-badge--plate { width: 1.375rem; height: 1.375rem; }
.rl-card__frame .rl-badge--tape { height: 0.5rem; }
.rl-card__frame { position: relative; }
.rl-card.c0-hud { width: 28rem; }
.rl-chip.c0-chip { width: 15rem; }
.c0 .rl-stores__card-art { padding: 0.5rem; box-sizing: border-box; }
.c0 .rl-stores__card-art--set { display: flex; flex-wrap: wrap; align-content: center; justify-content: center; gap: 0.25rem; color: var(--rl-limestone-1); padding: 0.25rem; }
.c0 .rl-stores__card-art--set > span { width: 2rem; height: 2rem; display: block; }
.c0 .rl-stores__card-art--set svg { width: 100%; height: 100%; }
.c0 .rl-stores__card-art--tape { display: flex; flex-direction: column; justify-content: center; gap: 0.5rem; color: var(--rl-limestone-1); padding: 0.5rem; }
.c0 .rl-stores__card-art--tape svg { width: 100%; height: 1.25rem; }
.c0 .rl-stores__card-art--frame { display: flex; align-items: center; justify-content: center; }
.c0 .rl-stores__card-art--frame .rl-avatar { width: 4.75rem; height: 4.75rem; }
.c0 .rl-stores__card-art--banner { padding: 0; object-fit: cover; width: 6.5rem; height: 6.5rem; }
`;

// ---- real DOM pieces
const coin = (size) => `<img class="rl-stores__coin" src="${A(`ui/roar_coin/roar_coin_${size}.png`)}" width="${size}" height="${size}" alt="">`;
const priceLine = (n) => `<div class="rl-stores__price"><span class="rl-stores__coin-price">${coin(24)}<span class="rl-stores__coin-n">${n}</span><span class="rl-stores__coin-word">Roar coins</span></span></div>`;
/** The card, the shape unitCard builds, with `data-state="offSale"` (the shelf is closed, C10): a disabled Buy and the honest line. */
const card = ({ art, name, price, line, perm = true }) => `
  <article class="rl-stores__card" data-item="mock" data-state="offSale">
    ${art}
    <div class="rl-stores__card-body">
      <h4 class="rl-stores__card-name">${esc(name)}</h4>
      ${priceLine(price)}
      ${line ? `<div class="rl-stores__path">${esc(line)}</div>` : ''}
      ${perm ? `<div class="c0__perm">[permanence line: the narrative designer drafts it]</div>` : ''}
      <button class="rl-stores__buy" type="button" disabled>${coin(24)}<span>Buy · ${price}</span></button>
      <span class="rl-stores__state rl-stores__state--offSale">Not on sale yet</span>
    </div>
  </article>`;
const crestArt = (id) => `<img class="rl-stores__card-art" src="${O(`crests/${id}.svg`)}" alt="">`;

const head = `
  <div class="rl-stores__head">
    <div class="rl-stores__wallet"><img class="rl-stores__wallet-coin" src="${A('ui/roar_coin/roar_coin_48.png')}" width="48" height="48" alt=""><span class="rl-stores__wallet-n">0</span><span class="rl-stores__wallet-word">Roar coins</span></div>
    <div class="rl-stores__packs"><span class="rl-stores__packs-h">Get Roar coins</span>
      <button class="rl-stores__pack" disabled><span class="rl-stores__coin-n">500</span><span class="rl-stores__pack-price">$4.99</span></button>
      <button class="rl-stores__pack" disabled><span class="rl-stores__coin-n">1100</span><span class="rl-stores__pack-bonus">+10% bonus</span><span class="rl-stores__pack-price">$9.99</span></button>
      <button class="rl-stores__pack" disabled><span class="rl-stores__coin-n">2400</span><span class="rl-stores__pack-bonus">+20% bonus</span><span class="rl-stores__pack-price">$19.99</span></button>
      <button class="rl-stores__pack" disabled><span class="rl-stores__coin-n">6500</span><span class="rl-stores__pack-bonus">+30% bonus</span><span class="rl-stores__pack-price">$49.99</span></button>
    </div>
  </div>`;
const bar = `
  <div class="rl-stores__bar"><div class="rl-stores__shelves" role="tablist">
    <button class="rl-stores__shelf" role="tab" aria-selected="false">Early access</button>
    <button class="rl-stores__shelf" role="tab" aria-selected="true">Cosmetics</button>
    <button class="rl-stores__shelf" role="tab" aria-selected="false">Receipts</button></div></div>`;
const lede = `<p class="rl-stores__lede">[placeholder] Looks, not power. Nothing here changes how a unit fights, what a mission pays, or who wins. Cosmetics are bought with <b>paid</b> Roar coins only: free, earned coins do not buy them (the lead, 27 Nov).</p>`;

const page = ({ title, groups, preview, cap }) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>:root{\n${paletteDeclarations(palette).join('\n')}\n}</style><style>${themeCss}</style><style>${mockCss}</style></head>
<body><div class="c0"><div class="rl-menu rl-menu--garage"><section class="rl-stores" aria-label="The Stores">
${head}${bar}${lede}
${groups.map((gr) => `<h3 class="rl-stores__shelf-h">${esc(gr.h)}</h3><div class="rl-stores__cards">${gr.cards.join('')}</div>`).join('')}
${preview}
</section></div><div class="c0__cap">${esc(cap)}</div></div></body></html>`;

// ---- unit icon surfaces (real classes) with the kit sign L2 present, to show the corner is free
const portrait = (id) => A(`ui/portraits/units/${id}.png`);
const kit = (n) => {
  const R = 5; const W = R * Math.sqrt(3); const G = 5 / 6; const w = n * W + (n - 1) * G;
  const star = (cx) => { const pts = []; for (let k = 0; k < 12; k++) { const r = k % 2 === 0 ? R : R / Math.sqrt(3); const a = ((-90 + 30 * k) * Math.PI) / 180; pts.push(`${(cx + r * Math.cos(a)).toFixed(3)} ${(R + r * Math.sin(a)).toFixed(3)}`); } return `<path d="M${pts.join(' L')} Z" fill="currentColor"/>`; };
  let body = ''; for (let i = 0; i < n; i++) body += star(w - W / 2 - i * (W + G));
  return `<span class="rl-kit-icon rl-kit-mark" data-kit="${n}"><svg width="${(w * 0.8).toFixed(2)}" height="8" viewBox="0 0 ${w.toFixed(3)} 10">${body}</svg></span>`;
};
const badgeHtml = (id, kind, corner) => `<span class="rl-badge rl-badge--${kind} rl-badge--${corner}">${svgInline(id).replace(/<svg /, `<svg preserveAspectRatio="xMidYMid meet" ${kind === 'tape' ? 'viewBox="1 16.5 22 6" ' : ''}`).replace(/viewBox="0 0 24 24"( [^>]*)?(viewBox="1 16.5 22 6")/, '$2')}</span>`;
const tile = (unit, b, price) => `<button class="rl-tile" type="button" data-queued="0" data-locked="0"><img class="rl-tile__art" src="${portrait(unit)}" alt="">${kit(2)}<span class="rl-tile__cost">${price}</span>${b}</button>`;
const chip = (unit, b, name) => `<div class="rl-chip c0-chip" data-kit="2"><span class="rl-kit-host"><img class="rl-chip__art" src="${portrait(unit)}" alt="">${kit(2)}${b}</span><div class="rl-chip__body"><div class="rl-chip__top"><span class="rl-chip__name"><span>${name}</span></span><b>×2</b></div><div class="rl-track"><i style="width:86%"></i></div><div class="rl-chip__status rl-dim">Holding position</div></div></div>`;
const hud = (unit, b, name) => `<div class="rl-card c0-hud"><div class="rl-card__frame"><img class="rl-card__art" src="${portrait(unit)}" alt=""><span class="rl-card__badge"></span>${kit(2)}${b}</div><div class="rl-card__body"><div class="rl-card__top"><span class="rl-card__name rl-card__name--type">${name}</span><span class="rl-card__hp rl-dim">HP 186 / 200</span></div><div class="rl-track"><i style="width:93%"></i></div><div class="rl-card__cond">Holding position</div></div></div>`;
const surfaces = (mk) => `<div class="c0__surfs">
  <div class="c0__surf"><small>Dock tile</small>${tile('mbt_lavi', mk('tile', 'bl'), '120')}</div>
  <div class="c0__surf"><small>Selection chip</small>${chip('mbt_lavi', mk('chip', 'br'), 'Lavi')}</div>
  <div class="c0__surf"><small>HUD card</small>${hud('mbt_lavi', mk('card', 'br'), 'Lavi')}</div></div>`;

// ---- the frames
const out = (name, html) => writeFileSync(join(OUT, 'pages', name + '.html'), html);
const CAP = 'C0 mock (GH-1416) · placeholder names and prices · the shelf is closed: PURCHASES_OPEN false, nothing is on sale · fictional Kedem insignia only';

const avatars = (id, frame) => {
  const el = (cls, px) => `<span class="rl-avatar ${cls}" ${frame ? `data-frame="${frame}"` : ''} aria-hidden="true"><img class="rl-avatar__img" src="${O(`crests/${id}.svg`)}" alt=""></span>`;
  return `<div class="c0__row"><div class="c0__who">${el('rl-avatar--tile')}${el('rl-avatar--head')}${el('rl-avatar--chip')}<span>Dana · Ari'im Brigade</span></div></div>`;
};

out('1-crest', page({
  title: 'Crests',
  cap: CAP,
  groups: [
    { h: 'Brigade crests', cards: [
      card({ art: crestArt('ariim-roundel'), name: "Ari'im crest · roundel", price: 100, line: 'A brigade crest' }),
      card({ art: crestArt('ariim-shield'), name: "Ari'im crest · shield", price: 100, line: 'A brigade crest' }),
      card({ art: crestArt('ariim-tab'), name: "Ari'im crest · tab", price: 100, line: 'A brigade crest' }) ] },
    { h: 'Front crests', cards: [
      card({ art: crestArt('front-marj'), name: 'Marj front', price: 50, line: 'A place, not an honour' }),
      card({ art: crestArt('front-sur'), name: 'Sur front', price: 50, line: 'A place, not an honour' }),
      card({ art: crestArt('front-naharin'), name: 'Naharin front', price: 50, line: 'A place, not an honour' }) ] },
  ],
  preview: `<div class="c0__prev"><h4>Preview on my card</h4>${avatars('ariim-shield')}<div style="height:var(--s3)"></div>${avatars('front-naharin')}</div>`,
}));

const frameArt = (frame) => `<div class="rl-stores__card-art rl-stores__card-art--frame"><span class="rl-avatar" data-frame="${frame}"><img class="rl-avatar__img" src="${A('ui/avatars/crests/crest-lion.svg')}" alt=""></span></div>`;
out('2-frame', page({
  title: 'Crest frames',
  cap: CAP,
  groups: [{ h: 'Crest frames', cards: [
    card({ art: frameArt('steel'), name: 'Plain steel frame', price: 50, line: 'Fits any crest' }),
    card({ art: frameArt('wreath'), name: 'Olive wreath frame', price: 50, line: 'Fits any crest' }),
    card({ art: frameArt('rope'), name: 'Rope frame', price: 50, line: 'Fits any crest' }) ] }],
  preview: `<div class="c0__prev"><h4>Preview on my card</h4>${['steel', 'wreath', 'rope'].map((f) => avatars('ariim-roundel', f)).join('<div style="height:var(--s3)"></div>')}</div>`,
}));

const setArt = (ids, cls) => `<div class="rl-stores__card-art rl-stores__card-art--set">${ids.map((i) => `<span>${svgInline(i)}</span>`).join('')}</div>`;
out('3-badge', page({
  title: 'Unit badges',
  cap: CAP,
  groups: [{ h: 'Unit badges (on the unit icons only, never in the world)', cards: [
    card({ art: setArt(['tab-alef', 'tab-bet', 'tab-gimel']), name: 'Company tabs · 1, 2, 3 bars', price: 150, line: 'A set of three' }),
    card({ art: setArt(['plate-ari', 'plate-sahar']), name: 'Crew nameplates · Ari 1, Sahar', price: 150, line: 'A set: a plate for the Lavi and the Namer' }),
    card({ art: setArt(['plate-set']), name: 'Crew nameplate · plain frame', price: 50, line: 'One plate, every crew' }) ] }],
  preview: `<div class="c0__prev"><h4>Preview on my units · 2-bar tab (corner: the one the surface leaves free)</h4>${surfaces((kind, corner) => badgeHtml('tab-bet', 'tab', corner))}</div>
  <div class="c0__prev"><h4>Preview on my units · nameplate</h4>${surfaces((kind, corner) => badgeHtml('plate-ari', 'plate', corner))}</div>`,
}));

const tapeArt = (id) => `<div class="rl-stores__card-art rl-stores__card-art--tape">${svgInline(id).replace('viewBox="0 0 24 24"', 'viewBox="1 16.5 22 6"')}</div>`;
out('4-tape', page({
  title: 'Front tapes',
  cap: CAP,
  groups: [{ h: 'Front tapes (a strip along the foot of the icon)', cards: [
    card({ art: tapeArt('tape-marj'), name: 'Marj tape', price: 50, line: 'A place, not an honour' }),
    card({ art: tapeArt('tape-sur'), name: 'Sur tape', price: 50, line: 'A place, not an honour' }),
    card({ art: tapeArt('tape-naharin'), name: 'Naharin tape', price: 50, line: 'A place, not an honour' }) ] }],
  preview: `<div class="c0__prev"><h4>Preview on my units · Sur tape</h4>${surfaces((kind) => badgeHtml('tape-sur', 'tape', 'bl'))}</div>`,
}));

// ---- the banners: SKETCHES. The real plate is a WebGL photograph (pnpm plate:host, run on the RL Mac); this is today's plate
// re-graded with CSS, only to say which mood is meant. Not a render of the variant JSONs beside it.
const plate = A('ui/menu_host_plate.jpg');
const sk = (cls, label) => `<figure class="c0__sk ${cls}"><div class="c0__skimg" style="background-image:url('${plate}')"></div><span class="c0__skfx"></span><figcaption>${esc(label)}</figcaption></figure>`;
const bannerArt = (cls) => `<div class="rl-stores__card-art rl-stores__card-art--banner"><div class="c0__skimg c0__skimg--sq ${cls}" style="background-image:url('${plate}')"></div></div>`;
const bannerCss = `<style>
.c0__sks { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s5); }
.c0__sk { position: relative; margin: 0; overflow: hidden; aspect-ratio: 16 / 9; border: 1px solid var(--panel-frame); }
.c0__skimg { position: absolute; inset: 0; background-size: cover; background-position: center; }
.c0__skimg--sq { position: static; width: 100%; height: 100%; }
.c0__sk--dawn .c0__skimg, .c0__skimg.dawn { filter: sepia(0.55) saturate(1.5) hue-rotate(-14deg) brightness(0.9) contrast(1.05); }
.c0__sk--winter .c0__skimg, .c0__skimg.winter { filter: saturate(0.35) hue-rotate(160deg) brightness(1.05) contrast(0.95); }
.c0__skfx { position: absolute; inset: 0; pointer-events: none; }
.c0__sk--dawn .c0__skfx { background: linear-gradient(to top, color-mix(in srgb, var(--rl-terracotta-1) 38%, transparent), transparent 55%), radial-gradient(ellipse at 85% 8%, color-mix(in srgb, var(--rl-dust-0) 55%, transparent), transparent 40%); mix-blend-mode: screen; }
.c0__sk--winter .c0__skfx { background: linear-gradient(to bottom, color-mix(in srgb, var(--rl-gunmetal-1) 35%, transparent), transparent 70%); mix-blend-mode: multiply; }
.c0__sk figcaption { position: absolute; inset-inline: 0; bottom: 0; padding: var(--s2) var(--s3); background: color-mix(in srgb, var(--rl-shadow-0) 78%, transparent); font-size: var(--t-band); color: var(--ink); letter-spacing: var(--track-label); text-transform: uppercase; }
</style>`;
out('5-banner', page({
  title: 'Menu banners',
  cap: CAP + ' · the pictures are look-dev SKETCHES of the mood (today\'s plate, re-graded), not renders of the staged scenes',
  groups: [{ h: 'Menu banners (the picture behind the main menu)', cards: [
    card({ art: bannerArt('dawn'), name: 'Dawn parade', price: 200, line: 'A banner for the main menu' }),
    card({ art: bannerArt('winter'), name: 'Winter laager', price: 200, line: 'A banner for the main menu' }) ] }],
  preview: bannerCss + `<div class="c0__prev"><h4>What the player would see on launch (mood sketch)</h4><div class="c0__sks">${sk('c0__sk--dawn', 'Dawn parade: mood only (low warm light). The staging is in menu_dawn_parade.json')}${sk('c0__sk--winter', 'Winter laager: mood only (cold grey light). The staging is in menu_winter_laager.json')}</div></div>`,
}));
console.log('pages written');
