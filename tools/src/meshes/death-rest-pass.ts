/**
 * `pnpm rest:meshes` -- how a fallen man and his rifle lie (GH-2961). Pipeline order, load-bearing:
 *
 *   ... motion:meshes -> gait:meshes -> elbow:meshes -> kit:meshes --teams -> THIS -> encode:meshes
 *
 * WHY A PASS OF ITS OWN. A rifleman kept his rifle in his hand all the way down, so it came to rest standing in the ground
 * beside him (its top 388 to 517 mm up), and the man lay up to 54 mm in the ground or 61 mm above it. A re-run of the motion
 * pass would also have rewritten his living clips; this one writes the four death clips and nothing else.
 *
 * WHAT IT TOUCHES, by figure in `REST_TEAMS`, in `fall`, `fallAlt` and the corpses they end on: the root's height (and, for the man
 * who would fall across another, its place), and the
 * weapon bone's translation and rotation from the moment he lets go. How: `motion/death-rest.ts`. And ONE thing of the mesh:
 * the 168 faces of sleeve the Rifle Squad's sculpted rifles carry off (`motion/seam-scraps.ts`), and the magazines and scraps that hang on the men
 * (`motion/torn-cloth.ts`). Where the table asks, also the
 * turn of thighs and neck (`motion/dead-limbs.ts`), and a bone of its own for the headcloth (`motion/headcloth.ts`). It runs after the kit,
 * because the kit's parts are what touches the ground first (the groin plate, the goggles) and what lies on the rifle's side.
 *
 * WHAT IT REFUSES: a file already through it (`extras.rl_rest` on the scene), a team that wears a kit and has not got it,
 * and any result `restProof` finds a difference in outside those tracks: every living clip, mesh, bone, bind and picture is
 * compared byte for byte with the file it read, before anything is written.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO, type Accessor, type Document, type Primitive } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { isMain } from '../../is-main.mjs';
import { baseHash } from './infantry-kit-pass';
import { addShreds, cutFaults, cutSeamScraps, dropFaults } from './motion/seam-scraps';
import { settleLooseBits, type LooseBits } from './motion/torn-cloth';
import { limbBone } from './motion/dead-limbs';
import { ENGINEER_PRONE, GUNNER_PRONE, proneBones, RIFLE_PRONE, SARIM_PRONE, SPOTTER_PRONE, SUPINE, SUPINE_HANDS } from './motion/dead-prone';
import { addWornBack } from './motion/worn-back';
import { addFronts, frontBones, KIT_FRONTS } from './motion/worn-front';
import { addCloth } from './motion/headcloth';
import { movingTracks } from './motion/goes-later';
import { PosedMesh } from './motion/posed-mesh';
import { clipRange, Rig, tracksOf } from './motion/rig';
import { proneOf, restDeaths, type RestedFigure, type RestTeam } from './motion/death-rest';
import { lentTracks } from './motion/falls-like';

export const REST_VERSION = 1;

/** `seamScraps`: the faces of sleeve a sculpted rifle takes with it when he drops it, all men together (`seam-scraps.ts`).
 *  The rifles on the trigger hand: `hand_L` is the shooting hand of a figure whose root is turned to face the enemy
 *  (`rl_hands`' own `bone_side`), and a Sarim rifleman's hand is one piece with his forearm. */
