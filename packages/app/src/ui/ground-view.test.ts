// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { groundView } from './ground-view';
import type { GroundMark } from './ground-marks';

const map = { width: 4, height: 4, blocked: new Uint8Array(16), boulder: new Uint8Array(16), cover: new Uint8Array(16) };
const tones = { open: 'a', blocked: 'b', rock: 'c', cover: ['d', 'e', 'f'] as [string, string, string] };
const marks: GroundMark[] = [
  { kind: 'objective', zone: 'depot', rect: { x: 1, y: 1, w: 2, h: 2 }, numbers: [1, 3], clocks: ['5:00 limit', 'hold 4:00'], primary: true, refuge: false },
  { kind: 'nofire', zone: 'hall', rect: { x: 0, y: 3, w: 1, h: 1 }, label: 'civic hall' },
  { kind: 'start', x: 0, y: 0 },
];

const origGetContext = HTMLCanvasElement.prototype.getContext;
function withContext(): { puts: number } {
  const seen = { puts: 0 };
  const ctx = { fillStyle: '', fillRect: (): void => undefined, putImageData: (): void => void seen.puts++ };
  HTMLCanvasElement.prototype.getContext = (() => ctx) as unknown as HTMLCanvasElement['getContext'];
  return seen;
}
afterEach(() => {
  HTMLCanvasElement.prototype.getContext = origGetContext;
});
const img = (w: number, h: number): ImageData => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }) as unknown as ImageData;

