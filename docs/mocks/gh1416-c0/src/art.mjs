// GH-1416 C0 (mock only): the first-shelf crests and badges, authored as code.
//
//   node art.mjs   -> out/crests/<id>.svg (256-unit roundels, palette ramp colours, the repository's own 18-unit legibility floor)
//                     out/badges/<id>.svg (24-unit viewBox, currentColor: the kit-emblem pattern)
//
// Fictional Kedem insignia only: no real unit, faith, people or place. Placeholder names. AI-authored geometry (Claude), as code.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const WT = process.env.WT; // the gh1416 worktree
const g = await import(pathToFileURL(join(WT, 'tools/avatars/crest_geometry.mjs')).href);
const { CX, CY, VIEWBOX, ROUNDEL_R, RIM_WIDTH, paletteHex, polyD, readLion, compactD, assertLegible } = g;

const OUT = new URL('./out/', import.meta.url).pathname;
mkdirSync(join(OUT, 'crests'), { recursive: true });
mkdirSync(join(OUT, 'badges'), { recursive: true });

const rot = (p, deg, c = [CX, CY]) => {
  const a = (deg * Math.PI) / 180;
  const dx = p[0] - c[0];
  const dy = p[1] - c[1];
  return [c[0] + dx * Math.cos(a) - dy * Math.sin(a), c[1] + dx * Math.sin(a) + dy * Math.cos(a)];
};
const circle = (cx, cy, r, n = 48) =>
  Array.from({ length: n }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)]);
const ellipse = (cx, cy, rx, ry, n = 40) =>
  Array.from({ length: n }, (_, i) => [cx + rx * Math.cos((2 * Math.PI * i) / n), cy + ry * Math.sin((2 * Math.PI * i) / n)]);

// ------------------------------------------------------------------ crests: the three Ari'im frames (the stencil, never redrawn)
const head = (ground, rim) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VIEWBOX} ${VIEWBOX}" width="${VIEWBOX}" height="${VIEWBOX}">` +
  `<circle id="ground" cx="${CX}" cy="${CY}" r="${ROUNDEL_R}" fill="${paletteHex(ground)}"/>` +
  `<circle id="rim" cx="${CX}" cy="${CY}" r="${ROUNDEL_R}" fill="none" stroke="${paletteHex(rim)}" stroke-width="${RIM_WIDTH}"/>`;

/** The stencil's two halves, at `scale`, centred on (cx, cy): `cutout` is the colour the stencil's holes show. */
function lion(scale, cx, cy, paint, cutout) {
  const { silhouette, cutouts } = readLion(WT);
  const half =
    silhouette.map((p) => `<path fill="${paletteHex(paint)}" d="${compactD(p.d)}"/>`).join('') +
    cutouts.map((p) => `<path fill="${paletteHex(cutout)}" d="${compactD(p.d)}"/>`).join('');
  const sh = (c) => (c - 100 * scale).toFixed(2);
  return (
    `<defs><g id="half">${half}</g></defs><g id="charge"><g transform="matrix(${scale} 0 0 ${scale} ${sh(cx)} ${sh(cy)})">` +
    `<use href="#half"/><use href="#half" transform="matrix(-1 0 0 1 200 0)"/></g></g>`
  );
}

const crests = {};

// 1. roundel: the lion at the stencil's own scale, in colours the free lion crest does not use.
crests['ariim-roundel'] = head('shadow.1', 'dust.3') + lion(0.9795, CX, CY, 'dust.0', 'shadow.1') + '</svg>\n';

// 2. shield: a heater shield (olive) with a dust keyline, the lion scaled into it.
const shield = [[128, 30], [196, 46], [196, 120], [184, 170], [128, 218], [72, 170], [60, 120], [60, 46]];
const shieldIn = [[128, 40], [188, 54], [188, 118], [178, 164], [128, 208], [78, 164], [68, 118], [68, 54]];
crests['ariim-shield'] =
  head('olive.3', 'olive.1') +
  `<path fill="${paletteHex('dust.3')}" d="${polyD(shield)}"/><path fill="${paletteHex('olive.2')}" d="${polyD(shieldIn)}"/>` +
  lion(0.5, CX, 116, 'dust.0', 'olive.2') +
  '</svg>\n';

