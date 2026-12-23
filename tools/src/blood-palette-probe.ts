// GH-3103: the `blood` ramp measured against everything it must not be mistaken for (report-only).
//   cd tools && node_modules/.bin/tsx src/blood-palette-probe.ts
// CIE76 dE between each blood tone and the four team colours of each of the four sets, the wound ring's amber (`vfx.fire`), the ember, the
// terracotta ramp and the skin ramp, plain and under Machado (2009) severity-1 simulation of each deficiency (the set that deficiency selects).
import { readFileSync } from 'node:fs';
import { labDistance, simulate, type CvdKind } from './cvd';

const palette = JSON.parse(readFileSync(new URL('../../data/palette.json', import.meta.url), 'utf8')) as {
  ramps: Record<string, { colors: string[] }>;
  reserved: { team: { colors: Record<string, string>; variants: Record<CvdKind, Record<string, string>> }; vfx: { colors: Record<string, string> } };
};
// BLOOD=#RRGGBB,... measures other tones (the dusk-lifted ramp, GH-3103) instead of the palette's.
const blood: readonly string[] = process.env.BLOOD !== undefined ? process.env.BLOOD.split(',') : palette.ramps.blood?.colors ?? process.argv.slice(2);
const KINDS: readonly CvdKind[] = ['deuteranopia', 'protanopia', 'tritanopia'];
const sets: Record<string, Record<string, string>> = { default: palette.reserved.team.colors, ...palette.reserved.team.variants };
const lin = (hex: string): readonly [number, number, number] =>
  [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as unknown as [number, number, number];
const sim = (hex: string, k: CvdKind | null): readonly [number, number, number] => (k === null ? lin(hex) : simulate(hex, k));
function dE(a: string, b: string, k: CvdKind | null): number {
  return labDistance(sim(a, k), sim(b, k));
}
console.log('blood tones:', blood.join(' '));
const refs: [string, string][] = [];
for (const [setName, colours] of Object.entries(sets)) for (const [n, hex] of Object.entries(colours)) refs.push([`${setName}.${n}`, hex]);
for (const [n, hex] of Object.entries(palette.reserved.vfx.colors)) refs.push([`vfx.${n}`, hex]);
for (const r of ['terracotta', 'skin']) palette.ramps[r].colors.forEach((hex, i) => refs.push([`${r}.${i}`, hex]));
for (const [bi, bh] of blood.entries()) {
  const rows: string[] = [];
  const worst = new Map<string, number>();
  for (const [name, hex] of refs) {
    const set = name.split('.')[0];
    const kind = (KINDS as readonly string[]).includes(set) ? (set as CvdKind) : null;
    const plain = dE(bh, hex, null);
    const sims = kind !== null ? [dE(bh, hex, kind)] : KINDS.map((k) => dE(bh, hex, k));
    const m = Math.min(plain, ...sims);
    worst.set(name, m);
    rows.push(`${name.padEnd(24)} plain ${plain.toFixed(1).padStart(5)}  cvd-min ${Math.min(...sims).toFixed(1).padStart(5)}`);
  }
  const sorted = [...worst.entries()].sort((x, y) => x[1] - y[1]).slice(0, 5);
  console.log(`\nblood.${bi} ${bh}: five closest (worst of plain and simulated): ${sorted.map(([n, v]) => `${n} ${v.toFixed(1)}`).join(', ')}`);
  if (process.env.ALL) console.log(rows.join('\n'));
}