export const REST_TEAMS: Readonly<Record<string, RestTeam & { readonly kit: boolean; readonly seamScraps: number; readonly looseBits?: LooseBits; readonly shreds?: number }>> = {
  inf_squad: {
    kit: true,
    seamScraps: 168,
    // The rifles' magazines and a side of the sight, left at his belly when he raised the rifle; and four scraps (GH-3112).
    looseBits: { toRifle: 360, off: 60 },
    // At 80 mm the left man's rifle still read as a bar held out to the next man, from the usual side.
    pictureRoomM: 0.15,
    figures: ['f0', 'f1', 'f2'].map((prefix) => ({ prefix, fireBone: 'hand_L' })),
    clips: [['fall', 'wreck']],
    prone: { fall: RIFLE_PRONE },
    fronts: KIT_FRONTS,
    // The least that clears the man behind him, kit and rifle and all, and 10 mm.
    goesOn: { 'fall/f1': [0.278, -0.034] },
    // The lead's look of 23 Dec 2026 (the sheet of GH-2961), and the Sarim men's below. `mesh_death_rest.test.ts` holds them.
    approved: {
      'fall/f0': { side: -1, yaw: 350, dx: 0.467, dz: -0.116 },
      'fall/f1': { side: -1, yaw: 320, dx: 0.469, dz: -0.022 },
      'fall/f2': { side: -1, yaw: 180, dx: 0.517, dz: -0.23, fromS: 1.5 },
    },
  },
  // GH-3164: the Recon Team is the Rifle Squad's body, so it falls forward as the Rifle Squad does and carries the same cut
  // between man and rifle (the magazine and a side of the sight left on the spine). No kit yet.
  recon_zikit: {
    kit: false,
    seamScraps: 166,
    looseBits: { toRifle: 360, off: 60 },
    pictureRoomM: 0.15,
    figures: ['zk_spot', 'zk_rifle', 'zk_radio'].map((prefix) => ({ prefix, fireBone: 'hand_L' })),
    clips: [['fall', 'wreck']],
    prone: { fall: RIFLE_PRONE },
    goesOn: { 'fall/zk_rifle': [0.278, -0.034] },
  },
  yahalom_squad: {
    kit: true,
    seamScraps: 0,
    pictureRoomM: 0.15,
    figures: ['yah_a', 'yah_b'].map((prefix) => ({ prefix, fireBone: 'hand_L' })),
    clips: [['fall', 'wreck']],
    prone: { fall: ENGINEER_PRONE },
    fronts: KIT_FRONTS,
    // Both go on 0.15 m the way they fall and part by 0.33 m each to the side: clear of each other at rest and on the whole way down.
    // One man alone would have to go 0.47 m, and they would still fall through each other.
    goesOn: { 'fall/yah_a': [-0.1, -0.38], 'fall/yah_b': [0.28, 0.18] },
  },
  demo_squad: {
    kit: true,
    seamScraps: 0,
    pictureRoomM: 0.15,
    figures: ['demo_a', 'demo_b'].map((prefix) => ({ prefix, fireBone: 'hand_L' })),
    clips: [['fall', 'wreck']],
    prone: { fall: ENGINEER_PRONE },
    fronts: KIT_FRONTS,
    // demo_b's rifle stood through demo_a, and flat the two men would cross: 0.18 m to the side clears them, on the way down too.
    goesOn: { 'fall/demo_a': [0, 0.18] },
    // The cable reel, worn on his upper back clear of the thickest vest. The lowest it can lie on his back's middle line through no
    // kit he can wear is the hollow of his waist, leant against the vest: 0.13 m lower, and with no vest on it could go 21 mm more (54 where he wears it).
    wornBack: { prefix: 'demo_a', role: 'webbing', bone: 'reel', middle: [-0.076, 1.272, 0.2], by: [0.1091, -0.3130, 0.0146], turnDeg: 20.3, about: [0.434, 0.125, 0.892] },
  },
  inf_grenadier: {
    kit: false,
    seamScraps: 0,
    pictureRoomM: 0.08,
    figures: ['gre0', 'gre1', 'gre2'].map((prefix) => ({ prefix, fireBone: 'forearm_R' })),
    clips: [['fall', 'wreck']],
    prone: { fall: SUPINE },
    // The boot of the first lay in the second's helmet.
    goesOn: { 'fall/gre0': [0, 0.14] },
    goesOnS: { 'fall/gre0': [0.3, 1] },
    // GH-3115: 0.15 and 0.35 s after the first, where the bought falls had them 0.08 apart, and nobody's legs in the air.
    later: { 'fall/gre1': 0.0625, 'fall/gre2': 0.1875 },
    bootsDownS: { 'fall/gre0': 1.8, 'fall/gre1': 1.95, 'fall/gre2': 2.15 },
    // As they lay on the sheet of GH-1572: with the falls moved the search would choose again.
    approved: {
      'fall/gre0': { side: -1, yaw: 260, dx: -0.2, dz: -0.1 },
      'fall/gre1': { side: -1, yaw: 230, dx: -0.1, dz: -0.15 },
      'fall/gre2': { side: -1, yaw: 210, dx: -0.5, dz: -0.05 },
    },
  },
  mortar_team: {
    kit: false,
    seamScraps: 0,
    // 165 before the magazines went to the carbines: two faces a man join carbine and magazine, and are no cloth.
    shreds: 159,
    // The carbines' magazines and a side of each sight (GH-3112). mtr_crew1's two scraps stay until the pass that closes the men.
    looseBits: { toRifle: 385, left: 29 },
    pictureRoomM: 0.08,
    figures: ['mtr_crew0', 'mtr_crew1', 'mtr_no3'].map((prefix) => ({ prefix, fireBone: 'hand_L' })),
    clips: [['fall', 'wreck']],
    prone: { fall: SUPINE_HANDS },
    goesOn: { 'fall/mtr_crew0': [-0.32, -0.18], 'fall/mtr_crew1': [0.575, 0.35], 'fall/mtr_no3': [-0.61, 0.05] },
    goesOnS: { 'fall/mtr_crew0': [0.3, 1.36], 'fall/mtr_crew1': [0.3, 1.35], 'fall/mtr_no3': [0.35, 1.38] },
    // GH-3115, as the Grenadiers. The first man down is crew1; his right boot is home early, before his shin would sweep the mortar.
    later: { 'fall/mtr_crew0': 0.0625, 'fall/mtr_no3': 0.1875 },
    bootsDownS: { 'fall/mtr_crew1': 1.6, 'fall/mtr_crew0': 1.95, 'fall/mtr_no3': 2.15 },
    // About when his hand has hit the ground: the carbine is a hand's breadth up at most then, and slow. The swing before it is no moment to open it.
    letsGoS: { 'fall/mtr_crew0': [1.2, 1.75], 'fall/mtr_crew1': [1.24, 1.38], 'fall/mtr_no3': [1.4, 1.95] },
    approved: {
      'fall/mtr_crew0': { side: -1, yaw: 130, dx: -0.55, dz: -0.1 },
      'fall/mtr_crew1': { side: -1, yaw: 100, dx: -0.45, dz: -0.15 },
      'fall/mtr_no3': { side: -1, yaw: 150, dx: -0.55, dz: -0.05 },
    },
    setDown: { prefix: 'mtr_no3', bone: 'bag', by: [0.5, 0.4], yawDeg: 30, fromS: 0.99, toS: 1.39 },
  },
  at_team: {
    kit: false,
    seamScraps: 0,
    pictureRoomM: 0.08,
    figures: ['at_fire', 'at_spot'].map((prefix) => ({ prefix, fireBone: 'hand_L' })),
    clips: [['fallAlt', 'wreckAlt'], ['fall', 'wreck']],
    // Killed as they carry the launcher both men had the Rifle Squad's fall and ended in one pose. The gunner keeps it; the spotter
    // goes over backward, as the Mortar Team's first man does.
    like: { 'fallAlt/at_spot': { team: 'mortar_team', rev: '0a6bc91eb', clip: 'fall', prefix: 'mtr_crew1', fromS: 0.3, toS: 0.9, turnDeg: 42, turnedS: 0.65 } },
    prone: { 'fallAlt/at_fire': GUNNER_PRONE, 'fallAlt/at_spot': SUPINE_HANDS, 'fall/at_spot': SPOTTER_PRONE },
    bootsDownS: { 'fallAlt/at_spot': 1.6 },
    // Clear of each other at rest and on the way: the spotter falls away from the gunner, and the gunner off his launcher.
    goesOn: { 'fallAlt/at_fire': [0, -0.03], 'fallAlt/at_spot': [-0.38, -0.4], 'fall/at_spot': [-0.28, -0.12] },
    goesOnS: { 'fallAlt/at_fire': [1.2, 1.7], 'fallAlt/at_spot': [0.3, 1.15], 'fall/at_spot': [0.3, 1] },
    letsGoS: { 'fallAlt/at_spot': [1.2, 1.45] },
    // Killed at the launcher, the gunner lies on his back as he did, his carbine on his chest: his hands were on the launcher and it hangs on
    // its sling (the ruling of 24 Dec 2026). The spotter's lies on the ground already. The launcher stands, or lies, where it did.
    keyedAt: { fall: 60 },
    heldFromS: { 'fall/at_spot': 0.4 },
    asIs: { fall: ['at_fire'] },
    stays: { fallAlt: ['at_fire_spike'], fall: ['at_spot_weapon'] },
    approved: {
      'fallAlt/at_fire': { side: 1, yaw: 330, dx: 0.55, dz: -0.1 },
      'fallAlt/at_spot': { side: -1, yaw: 190, dx: -0.5, dz: 0.3 },
    },
  },
  sarim_rifles: {
    kit: false,
    seamScraps: 0,
    pictureRoomM: 0.08,
    figures: ['sar0', 'sar1', 'sar2'].map((prefix) => ({ prefix, fireBone: 'forearm_R' })),
    clips: [['fall', 'wreck'], ['fallAlt', 'wreckAlt']],
    laid: { fall: ['leg_L', 'leg_R', 'head'] },
    prone: { fallAlt: SARIM_PRONE },
    cloth: true,
    // The same, and his rifle's muzzle then a rifle's length from the next man's hand.
    goesOn: { 'fallAlt/sar1': [0.2725, -0.0992] },
    approved: {
      'fall/sar0': { side: 1, yaw: 30, dx: 0.15, dz: 0 },
      'fall/sar1': { side: 1, yaw: 350, dx: 0.25, dz: 0.05 },
      'fall/sar2': { side: 1, yaw: 10, dx: 0.25, dz: 0 },
      'fallAlt/sar0': { side: 1, yaw: 20, dx: -0.16, dz: 0.1177 },
      'fallAlt/sar1': { side: 1, yaw: 50, dx: -0.2478, dz: 0.0266 },
      'fallAlt/sar2': { side: -1, yaw: 310, dx: -0.1375, dz: 0.0441 },
    },
  },
};

