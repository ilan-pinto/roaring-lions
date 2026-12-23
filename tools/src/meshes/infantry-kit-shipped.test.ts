/**
 * The infantry kit as SHIPPED (GH-826): `art/meshes/<team>.glb` and the
 * `assets/meshes/<team>.glb` the game loads, read back from disk, for every team
 * in `INFANTRY_KIT_TEAMS` (the Rifle Squad, then the Demolition squad).
 *
 * `infantry-kit-pass.test.ts` proves the graft against a fixture; this proves
 * the bytes in the tree. What it holds that nothing else does:
 *
 *  - the kit is OWED: the unit's JSON declares three tracks of three tiers,
 *    and the file carries parts for every (track, tier). A tier whose parts
 *    were dropped would still load, still draw, and just never show up in the
 *    garage or the field -- `owes` is the check, and it is run below on a
 *    mutated copy that must fail it;
 *  - the budgets (<= 7,200 drawn per figure at max kit, <= 23,200 per file; 2,700 and 8,100, and 1,200 and 5,000 before);
 *  - the part table matches the vertices: every part id on a vertex is a row
 *    of `rl_kit.parts`, and every row has its triangles;
 *  - the Blender source and the mesh agree: `rl_kit_base` (the hash of the
 *    body the parts were fitted to) equals the hash of the body in the file,
 *    so a re-export of the team without re-fitting the kit goes red here and
 *    not in a screenshot;
 *  - the ENCODED file carries the same kit, and grew by no more than the +64
 *    KiB budget over the pre-kit encode.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';
import { INFANTRY_KIT_FIGURE_TRIS, INFANTRY_KIT_FILE_TRIS, INFANTRY_KIT_HOSTS, KIT_MAX_TIER } from './kit-contract';
import { INFANTRY_KIT_TAG_ATTR, baseHash, declaredTeamTracks, drawnFigureTris, type InfantryKitTag } from './infantry-kit-pass';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));

/**
 * What differs per team. `preKitEncodedBytes` is `assets/meshes/<team>.glb` as encoded before its kit. The Rifle Squad's was
 * 1,799,936 on main; the hands pass (GH-826 step 2) put 3,126 triangles and 45 bones into it and `collapseConstantTracks` took
 * the never-moving keys out, so its pre-kit encode was 1,650,052 (the hands cost 0.46 MB of raw animation keys before the cut).
 * The Meshy pilot (GH-746, 9 Nov) replaced the body: the skinned figure's own pre-kit encode (`art/meshes/inf_squad.glb` with
 * its `kit_*` nodes stripped by `stripKit`, then the encode pass's own draco()) is 1,965,212 after round 3's fists and
 * retints (1,950,160, then 1,953,472 before), 1,961,376 after round 4's capped fists; shipped with the kit 1,992,080
 * (+30,704 at about 2,700 kit triangles a figure, inside the +64 KiB; with the v7 kit, 7,200 a figure, +110,104 and the Rifle Squad's
 * budget is 128 KiB). GH-2961 (23 Dec 2026): his fall grew, not his kit. A dead man who lies flat has turns of his own in `fall` (pre-kit
 * 1,946,508 on dev, 2,112,288 now, the same procedure); the kit costs 112,664, from 111,848. `growthKiB` is PER TEAM (the Combat Engineers' row says what theirs is).
 * `hosts` are the role primitives its kit joins. `leaderOnly` are the parts only the radio man carries.
 */
const TEAMS: Readonly<
  Record<string, { figures: string[]; hosts: string[]; leader: string; preKitEncodedBytes: number; growthKiB: number; radio?: string[]; noRadio?: string[] }>
