/**
 * A team that fires from the knee (GH-1847; the lead, 30 Nov 2026, on the Spike team in game: "the soldier should
 * kneel when shooting"). The sim already makes such a man halt and kneel before he fires (`stepBrace`: a bracer's
 * `fire` event always comes with BRACE_KNEELING), and the renderer then shows `kneel`; but where the renderer has the
 * clip name and no kneel depth (a frame before the drop resolves, a tool that plays `fire` by name), `fire` drew him
 * standing. Here `fire` BECOMES the finished kneel, channel for channel: the gunner aimed on his knee, the spotter on
 * his with the glasses up. Runs after every step that writes `kneel` (the kneel, the pinned clip, the spotter).
 * `moveFire` (firing on the move, which a bracer never does: he halts first) stays the standing one.
 */
import type { Document } from '@gltf-transform/core';

export function applyFireKneels(doc: Document, id: string): string[] {
  const root = doc.getRoot();
  const anims = root.listAnimations();
  const kneel = anims.find((a) => a.getName() === 'kneel');
  const fire = anims.find((a) => a.getName() === 'fire');
  if (!kneel || !fire) throw new Error(`${id}: fireKneels needs both a kneel and a fire clip`);
  const dropped = fire.listChannels().length;
  for (const c of fire.listChannels()) {
    const s = c.getSampler();
    c.dispose();
    if (s) {
      const io = [s.getInput(), s.getOutput()];
      s.dispose();
      for (const a of io) if (a && a.listParents().every((p) => p === root)) a.dispose();
    }
  }
  const buffer = root.listBuffers()[0];
  let copied = 0;
  for (const c of kneel.listChannels()) {
    const s = c.getSampler();
    const node = c.getTargetNode();
    const path = c.getTargetPath();
    const input = s?.getInput();
    const output = s?.getOutput();
    if (!s || !node || !path || !input || !output) continue;
    const inCopy = doc.createAccessor().setType(input.getType()).setArray(input.getArray()!.slice()).setBuffer(buffer);
    const outCopy = doc.createAccessor().setType(output.getType()).setArray(output.getArray()!.slice()).setBuffer(buffer);
    const sampler = doc.createAnimationSampler().setInput(inCopy).setOutput(outCopy).setInterpolation(s.getInterpolation());
    fire.addSampler(sampler).addChannel(doc.createAnimationChannel().setTargetNode(node).setTargetPath(path).setSampler(sampler));
    copied++;
  }
  return [`fire kneels ${id}: fire's ${dropped} channels replaced by the kneel's ${copied}`];
}