export const REST_IO = (): NodeIO => new NodeIO().registerExtensions(ALL_EXTENSIONS);

const proneTracks = (team: RestTeam, fall: string, prefix: string): string[] => {
  const shape = proneOf(team, fall, prefix);
  return shape ? proneBones(shape).map((b) => `${b}.rotation`) : [];
};

/** The tracks the pass may write, as `clip/node.path`. */
export function restTracks(team: RestTeam & { readonly shreds?: number }, doc: Document): Set<string> {
  return new Set(team.clips.flatMap((pair) => pair.flatMap((clip) => team.figures.filter(({ prefix }) => !team.asIs?.[pair[0]]?.includes(prefix)).flatMap(({ prefix }) => [
    'root.translation', 'weapon.translation', 'weapon.rotation',
    ...proneTracks(team, pair[0], prefix),
    ...(team.fronts ? frontBones('', team.fronts).map((b) => `${b.slice(1)}.translation`) : []),
    ...(team.laid?.[pair[0]] ?? []).map((limb) => `${limbBone('', limb).slice(1)}.rotation`),
    ...(team.wornBack?.prefix === prefix ? [`${team.wornBack.bone}.translation`, `${team.wornBack.bone}.rotation`] : []),
    ...(team.setDown?.prefix === prefix ? [`${team.setDown.bone}.translation`, `${team.setDown.bone}.rotation`] : []),
    ...(team.cloth ? ['cloth.translation', 'cloth.rotation'] : []),
    ...(team.shreds ? ['shreds.translation', 'shreds.rotation'] : []),
  ].map((track) => `${clip}/${prefix}_${track}`)))).concat(team.clips.flatMap(([fall]) => team.figures.flatMap(({ prefix }) => [
    // Later than he was, every track of his that moves; with his boots on the ground, the feet as well. In the fall alone: he lies as he lay.
    ...(team.later?.[`${fall}/${prefix}`] ? movingTracks(doc.getRoot().listAnimations().find((a) => a.getName() === fall)!, prefix).map((track) => `${fall}/${track}`) : []),
    ...(team.bootsDownS?.[`${fall}/${prefix}`] ? ['L', 'R'].map((x) => `${fall}/${prefix}_foot_${x}.rotation`) : []),
  ])), team.clips.flatMap(([fall, corpse]) => [
    // A lent fall moves all of him, to the end; what stays where it is, is keyed against the man it hangs on.
    ...team.figures.filter(({ prefix }) => team.like?.[`${fall}/${prefix}`]).flatMap(({ prefix }) => lentTracks(doc.getRoot().listAnimations().find((a) => a.getName() === fall)!, prefix, team.stays?.[fall])),
    ...(team.stays?.[fall] ?? []).flatMap((bone) => [`${bone}.translation`, `${bone}.rotation`]),
  ].flatMap((track) => [`${fall}/${track}`, `${corpse}/${track}`]))));
}

