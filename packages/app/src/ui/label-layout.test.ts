import { describe, expect, it } from 'vitest';

import { nudgeLabels, pinLabelBox, placeLabels, type LabelBox } from './label-layout';

describe('nudgeLabels', () => {
  it('leaves separated labels alone', () => {
    const m = nudgeLabels([{ id: 'a', x: 0, y: 0, w: 80, h: 16 }, { id: 'b', x: 0, y: 40, w: 80, h: 16 }], 4);
    expect([...m.values()]).toEqual([0, 0]);
  });
  it('pushes the lower of two overlapping labels down by exactly the overlap plus the gap', () => {
    const m = nudgeLabels([{ id: 'a', x: 0, y: 0, w: 80, h: 16 }, { id: 'b', x: 10, y: 6, w: 80, h: 16 }], 4);
    expect(m.get('a')).toBe(0);
    expect(m.get('b')).toBe(14); // a's bottom is 16, b wants top 6 -> 20 with the gap: +14
  });
  it('does not push labels that overlap only horizontally', () => {
    const m = nudgeLabels([{ id: 'a', x: 0, y: 0, w: 80, h: 16 }, { id: 'b', x: 100, y: 6, w: 80, h: 16 }], 4);
    expect(m.get('b')).toBe(0);
  });
  it('chains: three stacked labels each clear the one above', () => {
    const m = nudgeLabels([{ id: 'a', x: 0, y: 0, w: 80, h: 16 }, { id: 'b', x: 0, y: 4, w: 80, h: 16 }, { id: 'c', x: 0, y: 8, w: 80, h: 16 }], 0);
    expect([m.get('a'), m.get('b'), m.get('c')]).toEqual([0, 12, 24]);
  });
});

// PA-20: "Beit Sahwan 0/15" and "Qarn Hadid" overlapped on the real board. The
// numbers are the shape that was measured at 1440x900: two pins on the same row
// about 140 px apart, the left label ~126 px wide, the label drawn 14 px right
// of its pin.
describe('pinLabelBox (PA-20)', () => {
  const reach = 14;
  const pad = 8;
  const left = { x: 572, y: 433 };
  const right = { x: 712, y: 434 };
  const label = { w: 126, h: 16 };

  it('spans the ring, the reach and the label, so a neighbour inside the label tail is a collision', () => {
    const a = pinLabelBox('beit', left, label, reach, pad);
    expect(a.x).toBe(572);
    expect(a.w).toBe(14 + 126 + 8);
    const m = nudgeLabels([a, pinLabelBox('qarn', right, { w: 90, h: 16 }, reach, pad)], 4);
    expect(m.get('beit')).toBe(0);
    // Qarn's pin (712) is inside Beit Sahwan's drawn label (586..712): it steps down.
    expect(m.get('qarn')).toBeGreaterThan(0);
  });

  it('is what the old pin-point-plus-label-width box got wrong', () => {
    const naive = [
      { id: 'beit', x: left.x, y: left.y, w: label.w, h: label.h },
      { id: 'qarn', x: right.x, y: right.y, w: 90, h: 16 },
    ];
    expect(nudgeLabels(naive, 4).get('qarn')).toBe(0);
  });

  it('leaves two pins that are clear of each other\'s labels alone', () => {
    const m = nudgeLabels([pinLabelBox('a', { x: 0, y: 0 }, label, reach, pad), pinLabelBox('b', { x: 400, y: 2 }, label, reach, pad)], 4);
    expect([...m.values()]).toEqual([0, 0]);
  });
});

// v0.135.0: the 3D board at its default bearing, 1440x900, the 12 shipped towns.
// Pin points (`style.left/top`) and plate sizes (`offsetWidth/Height`) read out
// of the live DOM on the broken build. Marj's five western towns project into
// one 130 px column, and the old pass pushed labels up to 144 px away from
// their pins (6 rows of leader), ring and all.
const PINS: readonly [string, number, number, number, number][] = [
  ['beit_sahwan', 525.2, 215.5, 139, 23],
  ['qasr_liwan', 542.4, 199.4, 132, 23],
  ['khan_rafid', 490.8, 254, 132, 23],
  ['deir_amun', 575.3, 271.3, 122, 23],
  ['bir_tarsha', 587.6, 276.7, 126, 23],
  ['jurf_nadi', 547.4, 213.7, 122, 23],
  ['mina_sahil', 552.2, 186.9, 126, 23],
  ['tel_marum', 621, 194.2, 119, 23],
  ['qarn_hadid', 662.4, 197.9, 123, 23],
  ['umm_zeitoun', 704.4, 198.1, 144, 23],
  ['ein_qasab', 495.9, 176.5, 117, 23],
  ['wadi_halam', 521.4, 150.6, 134, 23],
];
const boxesOf = (pins: readonly [string, number, number, number, number][]): LabelBox[] =>
  pins.map(([id, x, y, w, h]) => pinLabelBox(id, { x, y }, { w, h }, 14, 8));

/** Every drawn label rectangle, from a placement. */
const drawn = (boxes: readonly LabelBox[], at: ReadonlyMap<string, { dy: number; flip: boolean }>) =>
  boxes.map((b) => {
    const p = at.get(b.id);
    if (!p) throw new Error(`no placement for ${b.id}`);
    const x0 = p.flip ? b.x - b.w : b.x;
    const y0 = b.y + p.dy - b.h / 2;
    return { id: b.id, x0, x1: x0 + b.w, y0, y1: y0 + b.h, dy: p.dy };
  });