// 3. tab: a swallow-tailed pennant standing in the roundel, the lion above a plain bar (the company's tab, not an honour).
const pennant = [[76, 34], [180, 34], [180, 214], [128, 180], [76, 214]];
const pennantIn = [[88, 46], [168, 46], [168, 194], [128, 166], [88, 194]];
crests['ariim-tab'] =
  head('gunmetal.3', 'gunmetal.2') +
  `<path fill="${paletteHex('terracotta.2')}" d="${polyD(pennant)}"/><path fill="${paletteHex('terracotta.1')}" d="${polyD(pennantIn)}"/>` +
  lion(0.42, CX, 96, 'dust.0', 'terracotta.1') +
  `<path fill="${paletteHex('dust.0')}" d="${polyD([[100, 138], [156, 138], [156, 156], [100, 156]])}"/>` +
  '</svg>\n';

// ------------------------------------------------------------------ crests: the three front marks (a place, not an honour)
const charged = (id, ground, rim, charge) => {
  const crest = { id, ground, rim, charge };
  assertLegible(crest); // the repository's own floor: no stroke or gap under 18 units
  const paths = charge()
    .map((p) => `<path fill="${paletteHex(p.fill)}"${p.evenodd ? ' fill-rule="evenodd"' : ''} d="${p.d}"/>`)
    .join('');
  crests[id] = head(ground, rim) + `<g id="charge">${paths}</g></svg>\n`;
};

// Marj (the marsh meadow): three bulrushes, a stem and a head each, standing in a water line.
charged('front-marj', 'scrub.1', 'scrub.0', () => {
  const reed = (x, top, lean) => {
    const stem = [[x - 9, top + 44], [x + 9, top + 44], [x + 9, 196], [x - 9, 196]].map((p) => rot(p, lean, [x, 196]));
    const headRing = ellipse(x, top + 22, 17, 36).map((p) => rot(p, lean, [x, 196]));
    return [{ fill: 'limestone.0', d: polyD(stem) }, { fill: 'dust.1', d: polyD(headRing) }];
  };
  return [...reed(88, 52, -6), ...reed(128, 40, 0), ...reed(168, 52, 6),
    { fill: 'water.0', d: polyD([[52, 200], [204, 200], [204, 220], [52, 220]]) }];
});

// Sur (the highland): three terraces, stacked and stepped back, under one flat sun.
charged('front-sur', 'gunmetal.3', 'gunmetal.2', () => [
  { fill: 'limestone.1', d: polyD([[70, 180], [186, 180], [186, 204], [70, 204]]) },
  { fill: 'limestone.1', d: polyD([[84, 140], [172, 140], [172, 162], [84, 162]]) },
  { fill: 'limestone.1', d: polyD([[100, 100], [156, 100], [156, 122], [100, 122]]) },
  { fill: 'dust.0', d: polyD(circle(CX, 54, 22)) },
]);

// Naharin (the green basin, "two rivers"): two bands meeting in one, a ford drawn as a Y that is not a chevron (a fork, not a stack).
charged('front-naharin', 'grass.4', 'scrub.1', () => {
  const band = (a, b, w) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    const nx = (-dy / len) * (w / 2);
    const ny = (dx / len) * (w / 2);
    return polyD([[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]]);
  };
  return [
    { fill: 'water.0', d: band([70, 44], [128, 120], 24) },
    { fill: 'water.0', d: band([186, 44], [128, 120], 24) },
    { fill: 'water.0', d: band([128, 112], [128, 212], 30) },
  ];
});

for (const [id, svg] of Object.entries(crests)) writeFileSync(join(OUT, 'crests', `${id}.svg`), svg);

