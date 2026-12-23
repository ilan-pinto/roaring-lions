/** The death-rest pass's own guards (GH-2961): what it refuses, what its byte proof catches, and the curve it lifts a man on. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Document } from '@gltf-transform/core';
import { REST_IO, REST_TEAMS, restProof, restTeam, restTracks } from './death-rest-pass';
import { drop, flight, openFromAbove, settle, solveLift } from './motion/death-rest';

const SARIM = new Uint8Array(readFileSync(fileURLToPath(new URL('../../../art/meshes/sarim_rifles.glb', import.meta.url))));
const read = (): Promise<Document> => REST_IO().readBinary(SARIM);
const free = restTracks(REST_TEAMS.sarim_rifles);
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

describe('flight and drop', () => {
  it('falls 1 m in 0.45 s, leaves at the speed friction stops exactly there, and stands still on arrival', () => {
    const f = flight([0, 1.1, 0], 0, [0.5, 0.1, 0]);
    expect(f.fallS).toBeCloseTo(0.4515, 3);
    // 0.5 m = v * 0.4515 + v^2 / (2 * 0.6 * 9.81), so v = 0.941 m/s and it slides for 0.160 s.
    expect(f.v[0]).toBeCloseTo(0.9408, 3);
    expect(f.slideS).toBeCloseTo(0.1598, 3);
    const rot: [number, number, number, number] = [0, 0, 0, 1];
    const d = drop({ t: [0, 1.1, 0], r: rot, s: 1 }, [0, 0, 0], [[-0.4, -0.1, 0], [0.4, -0.1, 0]], [0, 0, 0], { rot, com: [0.5, 0.1, 0] }, [0, 0.1, 0.2, 0.7, 0.9]);
    expect(d.world[1].t[0]).toBeCloseTo(0.09408, 4);
    expect(d.world[1].t[1]).toBeCloseTo(1.1 - 0.04905, 4);
    expect(d.world[2].t[0]).toBeCloseTo(0.18817, 4);
    for (const w of d.world.slice(3)) expect(w.t[0]).toBeCloseTo(0.5, 4);
  });
  it('does not let a rifle swung upward go on up', () => {
    expect(flight([0, 1.4, 0], 4.6, [0.3, 0.1, 0]).v[1]).toBe(0.8);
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