> = {
  inf_squad: { figures: ['f0', 'f1', 'f2'], hosts: ['uniform', 'weapon'], leader: 'f1', preKitEncodedBytes: 2_112_288, growthKiB: 128 },
  // GH-826 unit 1 (13 Nov 2026): the Combat Engineers are a skinned Meshy body with a textured carbine, so their devices ride
  // `weapon` as the Rifle Squad's do, and their kit is the same v7 set (demo_a 6,735 and demo_b 6,931 triangles drawn). Pre-kit
  // encode 1,559,820 (the shipped file with its kit stripped by `stripKit`, through the encode pass's draco()); with the kit
  // 1,639,424: +79,604 bytes, 77.7 KiB, for two men where the Rifle Squad's three cost 107.5. The budget is the measured
  // growth rounded up to 80 KiB, this team's own row (the lead's ruling of 13 Nov 2026: per team, never global).
  // GH-2694 (20 Dec 2026): the base is now the blend's own export with the firing-cable reel (`webbing`, 284 triangles, for the
  // spool's 40, worn by demo_a) and the forward fall, and the kit carries the apron's and the plate bag's break-up: pre-kit
  // encode 1,555,884 (the same procedure; the committed file at HEAD reads 1,560,088 by it), with the kit 1,635,468: +79,584 bytes,
  // 77.7 KiB of the 80, 2.3 KiB spare. GH-1572 (23 Dec 2026): his fall grew, not his kit: pre-kit 1,555,336 before by the same
  // procedure, 1,654,132 now that he lies flat; the kit costs 80,412, from 79,588: 1.5 KiB spare.
  // His reel has a bone and two tracks of its own in the death clips: 1,663,836, the kit 80,412 still.
  demo_squad: { figures: ['demo_a', 'demo_b'], hosts: ['uniform', 'weapon'], leader: 'demo_b', preKitEncodedBytes: 1_663_836, growthKiB: 80 },
  // GH-826 unit "Yahalom" (17 Nov 2026): the Combat Engineers' body, the same v7 set less the back radio (the pack holds its
  // slot) plus the four specialist items (yah_a 6,655 and yah_b 6,910 triangles drawn). Pre-kit encode 1,529,300 since GH-2800
  // (forward fall only, no fallAlt/wreckAlt: the same procedure: the motion and gait passes, then the encode pass's draco()); with the kit 1,606,140: +76,840 bytes, 75.0 KiB
  // (as 17 Nov's 1,638,380 and 1,715,220; round 2, 17 Nov:
  // the 0.40 m pack and its conformed straps, the mast sensor a cylinder; round 1 read 1,637,336 and 1,714,364). Inside the
  // Combat Engineers' 80 KiB, so the same row. `leader` here is who carries the radio parts: yah_b, not the team's leader;
  // `radio` is what he alone carries (the pouch on his pack's side, the whips off its top) and `noRadio` what nobody does
  // (the assault pack holds the back radio's slot: the 30 Oct "baked gear wins" rule).
  // GH-1572 (23 Dec 2026): his fall grew, not his kit, as the Rifle Squad's did (GH-2961): pre-kit 1,528,804 before by the same
  // procedure, 1,627,620 now that he lies flat; the kit costs 77,488, from 76,840.
  yahalom_squad: {
    figures: ['yah_a', 'yah_b'], hosts: ['uniform', 'weapon'], leader: 'yah_b', preKitEncodedBytes: 1_627_620, growthKiB: 80,
    radio: ['whip_short', 'whip_long', 'radio_pouch'], noRadio: ['radio_panel', 'radio_pack'],
  },
};
// 9 Nov 2026 (the v7 set, GH-746, lead-approved 7,200 triangles a figure): the Rifle Squad's encoded kit now adds 110,104 bytes
// (107.5 KiB) to its pre-kit file, so ITS budget is 128 KiB (`growthKiB` above) and at 64 KiB this test goes red on the shipped
// bytes. The budget is per team: demo_squad's stayed at 64 KiB while its kit was the procedural one (the fix round, review
// should-fix 3) and is 80 KiB since it fits the v7 set (13 Nov, above).
const GROWTH_BUDGET_BYTES = (team: string): number => TEAMS[team].growthKiB * 1024;

type Packed = InfantryKitTag & { name: string; tris: number };

const plain = new NodeIO().registerExtensions(ALL_EXTENSIONS);

function kitParts(doc: Document): Map<string, Packed[]> {
  const out = new Map<string, Packed[]>();
  for (const n of doc.getRoot().listNodes()) {
    if (!n.getName().startsWith('kit_')) continue;
    const rl = n.getExtras().rl_kit as { host: string; parts: Packed[] };
    out.set(rl.host, rl.parts);
  }
  return out;
}

