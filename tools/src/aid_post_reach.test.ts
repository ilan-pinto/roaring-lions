// GH-3113: every shipped aid structure takes a carried wounded man from every direction.
//
// A carrier hands its wounded to a friendly aid post once it stands within the post's `admit_radius` of the
// nearest footprint tile centre (`stepAidPosts`). A medic on foot walks to that tile and his goal is snapped onto
// open ground beside it, which can be the diagonal corner, 1.41 tiles away: at the Aid Post's old radius 1 he
// stood there with the man in his arms from 21 of 32 directions. The sim's own tests use a post of radius 2, so
// they could not see it. This drives the SHIPPED types, from `data/structures.json` as it is, with the SHIPPED
// carriers from `data/units`.
//
// Covered: every structure type with `aid` (its `buildable.footprint`, both ways round) or `versus_aid` (as a
// versus economy room gives it: as its `aid`, `map-sim.ts`; at every camp size the versus rules and mode files
// declare, both ways round); every ground carrier that seats a wounded man (`hull.can_carry`): a medic by his own
// rescue (`rescue` ability), anything else by a move order onto the post. Air carriers are listed and left out:
// a landed carrier needs a clear 3x3 (`footprintClear`), at least 2 tiles from any building tile, so no radius
// under that reaches one (reported on GH-3113, not decided here).
//
// Falsified: `admit_radius` back to 1 on the Aid Post turns the medic rows red (10 of 32); the control below
// proves the drive itself can fail.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { structures, units } from '@lions/data';
import { Sim } from '@lions/sim';

const ROOT = join(__dirname, '..', '..');
const W = 48;
const DIRECTIONS = 32;
const START_TILES = 9;
/** Every man is admitted within this many ticks of the order (30 s at 20 Hz); measured worst: 364 (a medic). */
const ADMIT_WITHIN_TICKS = 600;

type Json = Record<string, unknown>;
const fx = (v: number) => Math.round(v * 65536) as never;
const catalogue = structures as unknown as Record<string, Json>;
const roster = units as unknown as Record<string, Json>;

/** Distinct camp sizes [w, h] the versus rules and mode files declare, both ways round. */
function campSizes(): [number, number][] {
  const sizes = new Set<string>();
  const add = (camp: unknown) => {
    const size = (camp as { size?: [number, number] } | undefined)?.size;
    if (size) {
      sizes.add(`${size[0]}x${size[1]}`);
      sizes.add(`${size[1]}x${size[0]}`);
    }
  };
  for (const dir of ['data/versus', 'data/versus/modes']) {
    for (const f of readdirSync(join(ROOT, dir)).filter((n) => n.endsWith('.json'))) {
      const j = JSON.parse(readFileSync(join(ROOT, dir, f), 'utf8')) as {
        ends?: Record<string, { camp?: unknown }>;
        camps?: Record<string, unknown>;
      };
      for (const end of Object.values(j.ends ?? {})) add(end.camp);
      for (const camp of Object.values(j.camps ?? {})) add(camp);
    }
  }
  return [...sizes].sort().map((s) => s.split('x').map(Number) as [number, number]);
}

interface Post {
  id: string;
  aid: Json;
  footprints: [number, number][];
}

/** Every shipped type with an aid block, with the footprints it stands on in play. */
function shippedPosts(): Post[] {
  const posts: Post[] = [];
  for (const [id, t] of Object.entries(catalogue)) {
    if (t.aid !== undefined) {
      const fp = (t.buildable as { footprint?: [number, number] } | undefined)?.footprint;
      if (!fp) throw new Error(`${id} carries aid but no buildable footprint: give this test its footprint`);
      const both: [number, number][] = fp[0] === fp[1] ? [fp] : [fp, [fp[1], fp[0]]];
      posts.push({ id, aid: t.aid as Json, footprints: both });
    }
    if (t.versus_aid !== undefined) {
      if (id !== 'camp') throw new Error(`${id} carries versus_aid but only the camp's sizes are known here`);
      posts.push({ id: `${id} (versus)`, aid: t.versus_aid as Json, footprints: campSizes() });
    }
  }
  return posts;
}

type Drive = 'rescue' | 'move';
interface Carrier {
  id: string;
  drive: Drive;
}