export function restTeam(doc: Document, id: string, lenders?: ReadonlyMap<string, Document>): RestedFigure[] {
  const team = REST_TEAMS[id];
  if (!team) throw new Error(`death rest: ${id} is not one of ${Object.keys(REST_TEAMS).join(', ')}`);
  const scene = doc.getRoot().listScenes()[0];
  const extras = scene.getExtras() as Record<string, unknown>;
  if (extras.rl_rest !== undefined) throw new Error(`death rest: ${id} is already through this pass (extras.rl_rest)`);
  if (team.kit && !doc.getRoot().listNodes().some((n) => n.getName().startsWith('kit_') && n.getMesh())) {
    throw new Error(`death rest: ${id} has no kit on it; run kit:meshes -- --teams first`);
  }
  // The kit in the file was fitted to the body as it was (`rl_kit_base`), so the pass writes down both bodies: the one it was
  // given and the one it leaves. `infantry-kit-shipped.test.ts` holds the first to the kit's source and the second to the file.
  const fittedTo = baseHash(doc);
  if (team.seamScraps > 0) cutSeamScraps(doc, team.figures.map((f) => f.prefix), team.seamScraps);
  if (team.looseBits) settleLooseBits(doc, team.figures.map((f) => f.prefix), team.looseBits);
  const cloth = team.cloth ? { cloth: addCloth(doc, team.figures.map((f) => f.prefix)) } : {};
  const fronts = team.fronts ? { fronts: addFronts(doc, team.figures.map((f) => f.prefix), team.fronts, team.clips.flat()) } : {};
  const wornBack = team.wornBack ? { wornBack: { [`${team.wornBack.prefix}_${team.wornBack.bone}`]: addWornBack(doc, team.wornBack, team.clips.flat()) } } : {};
  const shreds = team.shreds ? { shreds: addShreds(doc, team.figures.map((f) => f.prefix), team.shreds, team.clips.flat()) } : {};
  const left = baseHash(doc);
  const seam = { ...(team.seamScraps > 0 && { seamScraps: team.seamScraps }), ...(team.looseBits && { looseBits: team.looseBits }), ...(team.kit && left !== fittedTo && { body: { before: fittedTo, after: left } }) };
  const rested = restDeaths(doc, team, lenders);
  scene.setExtras({
    ...extras,
    rl_rest: { version: REST_VERSION, ...seam, ...cloth, ...fronts, ...wornBack, ...shreds, letGoS: Object.fromEntries(rested.map((r) => [`${r.clip}/${r.prefix}`, Math.round(r.releaseS * 1e4) / 1e4])) },
  });
  return rested;
}

