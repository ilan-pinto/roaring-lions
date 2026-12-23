// GH-3094, report-only, on its own branch, not for dev. 300 units (150 a side). `dense`: toe to toe, practically every enemy
// identified (the worst case for the early test). `apart`: the same force 60 tiles apart, marching to contact (the usual case).
import { Sim, fx } from '@lions/sim';
const w = (type: string, range: number, pen: number, rof: number, x: object = {}) => ({ id: type + range, type, range_tiles: range, accuracy: 0.6, penetration: pen, damage: 15, suppression: 5, rof_per_min: rof, ...x });
const soft = { front: 10, side: 10, rear: 10 }, sens = (r: number) => ({ optics: 1, sight_tiles: r, signature: 0.7 });
const T = [
  { id: 'foot', role: 'infantry', hull: { hp: 2400, armor: soft }, mobility: { speed_tiles_s: 0.9 }, sensors: sens(9), weapons: [w('small_arms', 7, 8, 200)] },
  { id: 'at', role: 'infantry', hull: { hp: 2400, armor: soft }, mobility: { speed_tiles_s: 0.9 }, sensors: sens(11), weapons: [w('atgm', 10, 800, 30), w('small_arms', 6, 8, 200)] },
  { id: 'tank', role: 'mbt', hull: { hp: 7200, armor: { front: 400, side: 200, rear: 80 } }, mobility: { speed_tiles_s: 1.1 }, sensors: sens(10), weapons: [w('apfsds', 10, 500, 12), w('small_arms', 7, 8, 300)] },
];
(globalThis as unknown as { bench: unknown }).bench = (mode: 'dense' | 'apart', seed: number) => {
  const W = mode === 'dense' ? 40 : 90; const s = new Sim({ seed, width: W, height: 32, capacity: 320 });
  for (const t of T) s.addUnitType(t as never);
  const x0 = mode === 'dense' ? [18.5, 21.5] : [14.5, 75.5]; const ids: number[][] = [[], []];
  for (let k = 0; k < 300; k++) { const side = k % 2, i = k >> 1; ids[side].push(s.spawn([0, 1, 2, 0, 1][i % 5], side as 0 | 1, fx.from(x0[side] + (side ? 1 : -1) * Math.floor(i / 25) * 0.9), fx.from(3.5 + (i % 25) * 1.05))); }
  if (mode === 'apart') for (const side of [0, 1]) s.queueCommand({ kind: 'attackMove', ids: ids[side], x: fx.from(45.5), y: fx.from(16.5) } as never);
  for (let t = 0; t < 40; t++) s.tick();
  const ms: number[] = []; let fires = 0;
  for (let t = 0; t < 560; t++) { const a = performance.now(); const ev = s.tick(); ms.push(performance.now() - a); for (const e of ev) if (e.kind === 'fire') fires++; }
  const total = ms.reduce((a, b) => a + b, 0); ms.sort((a, b) => a - b);
  return { hash: s.hash(), fires, total, median: ms[280], p95: ms[532] };
};