/** Every shipped unit that seats a wounded man, split into ground carriers (driven) and air carriers (listed). */
function shippedCarriers(): { ground: Carrier[]; air: string[] } {
  const ground: Carrier[] = [];
  const air: string[] = [];
  for (const [id, u] of Object.entries(roster)) {
    const carry = (u.hull as { can_carry?: string[] } | undefined)?.can_carry;
    if (!carry?.includes('wounded')) continue;
    if ((u.mobility as { domain?: string } | undefined)?.domain === 'air') air.push(id);
    else ground.push({ id, drive: ((u.abilities as string[] | undefined) ?? []).includes('rescue') ? 'rescue' : 'move' });
  }
  return { ground, air };
}

/** One carrier, one post, one direction: the tick its man is admitted, or -1. */
function drive(post: Post, admitRadius: number, fw: number, fh: number, carrier: Carrier, dir: number): number {
  const sim = new Sim({ width: W, height: W, seed: 7, capacity: 64 });
  const woundedType = sim.addUnitType(roster.wounded_kdf as never);
  const carrierType = sim.addUnitType(roster[carrier.id] as never);
  const type = { ...catalogue[post.id.replace(' (versus)', '')], aid: { ...post.aid, admit_radius: admitRadius } };
  delete (type as Json).versus_aid;
  const x0 = 23;
  const y0 = 23;
  const tiles: number[] = [];
  for (let j = 0; j < fh; j++) for (let i = 0; i < fw; i++) tiles.push((y0 + j) * W + x0 + i);
  sim.addStructure(sim.addStructureType(type as never), tiles, { owner: 0 } as never);
  const cx = x0 + fw / 2;
  const cy = y0 + fh / 2;
  const th = (dir * 2 * Math.PI) / DIRECTIONS;
  const x = cx + START_TILES * Math.cos(th);
  const y = cy + START_TILES * Math.sin(th);
  const c = sim.spawn(carrierType, 0, fx(x), fx(y));
  const man = sim.spawn(woundedType, 0, fx(x + 0.6), fx(y));
  if (carrier.drive === 'rescue') sim.queueCommand({ kind: 'rescue', ids: [c], target: man } as never);
  else {
    if (!sim.embarkAtSpawn(c, man)) throw new Error(`${carrier.id} does not seat the wounded man`);
    sim.queueCommand({ kind: 'move', ids: [c], x: fx(cx), y: fx(cy) } as never);
  }
  for (let k = 0; k < ADMIT_WITHIN_TICKS; k++) {
    for (const e of sim.tick()) if (e.kind === 'woundAdmitted') return e.tick;
  }
  return -1;
}

const posts = shippedPosts();
const carriers = shippedCarriers();

describe('GH-3113: a carried wounded man is admitted at every shipped aid structure, from every direction', () => {
  it('finds the shipped posts and carriers it is about (not an empty sweep)', () => {
    expect(posts.map((p) => p.id).sort()).toEqual(['camp (versus)', 'kdf_aid_post']);
    expect(posts.find((p) => p.id === 'kdf_aid_post')?.footprints).toEqual([[2, 3], [3, 2]]);
    expect(posts.find((p) => p.id === 'camp (versus)')?.footprints).toEqual([[2, 2], [3, 3]]);
    expect(carriers.ground).toEqual([
      { id: 'inf_medic_squad', drive: 'rescue' },
      { id: 'veh_ambulance', drive: 'move' },
    ]);
    expect(carriers.air).toEqual(['air_medevac_heli']);
  });

  for (const post of posts) {
    for (const [fw, fh] of post.footprints) {
      for (const carrier of carriers.ground) {
        it(`${post.id} ${fw}x${fh}, ${carrier.id}: all ${DIRECTIONS} admitted within ${ADMIT_WITHIN_TICKS / 20} s`, () => {
          const missed: number[] = [];
          for (let d = 0; d < DIRECTIONS; d++) {
            if (drive(post, post.aid.admit_radius as number, fw, fh, carrier, d) < 0) missed.push(d);
          }
          expect(missed.map((d) => `${(d * 360) / DIRECTIONS} deg`)).toEqual([]);
        });
      }
    }
  }

  it('control: the same drive at the old radius 1 leaves a medic short of the Aid Post (the drive can fail)', () => {
    const post = posts.find((p) => p.id === 'kdf_aid_post') as Post;
    const medic = carriers.ground.find((c) => c.drive === 'rescue') as Carrier;
    let admitted = 0;
    for (let d = 0; d < DIRECTIONS; d++) if (drive(post, 1, 2, 3, medic, d) >= 0) admitted++;
    expect(admitted).toBeLessThan(DIRECTIONS);
  });
});