const raw = (a: Accessor | null | undefined): string => {
  if (!a) return 'none';
  const arr = a.getArray()!;
  return `${a.getType()} ${a.getComponentType()} ${a.getNormalized()} ${Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString('base64')}`;
};

/** Everything a file holds, by name, but the marker and the tracks in `free`: a map from what it is to its bytes. */
function contents(doc: Document, free: ReadonlySet<string>): Map<string, string> {
  const root = doc.getRoot();
  const out = new Map<string, string>();
  const put = (k: string, v: string): void => {
    if (out.has(k)) throw new Error(`death rest: two of ${k}`);
    out.set(k, v);
  };
  root.listNodes().forEach((n, i) => put(`node ${i} ${n.getName()}`, JSON.stringify([n.getTranslation(), n.getRotation(), n.getScale(), n.getParentNode()?.getName(), n.getMesh()?.getName(), n.getSkin() ? root.listSkins().indexOf(n.getSkin()!) : -1, n.getExtras()])));
  root.listMeshes().forEach((m) => {
    put(`mesh ${m.getName()} extras`, JSON.stringify(m.getExtras()));
    m.listPrimitives().forEach((p, i) => {
      put(`mesh ${m.getName()} ${i} indices`, raw(p.getIndices()));
      put(`mesh ${m.getName()} ${i} material`, String(p.getMaterial()?.getName()));
      for (const s of p.listSemantics()) put(`mesh ${m.getName()} ${i} ${s}`, raw(p.getAttribute(s)));
    });
  });
  root.listSkins().forEach((s, i) => put(`skin ${i}`, `${s.listJoints().map((j) => j.getName()).join()} ${raw(s.getInverseBindMatrices())}`));
  root.listTextures().forEach((t, i) => put(`image ${i}`, Buffer.from(t.getImage() ?? new Uint8Array()).toString('base64')));
  root.listMaterials().forEach((m, i) => put(`material ${i}`, JSON.stringify([m.getName(), m.getBaseColorFactor(), m.getMetallicFactor(), m.getRoughnessFactor(), m.getAlphaMode(), m.getDoubleSided(), root.listTextures().indexOf(m.getBaseColorTexture()!), m.getExtras()])));
  put('scene extras', JSON.stringify(Object.entries(root.listScenes()[0].getExtras()).filter(([k]) => k !== 'rl_rest')));
  for (const a of root.listAnimations()) {
    put(`clip ${a.getName()}`, String(a.listChannels().length));
    for (const c of a.listChannels()) {
      const key = `${a.getName()}/${c.getTargetNode()?.getName()}.${c.getTargetPath()}`;
      const s = c.getSampler();
      put(`track ${key}`, free.has(key) ? 'free' : `${s?.getInterpolation()} ${raw(s?.getInput())} ${raw(s?.getOutput())}`);
    }
  }
  return out;
}

