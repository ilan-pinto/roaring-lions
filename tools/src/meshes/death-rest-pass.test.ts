/** The death-rest pass's own guards (GH-2961): what it refuses, what its byte proof catches, and the curve it lifts a man on. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Document } from '@gltf-transform/core';
import { REST_IO, REST_TEAMS, restProof, restTeam, restTracks } from './death-rest-pass';
import { flight, openFromAbove, settle, solveLift, tumble, underTurn } from './motion/death-rest';

const SARIM = new Uint8Array(readFileSync(fileURLToPath(new URL('../../../art/meshes/sarim_rifles.glb', import.meta.url))));
const read = (): Promise<Document> => REST_IO().readBinary(SARIM);
const free = restTracks(REST_TEAMS.sarim_rifles, await read());
const track = (doc: Document, clip: string, node: string, path: string) =>
  doc.getRoot().listAnimations().find((a) => a.getName() === clip)!.listChannels().find((c) => c.getTargetNode()?.getName() === node && c.getTargetPath() === path)!.getSampler()!;

describe('the death-rest pass refuses', () => {
  it('a file already through it, a team it does not know, and a kitted team without its kit', async () => {
    const doc = await read();
    expect(() => restTeam(doc, 'sarim_rifles')).toThrow(/already through this pass/);
    expect(() => restTeam(doc, 'rpg_team')).toThrow(/is not one of/);
    doc.getRoot().listScenes()[0].setExtras({});
    expect(() => restTeam(doc, 'inf_squad')).toThrow(/has no kit on it/);
  });
});

describe('the byte proof', () => {
  it('passes a file against itself, and lets the death tracks move', async () => {
    const after = await read();
    const out = track(after, 'fall', 'sar0_root', 'translation').getOutput()!;
    const v = (out.getArray() as Float32Array).slice();
    v[1] += 1;
    out.setArray(v);
    expect(restProof(await read(), after, free)).toEqual([]);
  });

  it.each([
    ['a living clip', (d: Document) => { const o = track(d, 'idle', 'sar0_weapon', 'rotation').getOutput()!; const v = (o.getArray() as Float32Array).slice(); v[5] += 1e-6; o.setArray(v); }, /track idle\/sar0_weapon\.rotation: changed/],
    ['a death track that is not one of the three', (d: Document) => { const o = track(d, 'fall', 'sar0_spine', 'rotation').getOutput()!; const v = (o.getArray() as Float32Array).slice(); v[0] += 1e-6; o.setArray(v); }, /track fall\/sar0_spine\.rotation: changed/],
    ['a bone at rest', (d: Document) => { const n = d.getRoot().listNodes().find((x) => x.getName() === 'sar1_head')!; n.setTranslation([0, 1, 0]); }, /node \d+ sar1_head: changed/],
    ['a vertex', (d: Document) => { const a = d.getRoot().listMeshes()[0].listPrimitives()[0].getAttribute('POSITION')!; const v = (a.getArray() as Float32Array).slice(); v[0] += 1e-6; a.setArray(v); }, /POSITION: changed/],
    ['a clip taken out', (d: Document) => { d.getRoot().listAnimations().find((a) => a.getName() === 'move')!.dispose(); }, /clip move: gone/],
  ] as const)('catches %s', async (_what, edit, said) => {
    const after = await read();
    edit(after);
    expect(restProof(await read(), after, free).join('\n')).toMatch(said);
  });
});

describe('solveLift', () => {
  it('never falls below the need, starts at nothing, ends on the need, and does not snap to a spike', () => {
    const need = Array.from({ length: 60 }, (_, i) => (i === 30 ? 0.1 : i > 40 ? 0.02 : 0));
    const l = solveLift(need, 10, need.map(() => 1));
    need.forEach((x, i) => expect(l[i], `sample ${i}`).toBeGreaterThanOrEqual(x - 1e-12));
    expect(l.slice(0, 10)).toEqual(Array.from({ length: 10 }, () => 0));
    expect(l[59]).toBe(0.02);
    // The need jumps 100 mm in one sample; the lift is already most of the way there.
    expect(l[29]).toBeGreaterThan(0.08);
  });
});

describe('settle', () => {
  it('tips a wedge onto the face under its weight, and leaves a flat box alone', () => {
    const box = [-1, 1].flatMap((x) => [-0.1, 0.1].flatMap((y) => [-0.5, 0.5].map((z) => [x, y, z] as [number, number, number])));
    expect(settle(box, [0, 0, 0], [0, -1, 0]).tiltDeg).toBeLessThan(0.1);
    // One foot 0.1 below the box at x = +1: it rests on that edge and on the edge at x = -1, tilted atan(0.1 / 2).
    const wedge = box.map(([x, y, z]) => [x, x > 0 && y < 0 ? y - 0.1 : y, z] as [number, number, number]);
    expect(settle(wedge, [0, 0, 0], [0, -1, 0]).tiltDeg).toBeCloseTo((Math.atan(0.05) * 180) / Math.PI, 1);
  });
});

describe('flight', () => {
  it('falls 1 m in 0.45 s and leaves at the speed friction stops exactly there', () => {
    const f = flight([0, 1.1, 0], 0, [0.5, 0.1, 0]);
    expect(f.fallS).toBeCloseTo(0.4515, 3);
    // 0.5 m = v * 0.4515 + v^2 / (2 * 0.6 * 9.81), so v = 0.941 m/s and it slides for 0.160 s.
    expect(f.v[0]).toBeCloseTo(0.9408, 3);
    expect(f.slideS).toBeCloseTo(0.1598, 3);
  });
  it('does not let a rifle swung upward go on up', () => {
    expect(flight([0, 1.4, 0], 4.6, [0.3, 0.1, 0]).v[1]).toBe(0.8);
  });
});

describe('tumble, on an even bar 0.8 m long', () => {
  // Its radius of gyration about its middle is 0.8 / sqrt(12) m.
  const BAR: [number, number, number][] = [[-0.4, 0, 0], [0.4, 0, 0]];
  const flat: [number, number, number, number] = [0, 0, 0, 1];
  const about = (deg: number): [number, number, number, number] => [0, 0, Math.sin((deg * Math.PI) / 360), Math.cos((deg * Math.PI) / 360)];
  const fell = (deg: number, y: number, rate: number, x: number, every = 1 / 960, len = 1.2) => {
    const from = about(deg);
    return tumble({ t: [0, y, 0], r: from, s: 1 }, [0, 0, 0], underTurn(from, flat, [0, 0, 0], BAR), () => 0.230940, 0, rate, { rot: flat, com: [x, 0.0004, 0] }, Array.from({ length: Math.round(len / every) + 1 }, (_, i) => i * every));
  };
  const angle = (q: readonly number[]): number => 2 * Math.acos(Math.min(1, Math.abs(q[3])));

  it('tips over on a smooth floor as fast as its weight turns it, and no faster', () => {
    // From 60 degrees with one end on the ground. By energy, m g dh = (m/2) w^2 (L^2/4 + L^2/12) just before it is flat:
    // w = sqrt(6 * 9.81 * 0.34641) / 0.8 = 5.645 rad/s.
    const w = fell(60, 0.4 * Math.sin(Math.PI / 3) + 0.0004, 0, 0)!;
    const k = Math.floor(w.flatS * 960) - 1;
    expect((angle(w.world[k - 4].r) - angle(w.world[k].r)) * 240).toBeGreaterThan(5.45);
    expect((angle(w.world[k - 4].r) - angle(w.world[k].r)) * 240).toBeLessThan(5.75);
    // Never pulled: at every instant its middle gains at most 9.81 m/s^2 downward.
    for (let i = 8; i + 8 < w.world.length; i++) expect(-(w.world[i + 8].t[1] - 2 * w.world[i].t[1] + w.world[i - 8].t[1]) * 120 * 120).toBeLessThan(9.9);
  });
  it('falls freely and keeps its spin until an end touches', () => {
    // 20 degrees, 0.6 m up, one radian a second: 0.1 s on it has dropped 49 mm and turned 5.73 degrees.
    const w = fell(20, 0.6, 1, 0.2)!;
    expect(w.world[96].t[1]).toBeCloseTo(0.6 - 0.04905, 3);
    expect((angle(w.world[96].r) * 180) / Math.PI).toBeCloseTo(20 - 5.73, 1);
  });
  it('comes to rest exactly where it is to lie, its speed spent by friction', () => {
    const w = fell(40, 0.6, 0, 0.3)!;
    expect(w.v[0]).toBeGreaterThan(0.5);
    for (const x of w.world.slice(Math.ceil(w.landS * 960))) expect(x).toEqual({ r: flat, s: 1, t: [0.3, 0.0004, 0] });
  });
  it('loses its speed along the ground in the slap, not by sliding on', () => {
    // Dropped 1 m all but level it lands at 4.43 m/s, and friction of 0.6 can take 2.66 m/s out of that: more than the
    // 0.8 m / 0.4515 s = 1.77 m/s it needs. So it leaves at that speed and stops where it lands.
    const w = fell(2, 1.0004, 0, 0.8)!;
    expect(w.v[0]).toBeGreaterThan(1.7);
    expect(w.v[0]).toBeLessThan(1.8);
    expect(w.flatSlideM).toBeLessThan(0.005);
  });
  it('is no way down when it is round before it touches, or still moving when the clip ends', () => {
    expect(fell(20, 1.2, 6, 0)).toBeNull();
    expect(fell(20, 1.2, 0, 0, 1 / 960, 0.3)).toBeNull();
  });
});

describe('openFromAbove', () => {
  const up: [number, number, number][] = [[0, 0, 0], [0, 0, 1], [1, 0, 0]];
  it('reads a face from its front as closed, from its back as open, and only what is on top', () => {
    expect(openFromAbove(up)).toBe(0);
    expect(openFromAbove([up[0], up[2], up[1]])).toBe(1);
    const lid = up.map(([x, , z]) => [x, 0.1, z] as [number, number, number]);
    expect(openFromAbove([up[0], up[2], up[1], ...lid])).toBe(0);
  });
});
