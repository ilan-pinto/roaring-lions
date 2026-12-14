// GH-1416 C4a: the nine first-shelf unit badges and guard C8 ("a badge never looks earned"). Every check reads the files ON DISK (what ships). The oracle for the
// star check is the game's REAL kit sign (`starOfDavidPath`, the Stars of David of the kit sign), not a shape the check's author drew: a badge that borrowed it would
// be flagged. Ids come from data/cosmetics, written out here as literals as well so a renamed cosmetic is seen.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { starOfDavidPath } from '../../../packages/app/src/ui/kit-sign';
import { isChevronBand, isStar, looksEarned, ringsOf } from '../../badges/badge_shapes.mjs';
// @ts-expect-error: a plain .mjs module with no declarations.
import { buildBadges } from '../../badges/build_badges.mjs';

const ROOT = join(__dirname, '..', '..', '..');
const DIR = join(ROOT, 'assets', 'ui', 'badges');
const read = (id: string): string => readFileSync(join(DIR, `${id}.svg`), 'utf8');
const IDS = ['plate-ari', 'plate-sahar', 'plate-set', 'tab-alef', 'tab-bet', 'tab-gimel', 'tape-marj', 'tape-naharin', 'tape-sur'];
const wrap = (d: string): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor"><path d="${d}"/></svg>`;

const cosmetics = readdirSync(join(ROOT, 'data', 'cosmetics'))
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(ROOT, 'data', 'cosmetics', f), 'utf8')) as { id: string; kind: string; art: string[] });

describe('the badge files', () => {
  it('are exactly the art of the badge cosmetics, both ways, and the generator reproduces each byte for byte', () => {
    const onDisk = readdirSync(DIR).filter((f) => f.endsWith('.svg')).map((f) => f.slice(0, -4)).sort();
    expect(onDisk).toEqual(IDS);
    const wanted = cosmetics.filter((c) => c.kind === 'badge').flatMap((c) => c.art).sort();
    expect(wanted).toEqual(IDS);
    for (const { id, svg } of buildBadges() as { id: string; svg: string }[]) expect(svg, id).toBe(read(id));
  });

  it.each(IDS)('%s: currentColor only (no token, no hex, no gradient), no image, script, style or reference, in a 24-unit box, small', (id) => {
    const svg = read(id);
    expect(svg).toContain('viewBox="0 0 24 24"');
    expect(svg).toContain('fill="currentColor"');
    expect(svg).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsl|var\(|--|url\(|gradient/);
    expect(svg).not.toMatch(/<(image|script|style|foreignObject|use|linearGradient|radialGradient)\b/i);
    expect(svg).not.toMatch(/href=|stroke=/);
    expect(Buffer.byteLength(svg), id).toBeLessThanOrEqual(1024);
    for (const ring of ringsOf(svg)) for (const [x, y] of ring) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(24); expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThanOrEqual(24); }
  });

  it('are nine different drawings', () => {
    expect(new Set(IDS.map(read)).size).toBe(9);
  });

  it('read the tab tally: one, two and three bars (a tally, never a chevron)', () => {
    expect(IDS.filter((i) => i.startsWith('tab-')).map((i) => ringsOf(read(i)).length - 1)).toEqual([1, 2, 3]);
  });
});

describe('guard C8: a badge never looks earned', () => {
  it('flags nothing in any shipped badge, and the sweep is not empty', () => {
    expect(IDS).toHaveLength(9);
    for (const id of IDS) expect([id, looksEarned(read(id))]).toEqual([id, []]);
  });

  it('turns red on the game\'s own kit sign, at any size or offset', () => {
    for (const [cx, cy, r] of [[12, 12, 10], [6, 6, 4], [17, 9, 3.2]] as const) {
      const hits = looksEarned(wrap(starOfDavidPath(cx, cy, r)));
      expect(hits, `${cx},${cy},${r}`).toHaveLength(1);
      expect(hits[0]).toMatch(/6-point star/);
    }
  });

  it('turns red on a five-point star, on a star among other rings, and on a chevron band', () => {
    const star5 = Array.from({ length: 10 }, (_, i) => {
      const a = (Math.PI * i) / 5 - Math.PI / 2;
      const r = i % 2 === 0 ? 10 : 4;
      return `${12 + r * Math.cos(a)} ${12 + r * Math.sin(a)}`;
    });
    expect(looksEarned(wrap(`M${star5.join(' L')} Z`))).toHaveLength(1);
    expect(looksEarned(wrap(`M1 1 L5 1 L5 5 L1 5 Z M${star5.join(' L')} Z`))).toHaveLength(1);
    const band = 'M2 14 L12 6 L22 14 L22 18 L12 10 L2 18 Z';
    const hits = looksEarned(wrap(band));
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatch(/chevron band/);
    // The same band drawn the other way up (a stacked V's lower stripe), and mirrored: still a chevron.
    expect(looksEarned(wrap('M2 10 L12 18 L22 10 L22 6 L12 14 L2 6 Z'))).toHaveLength(1);
  });

  it('does not flag the plain shapes a badge is made of (the check is not "anything with corners")', () => {
    expect(isStar(ringsOf(wrap('M2 6 L22 6 L22 18 L2 18 Z'))[0] ?? [])).toBe(false);
    expect(isChevronBand(ringsOf(wrap('M2 6 L22 6 L22 18 L2 18 Z'))[0] ?? [])).toBe(false);
    expect(looksEarned(wrap('M3 4 L21 4 L21 17 L12 21 L3 17 Z'))).toEqual([]); // a pointed pennant
    expect(looksEarned(wrap('M12 2 L22 12 L12 22 L2 12 Z'))).toEqual([]); // a diamond
    expect(looksEarned(wrap(`M${Array.from({ length: 10 }, (_, i) => `${12 + 10 * Math.cos((Math.PI * i) / 5)} ${12 + 10 * Math.sin((Math.PI * i) / 5)}`).join(' L')} Z`))).toEqual([]); // a decagon
  });

  it('refuses a path command it cannot read rather than passing a shape it does not understand', () => {
    expect(() => ringsOf(wrap('M2 2 C4 4 6 6 8 8 Z'))).toThrow(/not M, L or Z/);
  });
});
