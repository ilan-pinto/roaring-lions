/**
 * A figure's place on the ground, moved (`MotionTeam.places`, GH-3133): his living root, his walker's and his corpse's
 * together, in the bind rest and in every key of every clip, so he stands, kneels, walks and falls from the one spot and
 * no transition between clips slides him. Heights and every other bone are untouched.
 *
 * `corpseAtRest` (GH-3141) also puts a figure's corpse on his living rest spot in every clip, where the rig drew it
 * somewhere else in `down`/`wreck`: a man who lies prone and dies must not slide as he does.
 *
 * Idempotent: the scene records what has been applied (`extras.rl_places`), and a run applies only the difference, so
 * `--step=places` can run on a file already through the pass, or run twice.
 */
import type { Accessor, Document, Node } from '@gltf-transform/core';

type Places = Readonly<Record<string, readonly [number, number]>>;

/** A node's place over the ground, in its rest and in every translation key, by `to`. True if anything moved. */
function rewriteGround(doc: Document, node: Node, to: (x: number, z: number) => readonly [number, number]): boolean {
  const root = doc.getRoot();
  let moved = false;
  const [x, y, z] = node.getTranslation();
  const [nx, nz] = to(x, z);
  if (Math.abs(nx - x) > 1e-6 || Math.abs(nz - z) > 1e-6) {
    node.setTranslation([nx, y, nz]);
    moved = true;
  }
  // The writer shares one accessor between equal tracks (a corpse root's constant and a living root's), so each moved
  // track takes an accessor of its own, and one no sampler reads any more is dropped.
  const orphans = new Set<Accessor>();
  for (const anim of root.listAnimations()) {
    for (const channel of anim.listChannels()) {
      if (channel.getTargetNode() !== node || channel.getTargetPath() !== 'translation') continue;
      const sampler = channel.getSampler()!;
      const out = sampler.getOutput()!;
      const values = Float32Array.from(out.getArray()!);
      let changed = false;
      for (let i = 0; i < values.length; i += 3) {
        const [kx, kz] = to(values[i], values[i + 2]);
        if (Math.abs(kx - values[i]) > 1e-6 || Math.abs(kz - values[i + 2]) > 1e-6) changed = true;
        values[i] = kx;
        values[i + 2] = kz;
      }
      if (!changed) continue;
      moved = true;
      // A sampler two channels read would be moved twice, or move another node with it.
      const own = anim.listChannels().filter((c) => c.getSampler() === sampler).length === 1;
      const target = own ? sampler : doc.createAnimationSampler().setInput(sampler.getInput()).setInterpolation(sampler.getInterpolation());
      if (!own) {
        anim.addSampler(target);
        channel.setSampler(target);
      }
      target.setOutput(doc.createAccessor().setType('VEC3').setArray(values).setBuffer(out.getBuffer()));
      orphans.add(out);
    }
  }
  for (const acc of orphans) if (acc.listParents().every((p) => p === root)) acc.dispose();
  return moved;
}

export function applyPlaces(doc: Document, id: string, places: Places, corpseAtRest = false): string[] {
  const root = doc.getRoot();
  const scene = root.listScenes()[0];
  const extras = (scene.getExtras() ?? {}) as Record<string, unknown>;
  const applied = (extras.rl_places ?? {}) as Places;
  const lines: string[] = [];
  const delta = new Map<Node, readonly [number, number]>();
  for (const [prefix, [x, z]] of Object.entries(places)) {
    const [ax, az] = applied[prefix] ?? [0, 0];
    const roots = [`${prefix}_root`, `${prefix}w_root`, `${prefix}_death_root`];
    const found = root.listNodes().filter((n) => roots.includes(n.getName()));
    if (!found.some((n) => n.getName() === `${prefix}_root`)) throw new Error(`${id}: places names ${prefix}, which has no ${prefix}_root`);
    if (x === ax && z === az) continue;
    for (const n of found) delta.set(n, [x - ax, z - az]);
    lines.push(`places: ${prefix} moved ${(x - ax).toFixed(3)} forward, ${(z - az).toFixed(3)} right (${found.map((n) => n.getName()).join(', ')})`);
  }
  for (const [n, [dx, dz]] of delta) rewriteGround(doc, n, (x, z) => [x + dx, z + dz]);
  if (corpseAtRest) {
    for (const prefix of Object.keys(places)) {
      const named = (name: string): Node | undefined => root.listNodes().find((n) => n.getName() === name);
      const living = named(`${prefix}_root`)!;
      const corpse = named(`${prefix}_death_root`);
      if (!corpse) throw new Error(`${id}: corpseAtRest names ${prefix}, which has no ${prefix}_death_root`);
      const [lx, , lz] = living.getTranslation();
      if (rewriteGround(doc, corpse, () => [lx, lz])) lines.push(`places: ${prefix}'s corpse put on his own spot in every clip`);
    }
  }
  if (delta.size === 0) return lines;
  scene.setExtras({ ...((scene.getExtras() ?? {}) as Record<string, unknown>), rl_places: { ...applied, ...places } });
  return lines;
}
