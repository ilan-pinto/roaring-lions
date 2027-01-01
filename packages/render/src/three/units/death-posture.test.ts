/** GH-3095 part 4: a crew's death follows whether its weapon was set up, and only where its file says so. */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClipName } from '../../sheet';
import { deathPickFor, droppedBonesOf, parseDeathPostureExtras, standingBonesOf } from './death-posture';

const MAIN = { fall: 'fall', wreck: 'wreck' };
const ALT = { fall: 'fallAlt', wreck: 'wreckAlt' };
const ALL = new Set<ClipName>(['fall', 'wreck', 'fallAlt', 'wreckAlt', 'kneel']);
/** What ids 1 to 8 picked before this field existed. */
const ID_PICKS = ['wreck', 'wreckAlt', 'wreck', 'wreckAlt', 'wreck', 'wreckAlt', 'wreck', 'wreckAlt'];
const FIELD = { deployed: ['fall', 'wreck'], carried: ['fallAlt', 'wreckAlt'], standing: ['at_fire_spike'] };

function rig(): THREE.Object3D {
  const root = new THREE.Group();
  const spike = new THREE.Bone();
  spike.name = 'at_fire_spike';
  const plain = new THREE.Group();
  plain.name = 'not_a_bone';
  return root.add(spike, plain);
}

afterEach(() => void vi.restoreAllMocks());

describe('the death a crew plays', () => {
  it('is the set-up one from half way down, the carried one below it, whatever the entity id', () => {
    const says = parseDeathPostureExtras(FIELD, ALL, rig(), 'x.glb');
    for (const id of [1, 2, 3, 4, 5, 6, 7, 8]) {
      expect(deathPickFor(id, ALL, says, 1)).toEqual(MAIN);
      expect(deathPickFor(id, ALL, says, 0.5)).toEqual(MAIN);
      expect(deathPickFor(id, ALL, says, 0.49)).toEqual(ALT);
      expect(deathPickFor(id, ALL, says, 0)).toEqual(ALT);
    }
  });

  it('is the pick by id, as before, for a file that says nothing and for a death nobody saw', () => {
    const says = parseDeathPostureExtras(FIELD, ALL, rig(), 'x.glb');
    [1, 2, 3, 4, 5, 6, 7, 8].forEach((id, i) => {
      for (const depth of [0, 1, null]) expect(deathPickFor(id, ALL, undefined, depth).wreck).toBe(ID_PICKS[i]);
      expect(deathPickFor(id, ALL, says, null).wreck).toBe(ID_PICKS[i]);
    });
  });

  it('falls back to the pick by id for the posture a file leaves out', () => {
    const says = parseDeathPostureExtras({ carried: ['fallAlt', 'wreckAlt'] }, ALL, rig(), 'x.glb');
    expect(says).toEqual({ carried: ALT, standing: [] });
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((id) => deathPickFor(id, ALL, says, 1).wreck)).toEqual(ID_PICKS);
  });
});

describe('the bones that stay standing', () => {
  const set = { fall: 'fall', wreck: 'wreck' } as const;
  const carried = { fall: 'fallAlt', wreck: 'wreckAlt' } as const;
  it('stay for every death but the carried one', () => {
    expect(standingBonesOf({ deployed: set, carried, standing: ['at_fire_spike'] }, set)).toEqual(['at_fire_spike']);
    expect(standingBonesOf({ deployed: set, carried, standing: ['at_fire_spike'] }, carried)).toEqual([]);
    expect(standingBonesOf({ standing: ['at_fire_spike'] }, carried)).toEqual(['at_fire_spike']);
    expect(standingBonesOf(undefined, set)).toEqual([]);
  });

  it('drop from the man\'s hands in the carried one, and in no other', () => {
    expect(droppedBonesOf({ deployed: set, carried, standing: ['at_fire_spike'] }, carried)).toEqual(['at_fire_spike']);
    expect(droppedBonesOf({ deployed: set, carried, standing: ['at_fire_spike'] }, set)).toEqual([]);
    expect(droppedBonesOf({ standing: ['at_fire_spike'] }, carried), 'nothing says which death is the carried one').toEqual([]);
    expect(droppedBonesOf(undefined, carried)).toEqual([]);
  });
});

describe('rl_death_by_posture, read off a file', () => {
  it('is taken whole when the file has the clips and the bone', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(parseDeathPostureExtras(FIELD, ALL, rig(), 'x.glb')).toEqual({ deployed: MAIN, carried: ALT, standing: ['at_fire_spike'] });
    expect(parseDeathPostureExtras(undefined, ALL, rig(), 'x.glb')).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it('standing bones with no carried death are kept, with a warning: a crew killed on the move would leave them in the air', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(parseDeathPostureExtras({ deployed: ['fall', 'wreck'], standing: ['at_fire_spike'] }, ALL, rig(), 'x.glb')?.standing).toEqual(['at_fire_spike']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('hanging');
    parseDeathPostureExtras({ standing: ['at_fire_spike'] }, new Set<ClipName>(['fall', 'wreck']), rig(), 'never kneels.glb');
    expect(warn, 'a crew that never kneels is always set up').toHaveBeenCalledTimes(1);
    parseDeathPostureExtras({ carried: ['fallAlt', 'wreckAlt'], standing: ['at_fire_spike'] }, ALL, rig(), 'x.glb');
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[1][0])).toContain('no "deployed" pair');
    parseDeathPostureExtras({ ...FIELD, carried: ['fall', 'wreck'] }, ALL, rig(), 'x.glb');
    expect(warn).toHaveBeenCalledTimes(3);
    expect(String(warn.mock.calls[2][0])).toContain('the same pair');
  });

  it.each([
    ['a string', 'fall', ALL],
    ['a list', [], ALL],
    ['a fall with the other wreck', { deployed: ['fall', 'wreckAlt'] }, ALL],
    ['one clip', { deployed: ['fall'] }, ALL],
    ['clips the file has not got', { carried: ['fallAlt', 'wreckAlt'] }, new Set<ClipName>(['fall', 'wreck', 'kneel'])],
    ['a fall the file has not got', { carried: ['fallAlt', 'wreckAlt'] }, new Set<ClipName>(['wreckAlt', 'kneel'])],
    ['a wreck the file has not got', { carried: ['fallAlt', 'wreckAlt'] }, new Set<ClipName>(['fall', 'wreck', 'fallAlt', 'kneel'])],
    ['a pair in a file that never kneels', { deployed: ['fall', 'wreck'] }, new Set<ClipName>(['fall', 'wreck'])],
    ['a bone the file has not got', { standing: ['tripod'] }, ALL],
    ['a node that is no bone', { standing: ['not_a_bone'] }, ALL],
    ['one name, not a list, for no bone', { standing: 'tripod' }, ALL],
  ])('drops %s, and names the file', (_what, raw, clips) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(parseDeathPostureExtras(raw, clips, rig(), 'x.glb')).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('x.glb');
  });
});

describe('the shipped files', () => {
  it('none says it yet: every team keeps the pick by id', () => {
    const dir = fileURLToPath(new URL('../../../../../art/meshes/', import.meta.url));
    const files = readdirSync(dir).filter((f) => f.endsWith('.glb'));
    expect(files.length).toBeGreaterThan(20);
    const say = files.filter((f) => {
      const b = readFileSync(dir + f);
      const j = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8')) as { scenes: { extras?: object }[] };
      return j.scenes.some((s) => s.extras !== undefined && 'rl_death_by_posture' in s.extras);
    });
    expect(say).toEqual([]);
  });
});