/** Every difference between two files outside the tracks in `free` (empty: the proof holds). */
export function restProof(before: Document, after: Document, free: ReadonlySet<string>): string[] {
  const a = contents(before, free);
  const b = contents(after, free);
  const out: string[] = [];
  for (const [k, v] of a) if (b.get(k) !== v) out.push(b.has(k) ? `${k}: changed` : `${k}: gone`);
  for (const k of b.keys()) if (!a.has(k)) out.push(`${k}: new`);
  return out;
}

/** A bone of its own for his headcloth or for what he wears in front or on his back changes nothing in a living man: every vertex of every clip the pass may not write stands where it stood. */
export function clothFaults(before: Document, after: Document, team: RestTeam): string[] {
  const men = team.figures.map((f) => f.prefix);
  const [a, b] = [before, after].map((doc) => { const rig = new Rig(doc); return { rig, mesh: new PosedMesh(rig, men), anims: doc.getRoot().listAnimations() }; });
  const dead = new Set(team.clips.flat());
  const out: string[] = [];
  for (const anim of a.anims) {
    const clip = anim.getName();
    if (dead.has(clip)) continue;
    const [ta, tb] = [tracksOf(anim), tracksOf(b.anims.find((x) => x.getName() === clip)!)];
    const [t0, t1] = clipRange(ta);
    let worst = 0;
    for (let i = 0; i <= 8; i++) {
      const t = t0 + ((t1 - t0) * i) / 8;
      const [pa, pb] = [a.mesh.positions(a.rig.sample(ta, t)), b.mesh.positions(b.rig.sample(tb, t))];
      for (let k = 0; k < pa.length; k++) worst = Math.max(worst, Math.abs(pa[k] - pb[k]));
    }
    if (!(worst < 1e-6)) out.push(`${clip}: a vertex moved ${(worst * 1000).toFixed(3)} mm with the new bone`);
  }
  return out;
}