describe('groundView (GH-417)', () => {
  it('draws each mark by class, in tile units, and a legend of only what is drawn', () => {
    withContext();
    const v = groundView({ map, tones, marks, caption: 'Ground' });
    const svg = v.el.querySelector('svg.rl-ground__svg');
    expect(svg?.getAttribute('viewBox')).toBe('0 0 4 4');
    const zone = v.el.querySelector('.rl-ground__zone--objective');
    expect([zone?.getAttribute('x'), zone?.getAttribute('width')]).toEqual(['1', '2']);
    expect(v.el.querySelector('.rl-ground__label--objective')?.textContent).toBe('Objective 1 · 3 · 5:00 limit · hold 4:00');
    expect(v.el.querySelector('.rl-ground__label--nofire')?.textContent).toBe('civic hall · no fire');
    expect([...v.el.querySelectorAll('.rl-ground__key')].map((k) => k.className.split('--')[1])).toEqual(['objective', 'nofire', 'start']);
    expect(v.source).toBe('painted');
  });

  it('gives each view its own hatch pattern, so two views on one page do not share an id', () => {
    withContext();
    const a = groundView({ map, tones, marks });
    const b = groundView({ map, tones, marks });
    const id = (v: ReturnType<typeof groundView>): string | null | undefined => v.el.querySelector('pattern')?.id;
    expect(id(a)).not.toBe(id(b));
    expect(a.el.querySelector('.rl-ground__zone--nofire')?.getAttribute('fill')).toBe(`url(#${id(a)})`);
  });

  // Falsified: removing the aspect guard lets the 8x4 picture through.
  it('swaps in a photograph of the same aspect, and refuses one of another map', () => {
    const seen = withContext();
    const v = groundView({ map, tones, marks });
    v.setPhoto(img(8, 4));
    expect(v.source).toBe('painted');
    v.setPhoto(img(16, 16));
    expect(v.source).toBe('photo');
    expect(seen.puts).toBe(1);
    expect(v.el.querySelectorAll('.rl-ground__base')).toHaveLength(1);
    expect(v.el.querySelector('.rl-ground__base--photo')).not.toBeNull();
  });

  it('draws loss and deduction pins for the after-action report', () => {
    withContext();
    const v = groundView({ map, tones, marks: [], pins: [{ kind: 'loss', x: 2, y: 2, label: 'Barzel · 5:40' }] });
    expect(v.el.querySelector('.rl-ground__pin--loss')?.getAttribute('cx')).toBe('2.5');
    expect(v.el.querySelector('.rl-ground__label--loss')?.textContent).toBe('Barzel · 5:40');
  });

  it('with no 2D context, still draws the marks over an empty frame', () => {
    HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext'];
    const v = groundView({ map, tones, marks });
    expect(v.source).toBe('none');
    expect(v.el.querySelector('.rl-ground__zone--objective')).not.toBeNull();
  });

  // GH-3258: ground that runs off the map on three sides is drawn as the one side a unit can cross, with its label beside that
  // side, on the ground. Mina Sahil IV's own numbers on a 48 by 48 map.
  describe('a mark with one side to cross (GH-3258)', () => {
    const big = { width: 48, height: 48, blocked: new Uint8Array(48 * 48), boulder: new Uint8Array(48 * 48), cover: new Uint8Array(48 * 48) };
    const line: GroundMark = { kind: 'objective', zone: 'behind_line', rect: { x: 26, y: 0, w: 22, h: 48 }, numbers: [1], clocks: [], primary: true, refuge: false };
    const box: GroundMark = { kind: 'objective', zone: 'far_gate', rect: { x: 38, y: 22, w: 9, h: 8 }, numbers: [1], clocks: [], primary: true, refuge: false };
    const attrs = (e: Element | null, names: string[]): (string | null | undefined)[] => names.map((n) => e?.getAttribute(n));

    it('draws the Line and no box', () => {
      withContext();
      const v = groundView({ map: big, tones, marks: [line] });
      expect(v.el.querySelector('rect.rl-ground__zone--objective')).toBeNull();
      const drawn = v.el.querySelector('line.rl-ground__zone--objective');
      expect(attrs(drawn, ['x1', 'y1', 'x2', 'y2'])).toEqual(['26', '0', '26', '48']);
      expect(drawn?.getAttribute('class')).toContain('rl-ground__zone--edge');
    });

    it('puts the label beside the Line, on the ground, at its lower end and on the map', () => {
      withContext();
      const v = groundView({ map: big, tones, marks: [line] });
      const text = v.el.querySelector('.rl-ground__label--objective');
      expect(text?.textContent).toBe('Objective 1');
      const x = Number(text?.getAttribute('x'));
      const y = Number(text?.getAttribute('y'));
      // East of the Line by less than a tile, reading east; in the map's last two tiles.
      expect(x).toBeGreaterThan(26);
      expect(x).toBeLessThan(27);
      expect(text?.getAttribute('text-anchor')).toBeNull();
      expect(y).toBeGreaterThan(46);
      expect(y).toBeLessThan(48);
      expect([...v.el.querySelectorAll('.rl-ground__key')].map((k) => k.className.split('--')[1])).toEqual(['objective']);
    });

    it('reads back from the line when the ground is to its west, and sits under or over a line across the map', () => {
      withContext();
      const west = groundView({ map: big, tones, marks: [{ ...line, rect: { x: 0, y: 0, w: 20, h: 48 } }] }).el.querySelector('.rl-ground__label--objective');
      expect(Number(west?.getAttribute('x'))).toBeLessThan(20);
      expect(Number(west?.getAttribute('x'))).toBeGreaterThan(19);
      expect(west?.getAttribute('text-anchor')).toBe('end');
      const south = groundView({ map: big, tones, marks: [{ ...line, rect: { x: 0, y: 30, w: 48, h: 18 } }] }).el;
      expect(attrs(south.querySelector('line.rl-ground__zone--objective'), ['x1', 'y1', 'x2', 'y2'])).toEqual(['0', '30', '48', '30']);
      const sy = Number(south.querySelector('.rl-ground__label--objective')?.getAttribute('y'));
      expect(sy).toBeGreaterThan(30);
      expect(sy).toBeLessThan(32);
      const north = groundView({ map: big, tones, marks: [{ ...line, rect: { x: 0, y: 0, w: 48, h: 12 } }] }).el;
      const ny = Number(north.querySelector('.rl-ground__label--objective')?.getAttribute('y'));
      expect(ny).toBeLessThan(12);
      expect(ny).toBeGreaterThan(11);
    });

    it('keeps the box, and its label above it, for ground inside the map', () => {
      withContext();
      const v = groundView({ map: big, tones, marks: [box] });
      expect(v.el.querySelector('line.rl-ground__zone--objective')).toBeNull();
      expect(attrs(v.el.querySelector('rect.rl-ground__zone--objective'), ['x', 'y', 'width', 'height'])).toEqual(['38', '22', '9', '8']);
      expect(v.el.querySelector('.rl-ground__label--objective')?.getAttribute('text-anchor')).toBe('end');
    });

    it('a refuge and an optional objective keep their own colours on the line', () => {
      withContext();
      const refuge = groundView({ map: big, tones, marks: [{ ...line, refuge: true }] }).el;
      expect(refuge.querySelector('line.rl-ground__zone--refuge.rl-ground__zone--edge')).not.toBeNull();
      expect(refuge.querySelector('.rl-ground__label--refuge')?.textContent).toBe('Refuge · objective 1');
      const optional = groundView({ map: big, tones, marks: [{ ...line, primary: false }] }).el;
      expect(optional.querySelector('line.rl-ground__zone--objective.rl-ground__zone--optional.rl-ground__zone--edge')).not.toBeNull();
    });
  });
});
