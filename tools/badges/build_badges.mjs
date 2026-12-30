#!/usr/bin/env node
// GH-1416 C4a: the nine first-shelf unit badges, authored as code.
//
//   node tools/badges/build_badges.mjs   ->  assets/ui/badges/<art id>.svg
//
// 24-unit viewBox, `fill="currentColor"` and nothing else: no palette token, no hex, no gradient, so a surface colours a badge the way it colours a kit emblem
// (`assets/ui/kit`, GH-238) and a badge can never carry the game's "earned" colours (guard C8, tools/badges/badge_shapes.mjs). Deterministic: no clock, no
// randomness; tools/src/badges/badges.test.ts reproduces every file. Fictional Kedem insignia only, placeholder names (D-C4), AI-authored geometry (Claude).
//   - company tabs: a swallow-tailed pennant carrying a tally of one, two or three bars (a tally, not a rank: the letter lives in the card's name, because a
//     letter drawn at 16 px was unreadable);
//   - crew nameplates: a plate with name slots (the callsign itself is text, set beside it, not in it); three styles;
//   - front tapes: a strip along the foot of an icon, one pattern per front.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../is-main.mjs';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');

const badge = (rings) =>
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">' +
  `<path fill-rule="evenodd" d="${rings.map((r) => `M${r.map((p) => p.join(' ')).join(' L')} Z`).join(' ')}"/></svg>\n`;
const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

const TAB = [[3, 4], [21, 4], [21, 17], [12, 21], [3, 17]];
const bars = (xs) => xs.map((x) => rect(x, 8, 2.2, 7));
const PLATE = rect(2, 6, 20, 12);
const STRIP = rect(1, 17, 22, 5);

const badges = {
  'tab-alef': badge([TAB, ...bars([10.9])]),
  'tab-bet': badge([TAB, ...bars([7.7, 14.1])]),
  'tab-gimel': badge([TAB, ...bars([6, 10.9, 15.8])]),
  'plate-ari': badge([PLATE, rect(7, 8, 10, 2), rect(7, 12, 6, 2)]),
  'plate-sahar': badge([[[2, 6], [20, 6], [22, 8], [22, 18], [2, 18]], rect(7, 8.5, 10, 2), rect(7, 12.5, 7, 2)]),
  'plate-set': badge([PLATE, rect(5, 8.5, 14, 7), rect(7, 10.5, 10, 3)]),
  'tape-marj': badge([STRIP, ...[0, 1, 2, 3, 4].map((k) => rect(3.2 + k * 4, 18.4, 1.6, 2.2))]),
  'tape-sur': badge([STRIP, rect(3, 18.6, 3, 2), rect(9, 18.6, 3, 2), rect(15, 18.6, 3, 2)]),
  'tape-naharin': badge([STRIP, ...[0, 1, 2, 3].map((k) => [[3 + k * 5, 20.6], [5 + k * 5, 18.4], [7 + k * 5, 18.4], [5 + k * 5, 20.6]])]),
};

/** The nine badges as [art id, svg], in file order. */
export function buildBadges() {
  return Object.entries(badges).map(([id, svg]) => ({ id, svg }));
}

if (isMain(import.meta.url, process.argv[1])) {
  const out = join(ROOT, 'assets', 'ui', 'badges');
  mkdirSync(out, { recursive: true });
  for (const { id, svg } of buildBadges()) {
    writeFileSync(join(out, `${id}.svg`), svg);
    console.log(`${id}.svg  ${Buffer.byteLength(svg)} bytes`);
  }
}
