/**
 * A figure's place on the ground, moved (`MotionTeam.places`, GH-3133): his living root, his walker's and his corpse's
 * together, in the bind rest and in every key of every clip, so he stands, kneels, walks and falls from the one spot and
 * no transition between clips slides him. Heights and every other bone are untouched.
 *
 * Idempotent: the scene records what has been applied (`extras.rl_places`), and a run applies only the difference, so
 * `--step=places` can run on a file already through the pass, or run twice.
 */
import type { Accessor, Document, Node } from '@gltf-transform/core';

type Places = Readonly<Record<string, readonly [number, number]>>;

export function applyPlaces(doc: Document, id: string, places: Places): string[] {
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
  if (delta.size === 0) return lines;
  for (const [n, [dx, dz]] of delta) {
    const [x, y, z] = n.getTranslation();
    n.setTranslation([x + dx, y, z + dz]);
  }
  // The writer shares one accessor between equal tracks (a corpse root's constant and a living root's), so each moved
  // track takes an accessor of its own, and one no sampler reads any more is dropped.
  const orphans = new Set<Accessor>();
  for (const anim of root.listAnimations()) {
    for (const channel of anim.listChannels()) {
      const d = delta.get(channel.getTargetNode()!);
      if (!d || channel.getTargetPath() !== 'translation') continue;
      const sampler = channel.getSampler()!;
      const out = sampler.getOutput()!;
      const values = Float32Array.from(out.getArray()!);
      for (let i = 0; i < values.length; i += 3) {
        values[i] += d[0];
        values[i + 2] += d[1];
      }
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
  scene.setExtras({ ...((scene.getExtras() ?? {}) as Record<string, unknown>), rl_places: { ...applied, ...places } });
  return lines;
}
