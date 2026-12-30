// GH-3338 on a shipped mission: Deir Amun II's pump house party. With both of its men dead the trigger still fires, but
// the player reads nothing and hears nothing; with one man left, both.
import { describe, expect, it } from 'vitest';
import type { MissionEvent } from '@lions/sim';
import { missionWorld } from './mission-harness';

const MISSION = 'deir_amun_2_foothold';
const TRIGGER = 'the_yard_party_falls_back_up_the_lane';

/** Kills enemies, the yard party's `yardDead` men among them, until the 40% casualties the trigger waits on. */
function play(yardDead: number): { events: MissionEvent[]; text: string; yard: number } {
  const w = missionWorld(MISSION, {});
  const trigger = (w.mission.triggers ?? []).find((t) => t.id === TRIGGER);
  if (!trigger) throw new Error('the trigger is gone');
  const groups = (w.runtime as unknown as { groups: Map<string, number[]> }).groups;
  const yard = groups.get('yard') ?? [];
  const enemies = [...Array(w.sim.entityCount).keys()].filter((i) => w.sim.state.side[i] === 1);
  const need = Math.ceil((enemies.length * (trigger.on.value ?? 0)) / 100);
  const dead = [...yard.slice(0, yardDead), ...enemies.filter((i) => !yard.includes(i))].slice(0, need);
  for (const id of dead) w.sim.debugKill(id);
  const events = w.runtime.step(w.sim.tick());
  return { events, text: trigger.say?.text ?? '', yard: yard.length };
}

describe('Deir Amun II: the pump house party falls back (GH-3338)', () => {
  it('with nobody of the party left, no message and no line', () => {
    const { events, text, yard } = play(2);
    expect(yard).toBe(2);
    expect(text).not.toBe('');
    expect(events.filter((e) => e.kind === 'trigger' && e.id === TRIGGER)).toEqual([expect.objectContaining({ nobody: true })]);
    expect(events.filter((e) => e.kind === 'say' && e.text === text)).toEqual([]);
  });

  it('with one man of the party left, the message and the line show', () => {
    const { events, text } = play(1);
    const fired = events.filter((e) => e.kind === 'trigger' && e.id === TRIGGER);
    expect(fired).toHaveLength(1);
    expect(fired[0]).not.toHaveProperty('nobody');
    expect(events.filter((e) => e.kind === 'say' && e.text === text)).toHaveLength(1);
  });
});

// GH-3340: a message that says more than the move is still told. Umm Zeitoun IV's line is the player's clue that an observer on
// the hill calls the tube; the battery is one launcher.
describe('Umm Zeitoun IV: the clue about the observer (GH-3340)', () => {
  const run = (batteryDead: number): { events: MissionEvent[]; text: string } => {
    const w = missionWorld('umm_zeitoun_4_clearance', {});
    const trigger = (w.mission.triggers ?? []).find((t) => t.id === 'the_tube_goes_west');
    if (!trigger?.say) throw new Error('the trigger or its line is gone');
    const battery = (w.runtime as unknown as { groups: Map<string, number[]> }).groups.get('battery') ?? [];
    expect(battery).toHaveLength(1);
    const enemies = [...Array(w.sim.entityCount).keys()].filter((i) => w.sim.state.side[i] === 1);
    const need = Math.ceil((enemies.length * (trigger.on.value ?? 0)) / 100);
    const dead = [...battery.slice(0, batteryDead), ...enemies.filter((i) => !battery.includes(i))].slice(0, need);
    for (const id of dead) w.sim.debugKill(id);
    return { events: w.runtime.step(w.sim.tick()), text: trigger.say.text };
  };
  const heard = (r: { events: MissionEvent[]; text: string }): number => r.events.filter((e) => e.kind === 'say' && e.text === r.text).length;

  it('with the battery gone the clue is heard, and the pull-back is not announced', () => {
    const r = run(1);
    expect(r.events.filter((e) => e.kind === 'trigger' && e.id === 'the_tube_goes_west')).toEqual([expect.objectContaining({ nobody: true })]);
    expect(r.text).toContain('that has been on the hill');
    expect(heard(r)).toBe(1);
  });

  it('with the battery alive the message shows and the line is heard once', () => {
    const r = run(0);
    expect(r.events.filter((e) => e.kind === 'trigger' && e.id === 'the_tube_goes_west')[0]).not.toHaveProperty('nobody');
    expect(heard(r)).toBe(1);
  });
});
