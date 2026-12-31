// GH-3389: `landTonesFor` with a map's written tiles gathered here from the mission and versus files that use it, as
// `tools/content_manifest.mjs` does. The manifest lists them only once a map's own file carries its `land` block, so a
// test that puts the block on a map itself would plant trees where a mission stands its units. For a map the manifest
// does list the two are the same (`land-clumps.test.ts` pins that).
import { readdirSync, readFileSync } from 'node:fs';
import type { ParsedMap } from '@lions/data';
import { missions } from '@lions/data/content';
import { authoredTiles } from '../../../tools/content_manifest.mjs';
import { landTonesFor } from './renderer-options';
import { treeClearMask, withFormedUp } from './tree-clear';

const versus: unknown[] = [];
for (const dir of ['data/versus', 'data/versus/modes']) {
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) versus.push(JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')));
}

export function landTonesWritten(parsed: ParsedMap, quality: Parameters<typeof landTonesFor>[1]): ReturnType<typeof landTonesFor> {
  const tones = landTonesFor(parsed, quality);
  if (tones.treeClear === undefined) return tones;
  const users = [
    ...Object.values(missions).filter((m) => (m as { map?: { file?: string } }).map?.file === parsed.id),
    ...versus.filter((v) => (v as { map?: string }).map === parsed.id),
  ];
  return { ...tones, treeClear: treeClearMask(parsed, withFormedUp(parsed.id, authoredTiles(users))) };
}