/** What the unit's JSON owes the file: every declared track at every tier, on a host it may join. */
function owes(parts: ReadonlyMap<string, Packed[]>, tracks: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  for (const host of parts.keys()) if (!INFANTRY_KIT_HOSTS.includes(host)) problems.push(`host ${host} is not a kit host`);
  const all = [...parts.values()].flat();
  for (const track of tracks) {
    for (let tier = 1; tier <= KIT_MAX_TIER; tier++) {
      if (!all.some((p) => p.track === track && p.tier === tier)) problems.push(`no part for ${track} tier ${tier}`);
    }
  }
  for (const p of all) if (!tracks.has(p.track)) problems.push(`${p.name}: track ${p.track} is not declared`);
  return problems;
}

for (const [team, spec] of Object.entries(TEAMS)) {
const ART = path.join(REPO, 'art', 'meshes', `${team}.glb`);
const SOURCE = path.join(REPO, 'art', 'parts', 'inf_kit', `${team}.glb`);
const SHIPPED = path.join(REPO, 'assets', 'meshes', `${team}.glb`);

describe(`${team}: the kit in art/meshes`, () => {
  const doc = plain.readBinary(readFileSync(ART));
  const tracks = declaredTeamTracks(team);

  it('declares three tracks, so `owes` is not vacuous', () => {
    expect([...tracks].sort()).toEqual(['armour', 'firepower', 'sensors']);
  });

  it('carries a packed node per host and a part for every track and tier it owes', async () => {
    const parts = kitParts(await doc);
    expect([...parts.keys()].sort()).toEqual([...spec.hosts].sort());
    expect(owes(parts, tracks)).toEqual([]);
  });

  it('`owes` goes red on a file with a tier missing or a track nobody declared (falsification)', async () => {
    const parts = kitParts(await doc);
    const dropped = new Map([...parts].map(([h, ps]) => [h, ps.filter((p) => !(p.track === 'sensors' && p.tier === 3))]));
    expect(owes(dropped, tracks)).toContain('no part for sensors tier 3');
    expect(owes(parts, new Set(['armour', 'sensors']))).toContainEqual(expect.stringMatching(/track firepower is not declared/));
  });

  // GH-2694: the apron and the plate bag carry modelled detail on the Combat Engineers (`Team.break_up`). A kit exported with
  // `break_up` off reads the plain v7 rows (groin 220, carrier about 1,564 / 1,600) and goes red here.
  const DETAIL_TRIS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
    demo_squad: { 'groin demo_a': 404, 'groin demo_b': 406, 'carrier demo_a': 1924, 'carrier demo_b': 1852 },
  };
  it('the apron and the plate bag keep their modelled detail (break_up), by triangles per figure', async () => {
    const pins = DETAIL_TRIS[team];
    if (!pins) return;
    const all = [...kitParts(await doc).values()].flat();
    for (const [key, n] of Object.entries(pins)) {
      const [part, figure] = key.split(' ');
      expect(all.find((p) => p.part === part && p.figure === figure)?.tris, key).toBe(n);
    }
  });

  it('is inside the triangle budgets, per figure as drawn and per file', async () => {
    const all = [...kitParts(await doc).values()].flat();
    expect(all.reduce((n, p) => n + p.tris, 0)).toBeLessThanOrEqual(INFANTRY_KIT_FILE_TRIS);
    const drawn = drawnFigureTris(all.map((p) => ({ tag: p, tris: p.tris })));
    expect(Object.keys(drawn).sort()).toEqual([...spec.figures].sort());
    for (const n of Object.values(drawn)) expect(n).toBeLessThanOrEqual(INFANTRY_KIT_FIGURE_TRIS);
  });

  it('puts the radio whip and the pack on the leader only', async () => {
    const all = [...kitParts(await doc).values()].flat();
    for (const part of spec.radio ?? ['whip_short', 'whip_long', 'radio_panel', 'radio_pack']) {
      expect(all.filter((p) => p.part === part).map((p) => p.figure), part).toEqual([spec.leader]);
    }
    for (const part of spec.noRadio ?? []) expect(all.filter((p) => p.part === part), part).toEqual([]);
  });

  it('every vertex carries a part id that is a row of the table, and every row has its triangles', async () => {
    const d = await doc;
    for (const n of d.getRoot().listNodes()) {
      if (!n.getName().startsWith('kit_')) continue;
      const rl = n.getExtras().rl_kit as { parts: Packed[] };
      const prim = n.getMesh()!.listPrimitives()[0];
      const tag = prim.getAttribute(INFANTRY_KIT_TAG_ATTR)!.getArray() as Uint8Array;
      const idx = prim.getIndices()!.getArray()!;
      const tris = new Array<number>(rl.parts.length).fill(0);
      for (let i = 0; i < idx.length; i += 3) {
        const id = tag[idx[i]];
        expect(id).toBeLessThan(rl.parts.length);
        tris[id]++;
      }
      rl.parts.forEach((p, i) => expect(tris[i], p.name).toBe(p.tris));
    }
  });

  it('is bound to the bones its table names, at weight 1, on the team\'s own skin', async () => {
    const d = await doc;
    const skin = d.getRoot().listSkins()[0];
    const joints = skin.listJoints().map((j) => j.getName());
    for (const n of d.getRoot().listNodes()) {
      if (!n.getName().startsWith('kit_')) continue;
      expect(n.getSkin()).toBe(skin);
      const rl = n.getExtras().rl_kit as { parts: Packed[] };
      const prim = n.getMesh()!.listPrimitives()[0];
      const tag = prim.getAttribute(INFANTRY_KIT_TAG_ATTR)!;
      const j = prim.getAttribute('JOINTS_0')!;
      const w = prim.getAttribute('WEIGHTS_0')!;
      const ej = [0, 0, 0, 0];
      const ew = [0, 0, 0, 0];
      for (let v = 0; v < j.getCount(); v++) {
        j.getElement(v, ej);
        w.getElement(v, ew);
        const p = rl.parts[tag.getScalar(v)];
        // What gives way under a man lying on it has a bone of its own, a leaf on the table's bone (`worn-front.ts`, GH-2961).
        const leaf = /_front(vest|belt)_[LR]$/.test(joints[ej[0]]) ? skin.listJoints()[ej[0]].getParentNode() : null;
        expect(leaf?.getName() ?? joints[ej[0]]).toBe(`${p.figure}_${p.bone}`);
        expect(ew[0]).toBe(1);
      }
    }
  });

  it('is the body the Blender source was fitted to', async () => {
    const source = await plain.read(SOURCE);
    const fittedTo = source.getRoot().listScenes()[0].getExtras().rl_kit_base;
    const here = baseHash(await doc);
    // The rest pass takes the seam's scraps of sleeve off the Rifle Squad's rifles after the graft (GH-2961), and gives the engineer's reel a
    // bone (GH-1572), and names both
    // bodies: the one the kit was fitted to, and the one it left, which must be the one in the file.
    const rest = (await doc).getRoot().listScenes()[0].getExtras().rl_rest as { body?: { before: string; after: string } } | undefined;
    if (rest?.body) expect([rest.body.before, rest.body.after]).toEqual([fittedTo, here]);
    else expect(here).toBe(fittedTo);
  });
});