/** The loose bits' own proof, written without `settleLooseBits`: every face the men lost is the last of the rifles' to its bytes, stiff on the
 *  weapon bone of the man who lost it, or one of the `off`; and nothing else of the men went. */
export function bitFaults(before: Document, after: Document, bits: LooseBits): string[] {
  const prims = (doc: Document, gun: boolean): Primitive[] =>
    doc.getRoot().listNodes().filter((n) => n.getMesh() && n.getSkin() && !n.getName().startsWith('kit_') && (n.getName() === 'weapon') === gun).flatMap((n) => n.getMesh()!.listPrimitives());
  const joints = before.getRoot().listSkins()[0].listJoints().map((j) => j.getName());
  const faces = (p: Primitive): { look: string; joint: string }[] => Array.from({ length: p.getIndices()!.getCount() / 3 }, (_, t) => {
    const v = [0, 1, 2].map((k) => p.getIndices()!.getScalar(t * 3 + k));
    const [jo, we] = ['JOINTS_0', 'WEIGHTS_0'].map((s) => p.getAttribute(s)!);
    const rides = v.map((x) => we.getElement(x, []).map((w, k) => (w > 0 ? `${joints[jo.getElement(x, [])[k]]} ${w}` : '')).filter(Boolean).join('+'));
    return { look: v.map((x) => ['POSITION', 'NORMAL', 'TEXCOORD_0'].map((s) => p.getAttribute(s)!.getElement(x, []).join()).join(' ')).join(' | '), joint: [...new Set(rides)].join(' / ') };
  });
  const out: string[] = [];
  const lost = new Map<string, string[]>();
  const now = prims(after, false);
  let gone = 0;
  for (const [i, p] of prims(before, false).entries()) {
    const n = (p.getIndices()!.getCount() - now[i].getIndices()!.getCount()) / 3;
    gone += n;
    if (n === 0) continue;
    out.push(...dropFaults(p, now[i], n));
    const left = new Set(faces(now[i]).map((f) => f.look));
    for (const f of faces(p)) if (!left.has(f.look)) lost.set(f.look, [...(lost.get(f.look) ?? []), f.joint.replace(/_(spine|pelvis|shreds)[ +].*$/, '')]);
  }
  const go = bits.toRifle + (bits.off ?? 0);
  if (gone !== go) out.push(`${gone} faces are gone from the men, not ${go}`);
  for (const f of faces(prims(after, true)[0]).slice(-bits.toRifle)) {
    const man = lost.get(f.look)?.shift();
    if (man === undefined) out.push('a face came to the rifles that no man lost');
    else if (f.joint !== `${man}_weapon 1`) out.push(`a face of ${man}'s rifle rides ${f.joint}`);
  }
  return out;
}

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const atRev = (rev: string, rel: string): Uint8Array => new Uint8Array(execFileSync('git', ['show', `${rev}:${rel}`], { cwd: REPO, maxBuffer: 1 << 28 }));

