// GH-1416 C3a: the six shelf crests (three Ari'im frames and three front marks), authored as code like the twelve in build_crests.mjs.
//
//   node tools/avatars/build_shelf_crests.mjs   ->  assets/ui/avatars/shelf/<preset id>.svg
//
// Deterministic: no clock, no randomness; a re-run is byte-identical (tools/src/avatars/shelf_crests.test.ts reproduces every file).
// Same recipe as the twelve free crests (256-unit roundel, radius 120 ground, 8-unit rim, charge inside radius 96, palette ramp colours, no stroke
// or gap under 18 units: `assertLegible` for the front marks), and the Ari'im three reuse the GH-1096 lion stencil, mirrored and scaled, never redrawn.
// They live in their OWN directory, outside the pinned twelve and the default pool: nobody has one until they own it (data/avatars/presets.json,
// family "shelf"). Fictional Kedem insignia only: no real unit, faith, people or place. Placeholder names (D-C4).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CX, CY, VIEWBOX, ROUNDEL_R, RIM_WIDTH, ROOT, paletteHex, polyD, readLion, compactD, assertLegible } from './crest_geometry.mjs';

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
  const { silhouette, cutouts } = readLion(ROOT);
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
crests['crest-ariim-roundel'] = head('shadow.1', 'dust.3') + lion(0.9795, CX, CY, 'dust.0', 'shadow.1') + '</svg>\n';

// 2. shield: a heater shield (olive) with a dust keyline, the lion scaled into it.
const shield = [[128, 30], [196, 46], [196, 120], [184, 170], [128, 218], [72, 170], [60, 120], [60, 46]];
const shieldIn = [[128, 40], [188, 54], [188, 118], [178, 164], [128, 208], [78, 164], [68, 118], [68, 54]];
crests['crest-ariim-shield'] =
  head('olive.3', 'olive.1') +
  `<path fill="${paletteHex('dust.3')}" d="${polyD(shield)}"/><path fill="${paletteHex('olive.2')}" d="${polyD(shieldIn)}"/>` +
  lion(0.5, CX, 116, 'dust.0', 'olive.2') +
  '</svg>\n';

// 3. tab: a swallow-tailed pennant standing in the roundel, the lion above a plain bar (the company's tab, not an honour).
const pennant = [[76, 34], [180, 34], [180, 214], [128, 180], [76, 214]];
const pennantIn = [[88, 46], [168, 46], [168, 194], [128, 166], [88, 194]];
crests['crest-ariim-tab'] =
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
charged('crest-front-marj', 'scrub.1', 'scrub.0', () => {
  const reed = (x, top, lean) => {
    const stem = [[x - 9, top + 44], [x + 9, top + 44], [x + 9, 192], [x - 9, 192]].map((p) => rot(p, lean, [x, 192]));
    const headRing = ellipse(x, top + 22, 17, 36).map((p) => rot(p, lean, [x, 192]));
    return [{ fill: 'limestone.0', d: polyD(stem) }, { fill: 'dust.1', d: polyD(headRing) }];
  };
  return [...reed(88, 66, -6), ...reed(128, 54, 0), ...reed(168, 66, 6),
    { fill: 'water.0', d: polyD([[80, 184], [176, 184], [176, 202], [80, 202]]) }];
});

// Sur (the highland): three terraces, stacked and stepped back, under one flat sun.
charged('crest-front-sur', 'gunmetal.3', 'gunmetal.2', () => [
  { fill: 'limestone.1', d: polyD([[70, 180], [186, 180], [186, 204], [70, 204]]) },
  { fill: 'limestone.1', d: polyD([[84, 140], [172, 140], [172, 162], [84, 162]]) },
  { fill: 'limestone.1', d: polyD([[100, 100], [156, 100], [156, 122], [100, 122]]) },
  { fill: 'dust.0', d: polyD(circle(CX, 54, 22)) },
]);

// Naharin (the green basin, "two rivers"): two bands meeting in one, a ford drawn as a Y that is not a chevron (a fork, not a stack).
charged('crest-front-naharin', 'grass.4', 'scrub.1', () => {
  const band = (a, b, w) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    const nx = (-dy / len) * (w / 2);
    const ny = (dx / len) * (w / 2);
    return polyD([[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]]);
  };
  return [
    { fill: 'water.0', d: band([76, 58], [128, 122], 24) },
    { fill: 'water.0', d: band([180, 58], [128, 122], 24) },
    { fill: 'water.0', d: band([128, 112], [128, 206], 30) },
  ];
});


/** The six shelf crests as [preset id, svg], in file order. */
export function buildShelf() {
  return Object.entries(crests).map(([id, svg]) => ({ id, svg }));
}

/** [preset id, ground, rim] for the six: the test reads the shipped files against this table, not against the generator's own calls. */
export const SHELF_CRESTS = Object.freeze({
  'crest-ariim-roundel': ['shadow.1', 'dust.3'],
  'crest-ariim-shield': ['olive.3', 'olive.1'],
  'crest-ariim-tab': ['gunmetal.3', 'gunmetal.2'],
  'crest-front-marj': ['scrub.1', 'scrub.0'],
  'crest-front-sur': ['gunmetal.3', 'gunmetal.2'],
  'crest-front-naharin': ['grass.4', 'scrub.1'],
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = join(ROOT, 'assets', 'ui', 'avatars', 'shelf');
  mkdirSync(out, { recursive: true });
  for (const { id, svg } of buildShelf()) {
    writeFileSync(join(out, `${id}.svg`), svg);
    console.log(`${id}.svg  ${Buffer.byteLength(svg)} bytes`);
  }
}