// ------------------------------------------------------------------ badges: 24-unit viewBox, currentColor (the kit-emblem pattern)
// C8: no five-point star, no hexagram (that is the kit sign), no stacked V (those are the chevrons); no accent token, only currentColor.
const badge = (body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">${body}</svg>\n`;
const P = (rings, extra = '') => `<path fill-rule="evenodd"${extra} d="${rings.map((r) => `M${r.map((p) => p.join(' ')).join(' L')} Z`).join(' ')}"/>`;
const TAB = [[3, 4], [21, 4], [21, 17], [12, 21], [3, 17]]; // a company tab: a pennant tab, swallow-tailed at the foot
const badges = {};
// Company tabs: Alef, Bet, Gimel are the first three companies, so the tab carries a tally of one, two or three bars (a tally, not a
// chevron and not a rank; a letter drawn at 16 px was unreadable, so the letter lives in the card's name, not in the SVG).
const bars = (xs) => xs.map((x) => [[x, 8], [x + 2.2, 8], [x + 2.2, 15], [x, 15]]);
badges['tab-alef'] = badge(P([TAB, ...bars([10.9])]));
badges['tab-bet'] = badge(P([TAB, ...bars([7.7, 14.1])]));
badges['tab-gimel'] = badge(P([TAB, ...bars([6, 10.9, 15.8])]));
// Crew nameplates (a plate with rivets and name slots; three styles, the callsign itself is text and is set beside it, not in it).
const plate = (variant) => {
  const outer = [[2, 6], [22, 6], [22, 18], [2, 18]];
  const rivets = [[4.4, 8.4], [19.6, 8.4], [4.4, 15.6], [19.6, 15.6]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1"/>`).join('');
  const slot = (y, w) => [[7, y], [7 + w, y], [7 + w, y + 2], [7, y + 2]];
  if (variant === 1) return badge(P([outer, slot(8, 10), slot(12, 6)]) + rivets.replace(/<circle/g, '<circle fill="currentColor" fill-opacity=".0"'));
  if (variant === 2) return badge(P([[[2, 6], [20, 6], [22, 8], [22, 18], [2, 18]], slot(8.5, 10), slot(12.5, 7)]) + rivets.replace(/<circle/g, '<circle fill-opacity=".0"'));
  return badge(P([outer, [[5, 8.5], [19, 8.5], [19, 15.5], [5, 15.5]], [[7, 10.5], [17, 10.5], [17, 13.5], [7, 13.5]]]));
};
badges['plate-ari'] = plate(1);
badges['plate-sahar'] = plate(2);
badges['plate-set'] = plate(3);
// Front tapes: a strip along the foot of the icon, one pattern per front, none a chevron or a star.
const strip = (rings) => badge(P(rings));
const STRIP = [[1, 17], [23, 17], [23, 22], [1, 22]];
badges['tape-marj'] = strip([STRIP, ...[0, 1, 2, 3, 4].map((k) => [[3.2 + k * 4, 18.4], [4.8 + k * 4, 18.4], [4.8 + k * 4, 20.6], [3.2 + k * 4, 20.6]])]);
badges['tape-sur'] = strip([STRIP, [[3, 18.6], [6, 18.6], [6, 20.6], [3, 20.6]], [[9, 18.6], [12, 18.6], [12, 20.6], [9, 20.6]], [[15, 18.6], [18, 18.6], [18, 20.6], [15, 20.6]]]);
badges['tape-naharin'] = strip([STRIP, ...[0, 1, 2, 3].map((k) => [[3 + k * 5, 20.6], [5 + k * 5, 18.4], [7 + k * 5, 18.4], [5 + k * 5, 20.6]])]);

for (const [id, svg] of Object.entries(badges)) writeFileSync(join(OUT, 'badges', `${id}.svg`), svg);
console.log('crests:', Object.keys(crests).join(', '));
console.log('badges:', Object.keys(badges).join(', '));