/** The files its men borrow a fall from, as `<team>@<revision>`. */
async function lendersOf(id: string): Promise<Map<string, Document>> {
  const out = new Map<string, Document>();
  for (const { team, rev } of Object.values(REST_TEAMS[id]?.like ?? {})) out.set(`${team}@${rev}`, await REST_IO().readBinary(atRev(rev, `art/meshes/${team}.glb`)));
  return out;
}

/** Runs the pass on `original` (the file's own bytes, or an older revision's) and writes `file`. */
export async function restFile(file: string, id: string, original: Uint8Array = new Uint8Array(readFileSync(file))): Promise<RestedFigure[]> {
  const io = REST_IO();
  const doc = await io.readBinary(original);
  const rested = restTeam(doc, id, await lendersOf(id));
  const written = await io.writeBinary(doc);
  const before = await io.readBinary(original);
  const after = await io.readBinary(written);
  // The changes to a mesh or a skeleton the pass makes are proved on their own, then made again on the original, so that every
  // other byte is still compared.
  const team = REST_TEAMS[id];
  const faults = team.seamScraps > 0 ? cutFaults(before, after, team.seamScraps, team.looseBits?.toRifle) : [];
  if (team.seamScraps > 0) cutSeamScraps(before, team.figures.map((f) => f.prefix), team.seamScraps);
  if (team.looseBits) {
    faults.push(...bitFaults(before, after, team.looseBits));
    settleLooseBits(before, team.figures.map((f) => f.prefix), team.looseBits);
  }
  if (team.cloth || team.fronts || team.wornBack || team.shreds) faults.push(...clothFaults(before, after, team));
  if (team.cloth) addCloth(before, team.figures.map((f) => f.prefix));
  if (team.fronts) addFronts(before, team.figures.map((f) => f.prefix), team.fronts, team.clips.flat());
  if (team.wornBack) addWornBack(before, team.wornBack, team.clips.flat());
  if (team.shreds) addShreds(before, team.figures.map((f) => f.prefix), team.shreds, team.clips.flat());
  faults.push(...restProof(before, after, restTracks(team, before)));
  if (faults.length > 0) throw new Error(`death rest: ${id} failed its byte proof:\n  ${faults.slice(0, 20).join('\n  ')}`);
  writeFileSync(file, written);
  return rested;
}

async function main(): Promise<void> {
  const ids = process.argv.slice(2).filter((a) => a.startsWith('--id=')).map((a) => a.slice(5));
  const from = process.argv.find((a) => a.startsWith('--from='))?.slice(7);
  if (ids.length === 0) throw new Error(`usage: rest:meshes -- --id=<${Object.keys(REST_TEAMS).join('|')}> [--from=<rev>]`);
  for (const id of ids) {
    const rel = `art/meshes/${id}.glb`;
    const old = from === undefined ? undefined : atRev(from, rel);
    for (const r of await restFile(path.join(REPO, rel), id, old)) {
      console.log(
        `${id} ${r.clip} ${r.prefix}: lets go at ${r.releaseS.toFixed(2)} s, still at ${r.landS.toFixed(2)} s, ${r.slideM.toFixed(2)} m away; rifle top ${r.topMm.toFixed(0)} mm, ` +
          `${r.handGapMm.toFixed(0)} mm from his hand, ${r.otherGapMm.toFixed(0)} from another man's, jolt ${r.joltMs.toFixed(1)} m/s ${r.joltDegS.toFixed(0)} deg/s, open side ${(r.openShare * 100).toFixed(0)}%, slides ${(r.flatSlideM * 1000).toFixed(0)} mm once flat, tilt ${r.tiltDeg.toFixed(1)} deg; the man ${r.liftEndMm.toFixed(1)} mm at rest, ${r.liftMaxMm.toFixed(1)} at most, ${r.floatMaxMm.toFixed(0)} mm clear at most (${r.tried} tried)${r.limbDegs && `; laid down ${r.limbDegs} deg`}${r.pressedMm && `; pressed in ${r.pressedMm} mm`}`
      );
    }
  }
}

if (isMain(import.meta.url, process.argv[1])) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
