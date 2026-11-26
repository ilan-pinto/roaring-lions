// GH-1780: the `where` line of a golden diff names the busiest cells of the pixels that are not bit-identical, so a job log alone says
// whether a stray pixel sits in the minimap box, on a unit, or elsewhere. REPORT ONLY: no verdict reads it. The expected cells below are
// LITERALS worked out by hand from the constructed images, never recomputed from the function under test.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { afterAll, describe, expect, it } from 'vitest';
import { changeCells, changeSamples, computeDiff, formatSummary, SAMPLE_WHEN_AT_MOST, WHERE_CELL_PX } from './diff';

const W = 200;
const H = 120;

function solid(): Uint8Array {
  const out = new Uint8Array(W * H * 4);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = 120;
    out[i + 1] = 110;
    out[i + 2] = 90;
    out[i + 3] = 255;
  }
  return out;
}
/** Paints `n` pixels of row `y` from column `x0` to a different colour. */
function paint(buf: Uint8Array, x0: number, y: number, n: number): void {
  for (let x = x0; x < x0 + n; x++) {
    const i = (y * W + x) << 2;
    buf[i] = 250;
    buf[i + 1] = 240;
    buf[i + 2] = 230;
  }
}
function png(buf: Uint8Array): Buffer {
  const p = new PNG({ width: W, height: H });
  p.data = Buffer.from(buf);
  return PNG.sync.write(p);
}

describe('changeCells', () => {
  it('names the busiest cells, most first, with a stable order on a tie', () => {
    const a = solid();
    const b = solid();
    paint(b, 160, 10, 6); // cell x150,y0: 6 px
    paint(b, 160, 11, 6); // same cell: 12 px in all
    paint(b, 5, 60, 3); // cell x0,y50: 3 px
    paint(b, 105, 60, 3); // cell x100,y50: 3 px (ties with the one before: x0 comes first)
    expect(changeCells(a, b, W, H)).toEqual(['x150,y0:12', 'x0,y50:3', 'x100,y50:3']);
  });

  it('reports nothing for two identical buffers (the empty case must not read as a finding)', () => {
    expect(changeCells(solid(), solid(), W, H)).toEqual([]);
  });

  it('keeps only the top N', () => {
    const a = solid();
    const b = solid();
    for (let k = 0; k < 4; k++) paint(b, k * 50, 5, k + 1); // 1, 2, 3, 4 px in four cells
    expect(changeCells(a, b, W, H, { top: 2 })).toEqual(['x150,y0:4', 'x100,y0:3']);
  });

  it('a crop adds its own offset to the labels', () => {
    const a = solid();
    const b = solid();
    paint(b, 3, 3, 4);
    expect(changeCells(a, b, W, H, { originX: 1200, originY: 700 })).toEqual(['x1200,y700:4']);
  });

  it('reads the cell side as ' + WHERE_CELL_PX + ' px', () => {
    expect(WHERE_CELL_PX).toBe(50);
  });
});

describe('computeDiff and formatSummary carry it, report only', () => {
  const dir = mkdtempSync(join(tmpdir(), 'diff-where-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('prints a where line when pixels differ, none when they do not, and counts as before', () => {
    const a = solid();
    const b = solid();
    paint(b, 160, 10, 6);
    writeFileSync(join(dir, 'a.png'), png(a));
    writeFileSync(join(dir, 'b.png'), png(b));
    writeFileSync(join(dir, 'c.png'), png(a));
    const changed = computeDiff(join(dir, 'a.png'), join(dir, 'b.png'));
    expect(changed.changedPixels).toBe(6);
    expect(changed.where).toEqual(['x150,y0:6']);
    expect(formatSummary(changed)).toContain('where (50 px cells, busiest first): x150,y0:6');
    const same = computeDiff(join(dir, 'a.png'), join(dir, 'c.png'));
    expect(same.changedPixels).toBe(0);
    expect(same.where).toEqual([]);
    expect(formatSummary(same)).not.toContain('where (');
  });
});

describe('changeSamples: the pixels themselves, for a tiny diff (GH-1780, report only)', () => {
  it('lists changed pixels row by row as x,y and baseline -> candidate, with the crop offset', () => {
    const a = solid();
    const b = solid();
    paint(b, 7, 2, 1); // (7,2): 120,110,90 -> 250,240,230
    paint(b, 3, 5, 1); // (3,5)
    expect(changeSamples(a, b, W, H)).toEqual(['7,2: 120,110,90 -> 250,240,230', '3,5: 120,110,90 -> 250,240,230']);
    expect(changeSamples(a, b, W, H, { originX: 1200, originY: 700 })[0]).toBe('1207,702: 120,110,90 -> 250,240,230');
  });
  it('stops at max, and lists nothing for identical buffers', () => {
    const a = solid();
    const b = solid();
    paint(b, 0, 0, 5);
    expect(changeSamples(a, b, W, H, { max: 2 })).toHaveLength(2);
    expect(changeSamples(solid(), solid(), W, H)).toEqual([]);
  });
  it('is printed for a tiny diff and left out of a big one', () => {
    const dir2 = mkdtempSync(join(tmpdir(), 'diff-samples-'));
    try {
      const a = solid();
      const tiny = solid();
      paint(tiny, 10, 10, 1);
      const big = solid();
      paint(big, 0, 3, SAMPLE_WHEN_AT_MOST + 1);
      writeFileSync(join(dir2, 'a.png'), png(a));
      writeFileSync(join(dir2, 'tiny.png'), png(tiny));
      writeFileSync(join(dir2, 'big.png'), png(big));
      expect(formatSummary(computeDiff(join(dir2, 'a.png'), join(dir2, 'tiny.png')))).toContain('changed pixels (x,y: baseline rgb -> candidate rgb): 10,10: 120,110,90 -> 250,240,230');
      expect(formatSummary(computeDiff(join(dir2, 'a.png'), join(dir2, 'big.png')))).not.toContain('changed pixels (x,y');
      expect(formatSummary(computeDiff(join(dir2, 'a.png'), join(dir2, 'a.png')))).not.toContain('changed pixels (x,y');
    } finally {
      rmSync(dir2, { recursive: true, force: true });
    }
  });
});
