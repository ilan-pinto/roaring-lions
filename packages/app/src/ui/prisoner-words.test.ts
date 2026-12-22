import { describe, expect, it } from 'vitest';
import type { MissionEvent, SimEvent } from '@lions/sim';
import { alertsForTick, initAlertState, type AlertWorld } from './alerts';
import { newMissionLog } from '../mission-log';
import { afterAction, type AfterActionInputs } from './after-action';
import { livingHostiles, prisonersTaken } from './withdrew';
import { alertNotice } from './mission-notice';
import { reasonLabel } from './conduct-invoice';
import { t } from '../i18n/t';

// GH-18 B3a (GH-2815, design GH-2794 sections 8.2 and 8.3). Entities 0-9 are ours, 10-29 the enemy's, 30+ civilians.
const world: AlertWorld = {
  posOf: (e) => (e < 0 ? null : { x: e + 0.5, y: 10.5 }),
  sideOf: (e) => (e < 10 ? 0 : e < 30 ? 1 : 2),
  typeOf: (e) => (e === 12 ? 'rpg_team' : 'militia_cell'),
  unitName: (id) => (id === 'rpg_team' ? 'RPG Team' : 'Militia Cell'),
  objectiveAt: () => null,
  placeOf: (x) => (x < 15 ? 'here' : 'e'),
  lossTier: () => 'important',
  waves: [],
  objectiveDone: () => false,
  markerAt: () => null,
  arrivedAt: () => null,
  reinforcement: () => null,
  viewer: 0,
  zoneAt: () => null,
  zoneHolder: () => -1,
  supplyCutAt: () => null,
  supplyCut: () => null,
};
const gaveUp = (entity: number): SimEvent => ({ kind: 'surrendered', tick: 0, entity, by: 1 });
const gain = (reason: string): MissionEvent => ({ kind: 'roeGain', tick: 0, gain: 2, reason, score: 87 }) as MissionEvent;

describe('the feed: an enemy gives up', () => {
  it('says so once, by the enemy type, quietly, and points the jump key nowhere', () => {
    const { alerts } = alertsForTick(initAlertState(), [gaveUp(11)], [], world, 40);
    expect(alerts).toEqual([
      {
        kind: 'surrendered',
        tier: 'minor',
        tone: 'good',
        line: { key: 'alert.surrendered', params: { unit: 'Militia Cell', more: 0 }, tone: 'good', place: ['here'] },
        cue: null,
        at: null,
        marks: [],
        count: 1,
      },
    ]);
  });

  it('groups one tick into one line: the first by type, the rest counted, every place', () => {
    const { alerts } = alertsForTick(initAlertState(), [gaveUp(12), gaveUp(11), gaveUp(20)], [], world, 40);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].count).toBe(3);
    expect(alerts[0].line).toMatchObject({ params: { unit: 'RPG Team', more: 2 }, place: ['here', 'e'] });
  });

  it('is the news of the side that took him: nothing for our own, a civilian, or the seat that lost him', () => {
    expect(alertsForTick(initAlertState(), [gaveUp(3), gaveUp(31)], [], world, 40).alerts).toEqual([]);
    expect(alertsForTick(initAlertState(), [gaveUp(11)], [], { ...world, viewer: 1 }, 40).alerts).toEqual([]);
  });

  it('the Conduct gain is the prisoner line for the sim reason exactly, and the other reasons keep theirs', () => {
    const key = (reason: string): string | undefined => alertsForTick(initAlertState(), [], [gain(reason)], world, 40).alerts[0].line?.key;
    expect(key('prisoner taken')).toBe('alert.conductGain.prisoner');
    expect(key('enemy wounded rescued')).toBe('alert.conductGain.enemy');
    expect(key('prisoners taken')).toBe('alert.conductGain.other');
  });
});

// Slots: ours; an enemy still fighting; a prisoner on the field; a prisoner sent to the rear; a prisoner since killed;
// an enemy killed fighting; a civilian.
const STATE = {
  side: [0, 1, 1, 1, 1, 1, 2],
  alive: [1, 1, 1, 0, 0, 0, 1],
  prisoner: [0, 0, 1, 0, 1, 0, 0],
  rearSent: [0, 0, 0, 1, 0, 0, 0],
};

const input = (prisoners: number): AfterActionInputs => ({
  result: 'defeat',
  stars: 0,
  roe: 80,
  roeFloor: 60,
  ticks: 100,
  objectives: [],
  log: newMissionLog(),
  invoice: [],
  promotions: [],
  replacements: [],
  unlocks: [],
  typeName: (id) => id,
  prisoners,
}) as AfterActionInputs;

describe('the debrief counts', () => {
  it('prisoners taken are the campaign record: on the field, sent to the rear, and one killed after he gave up', () => {
    expect(prisonersTaken(STATE, 7)).toBe(3);
    expect(prisonersTaken(STATE, 3)).toBe(1); // bounded by the count it is given
    expect(prisonersTaken(STATE, 7, 1)).toBe(0); // never the seat's own men
  });

  it('a prisoner on the field did not withdraw', () => {
    expect(livingHostiles(STATE, 7)).toBe(1);
  });

  it('is a thing done well, win or lose, and says nothing when there were none', () => {
    const marks = (n: number): string[] => afterAction(input(n)).well.map((w) => w.mark);
    expect(marks(3)).toEqual(['80', '3']);
    expect(marks(0)).toEqual(['80']);
  });
});

// The copy, word for word from design section 8.3 (the lead's question 8).
describe('the words', () => {
  const said = (sim: SimEvent[], mission: MissionEvent[] = []): string =>
    alertNotice(alertsForTick(initAlertState(), sim, mission, world, 40).alerts[0].line as never)[0];

  it('the feed', () => {
    expect(said([gaveUp(20)])).toBe('<b>surrendered</b> — Militia Cell · east');
    expect(said([gaveUp(12), gaveUp(13), gaveUp(14)])).toBe('<b>surrendered</b> — RPG Team and 2 more · in view');
    expect(said([], [gain('prisoner taken')])).toBe('<b>Prisoner taken +2</b> · Conduct 87');
  });

  it('the invoice, the card and the debrief', () => {
    expect(reasonLabel('prisoner killed', { zone: () => null, structure: () => null })).toBe('Prisoner killed');
    expect(t('unit.state.prisoner')).toBe('Prisoner');
    expect(t('unit.state.prisoner.tip')).toBe('Gave up when your men reached them with their fire held. Out of the fight. Shooting one costs Conduct.');
    expect(afterAction(input(1)).well[1].text).toBe('1 prisoner taken');
    expect(afterAction(input(3)).well[1].text).toBe('3 prisoners taken');
  });
});