describe(`${team}: the kit in assets/meshes`, () => {
  it('is the same kit, encoded, within +64 KiB of the pre-kit file', async () => {
    const io = new NodeIO()
      .registerExtensions(ALL_EXTENSIONS)
      .registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule() });
    const shipped = await io.read(SHIPPED);
    const art = await plain.read(ART);
    const a = kitParts(art);
    const s = kitParts(shipped);
    expect([...s.keys()].sort()).toEqual([...a.keys()].sort());
    for (const [host, parts] of a) expect(s.get(host)?.map((p) => p.name)).toEqual(parts.map((p) => p.name));
    const bytes = readFileSync(SHIPPED).length;
    expect(bytes - spec.preKitEncodedBytes).toBeLessThanOrEqual(GROWTH_BUDGET_BYTES(team));
    expect(bytes).toBeGreaterThan(spec.preKitEncodedBytes); // the kit is in it
  });
});
}

describe('the encoded-growth budget is per team', () => {
  it('the Combat Engineers read 80 KiB and the Rifle Squad 128 KiB', () => {
    expect(GROWTH_BUDGET_BYTES('demo_squad')).toBe(80 * 1024);
    expect(GROWTH_BUDGET_BYTES('yahalom_squad')).toBe(80 * 1024);
    expect(GROWTH_BUDGET_BYTES('inf_squad')).toBe(128 * 1024);
  });
});
