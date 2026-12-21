import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { aimAtTile, type TileProjection } from './aim-tile';

/** A dimetric camera: x and y tiles to screen pixels, 64 x 32 a tile. `lift` tiles of drawn height shift what the app reads,
 *  as the elevation correction does: the drawn ground stands `lift` tiles up the screen, so a pixel reads `lift` tiles
 *  further along both axes than the flat projection put there. */
function dimetric(lift: (x: number, y: number) => number): TileProjection {
  const flat = (wx: number, wy: number) => ({ x: 640 + (wx - wy) * 32, y: 100 + (wx + wy) * 16 });
  const unflat = (px: number, py: number) => {
    const a = (px - 640) / 32;
    const b = (py - 100) / 16;
    return { x: (a + b) / 2, y: (b - a) / 2 };
  };
  return {
    worldToScreen: flat,
    screenToWorld: (px, py) => {
      const g = unflat(px, py);
      const h = lift(Math.floor(g.x), Math.floor(g.y));
      return { x: g.x + h, y: g.y + h };
    },
  };
}

const readBack = (view: TileProjection, p: { x: number; y: number } | null) => {
  if (p === null) return null;
  const w = view.screenToWorld(p.x, p.y);
  return { x: Math.floor(w.x), y: Math.floor(w.y) };
};

describe('aimAtTile: the pixel the app reads as the tile', () => {
  it('flat ground: the plain projection of the centre', () => {
    const view = dimetric(() => 0);
    const p = aimAtTile(view, 2, 16);
    expect(p).toEqual(view.worldToScreen(2.5, 16.5));
    expect(readBack(view, p)).toEqual({ x: 2, y: 16 });
  });

  it('raised ground: the plain projection reads one tile off on both axes, as the B3 drag check found; the aim does not', () => {
    const view = dimetric(() => 1);
    const naive = view.worldToScreen(2.5, 16.5);
    expect(readBack(view, naive)).toEqual({ x: 3, y: 17 }); // the defect, reproduced
    expect(readBack(view, aimAtTile(view, 2, 16))).toEqual({ x: 2, y: 16 });
  });

  it('a fractional lift lands near the centre, not only inside the tile', () => {
    for (const lift of [0.4, 0.6]) {
      const view = dimetric(() => lift);
      // At 0.4 the plain projection already reads inside the tile, at 5.9: next to its edge, where a press is a coin toss.
      const p = aimAtTile(view, 5, 5);
      if (p === null) throw new Error('no aim');
      const w = view.screenToWorld(p.x, p.y);
      expect(Math.abs(w.x - 5.5), String(lift)).toBeLessThanOrEqual(0.3);
      expect(Math.abs(w.y - 5.5), String(lift)).toBeLessThanOrEqual(0.3);
    }
  });

  it('a tile the app can never read there refuses (null), never a pixel of another tile', () => {
    // Every pixel reads as tile (0, 0): no aim at (4, 4) exists.
    const view: TileProjection = { worldToScreen: (x, y) => ({ x: x * 10, y: y * 10 }), screenToWorld: () => ({ x: 0.5, y: 0.5 }) };
    expect(aimAtTile(view, 4, 4)).toBeNull();
  });
});

describe('aimAtTilePageSource: the aim a page can run', () => {
  const TOOLS = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  /** The source as a browser harness gets it: compiled by tsx (keepNames on), as `pnpm tsx` runs every harness. */
  const viaTsx = (): string =>
    execFileSync(process.execPath, ['--import', 'tsx', '-e', "import('./src/ui-review/aim-tile.ts').then((m) => process.stdout.write(m.aimAtTilePageSource()))"], {
      cwd: TOOLS,
      encoding: 'utf8',
    });

  it('under tsx it names no __name, and in a bare context (no helpers, as a page has none) it aims the raised camera', () => {
    const src = viaTsx();
    expect(src).not.toContain('__name');
    const view = dimetric(() => 1);
    const aim = runInNewContext(`(${src})`) as (v: TileProjection, tx: number, ty: number) => { x: number; y: number } | null;
    expect(readBack(view, aim(view, 2, 16))).toEqual({ x: 2, y: 16 });
  });
});
