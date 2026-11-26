// GH-1846: no shipped figure's walk drives its left forearm behind its upper arm (`meshes/elbow-gate.ts`). Tree-wide over
// `art/meshes/*.glb`, every file that has a `<prefix>_forearm_L`, in `move` and `moveFire`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { describe, expect, it } from 'vitest';
import { BEHIND_TOLERANCE_DEG, readElbows, type ElbowReading } from './meshes/elbow-gate';

const MESHES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../art/meshes');

/** Named exemptions, each with the reason and the issue that removes it. A demotion assertion below fails the moment an
 *  exempt team stops reading behind: then delete its line. */
const EXEMPT: Readonly<Record<string, string>> = {
  // RL Old Mac rebuilds at_team with the corrected rig.py under GH-1847 (its Spike source is gone; GH-1706 too).
  at_team: 'GH-1847',
};

const files = fs
  .readdirSync(MESHES)
  .filter((f) => f.endsWith('.glb'))
  .sort();

describe('the free elbow never bends behind the upper arm in a walk (GH-1846)', async () => {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const readings = new Map<string, ElbowReading[]>();
  for (const f of files) {
    const doc = await io.read(path.join(MESHES, f));
    if (!doc.getRoot().listNodes().some((n) => n.getName().endsWith('_forearm_L'))) continue;
    readings.set(f.replace(/\.glb$/, ''), readElbows(doc));
  }

  it('reads the walking teams at all (a vacuous sweep would pass everything)', () => {
    expect(readings.size).toBeGreaterThanOrEqual(19);
    for (const team of ['charge_squad', 'sniper_team', 'inf_squad', 'mortar_crew']) expect(readings.has(team), team).toBe(true);
  });

  it(`no figure outside the exemptions sits more than ${BEHIND_TOLERANCE_DEG} deg behind its upper arm and its rest`, () => {
    const bad = [...readings]
      .filter(([team]) => EXEMPT[team] === undefined)
      .flatMap(([team, rs]) =>
        rs.filter((r) => r.behind).map((r) => `${team} ${r.prefix}/${r.clip}: ${r.minDeg.toFixed(1)} deg (${r.minVsRestDeg.toFixed(1)} vs its rest)`)
      );
    expect(bad).toEqual([]);
  });

  it('each exemption still needs itself (delete it when this fails)', () => {
    for (const [team, issue] of Object.entries(EXEMPT)) {
      const rs = readings.get(team) ?? [];
      expect(rs.some((r) => r.behind), `${team} (${issue}) no longer bends behind: delete its exemption`).toBe(true);
    }
  });
});