const overlaps = (r: ReturnType<typeof drawn>): string[] => {
  const bad: string[] = [];
  for (let i = 0; i < r.length; i++)
    for (let j = i + 1; j < r.length; j++) {
      const a = r[i];
      const b = r[j];
      if (a && b && a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) bad.push(`${a.id}/${b.id}`);
    }
  return bad;
};

describe('placeLabels (v0.135.0 board labels)', () => {
  it('clears every label on the 12 real towns', () => {
    const boxes = boxesOf(PINS);
    expect(overlaps(drawn(boxes, placeLabels(boxes, 4)))).toEqual([]);
  });

  it('clears 17 labels packed into one 130 px column, both directions and both sides', () => {
    const pins: [string, number, number, number, number][] = [];
    for (let i = 0; i < 17; i++) pins.push([`t${i}`, 200 + (i % 3) * 20, 300 + i * 9, 140, 23]);
    const boxes = boxesOf(pins);
    const r = drawn(boxes, placeLabels(boxes, 4));
    expect(overlaps(r)).toEqual([]);
    // The leader is capped: no label strays more than MAX_ROWS rows.
    for (const d of r) expect(Math.abs(d.dy)).toBeLessThanOrEqual(162);
    // Both sides and both directions were really used.
    expect(placeLabels(boxes, 4).get('t0')).toBeDefined();
    expect([...placeLabels(boxes, 4).values()].some((p) => p.flip)).toBe(true);
    expect([...placeLabels(boxes, 4).values()].some((p) => !p.flip)).toBe(true);
    expect(r.some((d) => d.dy < 0)).toBe(true);
    expect(r.some((d) => d.dy > 0)).toBe(true);
  });

  it('keeps every label within 5 rows (135 px) of its pin on the 12 real towns (the old pass: up to 144)', () => {
    const boxes = boxesOf(PINS);
    const r = drawn(boxes, placeLabels(boxes, 4));
    for (const d of r) expect(Math.abs(d.dy), d.id).toBeLessThanOrEqual(135);
  });

  it('leaves a lone label on its own row, on the right', () => {
    const m = placeLabels(boxesOf([['a', 100, 100, 100, 23]]), 4);
    expect(m.get('a')).toEqual({ dy: 0, flip: false });
  });
});

describe('placeLabels: gap, cap, hysteresis', () => {
  it('keeps the gap between two labels that share a column, not merely no overlap', () => {
    // 22 px apart with 20 px plates: 2 px of air, less than the 4 px gap. The
    // second label must go further than just clear (or to the other side).
    const boxes = boxesOf([['a', 100, 100, 100, 20], ['b', 100, 122, 100, 20]]);
    const r = drawn(boxes, placeLabels(boxes, 4));
    const [a, b] = [r[0]!, r[1]!];
    const sameSide = a.x0 === b.x0;
    if (sameSide) expect(Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1)).toBeGreaterThanOrEqual(4);
  });

  it('caps the leader at 162 px even when 30 labels share one point', () => {
    const pins: [string, number, number, number, number][] = [];
    for (let i = 0; i < 30; i++) pins.push([`t${i}`, 300, 300, 120, 23]);
    const boxes = boxesOf(pins);
    for (const d of drawn(boxes, placeLabels(boxes, 4))) expect(Math.abs(d.dy)).toBeLessThanOrEqual(162);
  });

  it('keeps a label on its own row when that row is free, ring or no ring (PA-20 contract)', () => {
    // b's pin stands inside a's plate; a keeps its row, b is the one that moves.
    const boxes = boxesOf([['a', 100, 88, 0, 4], ['b', 110, 89, 0, 4]]);
    const m = placeLabels(boxes, 4);
    expect(m.get('a')).toEqual({ dy: 0, flip: false });
    expect(m.get('b')?.dy).not.toBe(0);
  });

  it('holds placements steady over a 20 degree sweep of the real board (hysteresis)', () => {
    // The board turning shears the pins: x drifts with y. Count placement
    // changes frame to frame with and without last frame's memory.
    const changes = (useMemory: boolean): number => {
      let prev: ReadonlyMap<string, { dy: number; flip: boolean }> | undefined;
      let n = 0;
      for (let f = 0; f <= 40; f++) {
        const pins = PINS.map(([id, x, y, w, h]) => [id, x + (y - 215) * 0.01 * f, y - (x - 540) * 0.004 * f, w, h] as [string, number, number, number, number]);
        const boxes = boxesOf(pins);
        const cur = placeLabels(boxes, 4, useMemory ? prev : undefined);
        if (prev) for (const [id, p] of cur) if (prev.get(id)?.dy !== p.dy || prev.get(id)?.flip !== p.flip) n++;
        prev = cur;
        expect(overlaps(drawn(boxes, cur))).toEqual([]);
      }
      return n;
    };
    const without = changes(false);
    const withMemory = changes(true);
    expect(withMemory).toBeLessThan(without);
    expect(withMemory).toBeLessThanOrEqual(15);
  });
});
