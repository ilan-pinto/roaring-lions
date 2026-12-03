import { describe, expect, it } from 'vitest';
import { frameName, lowsunVariant, slopeCamera, viewsFor } from './gh2013-look';
import { columnLabel, sheetHtml, variantOrder } from './gh2013-sheet';

// A 16x16 grid, flat at 0 except a ramp 0..5 across columns 8..13 on rows 6..10 (the only slope).
const grid = (): string[] => Array.from({ length: 16 }, (_, y) =>
  Array.from({ length: 16 }, (_, x) => (y >= 6 && y <= 10 && x >= 8 && x <= 13 ? String(x - 8) : '0')).join(''));
const open = (): boolean => false;

describe('gh2013-look cameras (GH-2013, report only)', () => {
  it('centres the close-up on the slope, in tile centres', () => {
    const c = slopeCamera(grid(), open, 3);
    // Falsify (a max over a single tile, a min, or edges not skipped): the camera leaves the ramp.
    expect(c).not.toBeNull();
    expect(c!.x).toBeGreaterThanOrEqual(8.5);
    expect(c!.x).toBeLessThanOrEqual(12.5);
    expect(c!.y).toBeGreaterThanOrEqual(6.5);
    expect(c!.y).toBeLessThanOrEqual(10.5);
  });

  it('is null on a flat map, and skips blocked tiles and the edge margin', () => {
    expect(slopeCamera(Array.from({ length: 16 }, () => '0'.repeat(16)), open, 3)).toBeNull();
    // Every tile of the ramp's neighbourhood blocked: nothing open scores, so nothing is chosen.
    expect(slopeCamera(grid(), (x, y) => x >= 5 && y >= 3 && y <= 13, 3)).toBeNull();
    // A margin wider than half the map leaves no candidate at all.
    expect(slopeCamera(grid(), open, 9)).toBeNull();
  });

  it('gives a map two views, its centre at zoom 1 and its slope at zoom 2.5', () => {
    const rows = Array.from({ length: 16 }, () => '.'.repeat(16));
    const v = viewsFor({ rows, elevation: grid() });
    expect(v.map((x) => [x.id, x.zoom])).toEqual([['z1', 1], ['z2.5', 2.5]]);
    expect([v[0].x, v[0].y]).toEqual([8, 8]);
    expect(v[1].x).toBeGreaterThanOrEqual(8.5);
    // No elevation: the close-up falls back to the centre rather than failing.
    expect(viewsFor({ rows })[1]).toEqual({ id: 'z2.5', x: 8, y: 8, zoom: 2.5 });
  });

  it('the sheet orders columns today, K ascending, then the debug preview, and marks a missing frame', () => {
    expect(variantOrder(['haze2x', 'k0.40', 'today', 'k0.25', 'today'])).toEqual(['today', 'k0.25', 'k0.40', 'haze2x']);
    expect(columnLabel('haze2x')).toMatch(/DEBUG PREVIEW/);
    const f = (tod: string, variant: string) => ({ file: `m_${tod}_z1_${variant}.png`, map: 'm', tod, view: { id: 'z1', x: 24, y: 24, zoom: 1 }, variant, tick: 140, renderer: 'ANGLE (Apple, ANGLE Metal Renderer)' });
    const html = sheetHtml('m', [f('dawn', 'today'), f('dawn', 'k0.25'), f('dusk', 'today')], 'frames');
    // Falsify (a missing cell dropped, which shifts every later column left under the wrong header): no "not captured".
    expect(html).toContain('not captured');
    expect(html).toContain('src="frames/m_dawn_z1_k0.25.png"');
    // The photos ride along as links with their readings, never as copied images.
    expect((html.match(/commons\.wikimedia\.org/g) ?? []).length).toBe(4);
    expect(html).not.toMatch(/<img[^>]+wikimedia/);
  });

  it('names frames by map, time of day, view and variant', () => {
    expect(frameName('wadi_tarfan', 'dawn', 'z2.5', lowsunVariant(0.4))).toBe('wadi_tarfan_dawn_z2.5_k0.40.png');
  });
});
