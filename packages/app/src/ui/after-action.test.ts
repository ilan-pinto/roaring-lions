import { describe, expect, it } from 'vitest';
import { newMissionLog, type MissionLog } from '../mission-log';
import { afterAction, promotionsBetween, type AfterActionInputs } from './after-action';

const NAMES: Record<string, string> = { inf_squad: 'Rifle Squad', jeep_shoded: 'Shoded Jeep', at_team: 'Spike AT Team' };

function log(): MissionLog {
  const l = newMissionLog();
  l.objectives.push({ tick: 5040, id: 'raze', status: 'complete' }, { tick: 10080, id: 'hold', status: 'complete' });
  l.losses.push(
    { tick: 6800, entity: 7, type: 'inf_squad', name: 'Barzel', x: 33, y: 24 },
    { tick: 2600, entity: 9, type: 'jeep_shoded', x: 27, y: 42 }
  );
  l.deductions.push({ tick: 2400, reason: 'fire into protected structure (hall_block)', penalty: 5, x: 23, y: 29 }, { tick: 3000, reason: 'civilian casualties', penalty: 3 });
  l.kills = 31;
  return l;
}

/** Wadi Halam V, won on two stars. */
function wh5(over: Partial<AfterActionInputs> = {}): AfterActionInputs {
  return {
    result: 'victory',
    stars: 2,
    roe: 84,
    roeFloor: 60,
    ticks: 8460,
    targetMinutes: 7,
    objectives: [
      { id: 'raze', text: 'Raze the depot inside five minutes', primary: true, carries: false, status: 'complete' },
      { id: 'gate', text: 'Kill or capture whoever is holding the gate', primary: true, carries: false, status: 'complete' },
      { id: 'hold', text: 'Hold the depot for four minutes once it is down', primary: true, carries: false, status: 'complete' },
      { id: 'bleed', text: 'Stay in the field for the first five minutes', primary: false, carries: true, status: 'failed' },
    ],
    log: log(),
    invoice: [{ label: 'Civic hall struck', cause: 'struck', count: 2, total: 10, ticks: [2400, 3100] }],
    withdrew: 6,
    credits: { paid: 220, balance: 1460 },
    promotions: [{ name: 'Tzur', type: 'inf_squad', from: 2, to: 3 }],
    replacements: [{ name: 'Gefen', predecessor: 'Barzel' }],
    unlocks: [{ name: 'Lavi MBT' }, { name: 'Recon Drone' }],
    next: { name: 'Khan Rafid I' },
    typeName: (id) => NAMES[id] ?? id,
    ...over,
  };
}

describe('afterAction (GH-417, H4/H5)', () => {
  it('a win: the reason, the ladder, and three answers', () => {
    const a = afterAction(wh5());
    expect(a.reason).toEqual([
      'Raze the depot inside five minutes · 4:12',
      'Kill or capture whoever is holding the gate',
      'Hold the depot for four minutes once it is down · 8:24',
      '7:03 on the clock, of about 7:00',
    ]);
    expect(a.ladder.map((r) => [r.stars, r.met])).toEqual([[1, true], [2, true], [3, false]]);
    expect(a.ladder[2].text).toBe('Optional objectives that carry forward: 0 of 1');
    expect(a.well.map((w) => w.mark)).toEqual(['4:12', '', '8:24', '84', '31']);
    expect(a.well[1].glyph).toBe('complete');
    expect(a.well[4].text).toBe('31 enemy killed · 6 withdrew');
  });

  // PA-28: losses are people. Falsified: listing `log.losses` by type alone
  // loses "Barzel" and this goes red.
  it('names the fallen, says who took their place, and groups the nameless', () => {
    const poor = afterAction(wh5()).poor;
    const barzel = poor.find((p) => p.person);
    expect(barzel).toMatchObject({ text: 'Barzel · Rifle Squad', sub: 'Lost at 5:40. Gefen takes the place.', person: { type: 'inf_squad', lost: true } });
    expect(poor.map((p) => p.text)).toContain('Shoded Jeep ×1 lost (fresh crew)');
    expect(poor.map((p) => p.text)).toContain('Missed: Stay in the field for the first five minutes');
    expect(poor[0]).toMatchObject({ mark: '−10', text: 'Civic hall struck ×2', sub: '2:00, 2:35' });
  });

  // GH-1380. Falsified: ignoring `cause` in lostSub (or the fresh-crew branch) leaves the old line.
  it('puts the cause in the named loss\'s line and in a lone fresh crew\'s, and says nothing it was not told', () => {
    const l = log();
    l.losses[0].cause = { kind: 'gun', attacker: 'at_team', weapon: 'spike_atgm', arc: 'rear', penetrated: true, suppressed: true };
    l.losses[1].cause = { kind: 'other', attacker: 'inf_squad', suppressed: false };
    const poor = afterAction(wh5({ log: l })).poor;
    expect(poor.find((p) => p.person)?.sub).toBe(
      'Lost at 5:40. Penetrated through the rear by Spike AT Team (Spike anti-tank missile). It was pinned down. Gefen takes the place.'
    );
    expect(poor.find((p) => p.text.startsWith('Shoded Jeep'))?.sub).toBe('Destroyed by Rifle Squad.');
  });

  // GH-1380 follow-up: several nameless crews of one type print a tally of their causes. Falsified: dropping the n > 1 branch (no sub),
  // or counting the type's first loss n times, each turns a case below red.
  it('several nameless crews of one type: a tally of their causes, the commonest first; a log with no causes at all says nothing', () => {
    const jeep = (p: { text: string }): boolean => p.text.startsWith('Shoded Jeep');
    const same = log();
    same.losses[1].cause = { kind: 'other', attacker: 'inf_squad', suppressed: false };
    same.losses.push({ tick: 3000, entity: 10, type: 'jeep_shoded', x: 1, y: 1, cause: { kind: 'other', attacker: 'inf_squad', suppressed: false } });
    expect(afterAction(wh5({ log: same })).poor.find(jeep)).toMatchObject({ mark: '−2', text: 'Shoded Jeep ×2 lost (fresh crew)', sub: '2× Destroyed by Rifle Squad.' });

    const mixed = log();
    mixed.losses[1].cause = { kind: 'splash', attacker: 'at_team', weapon: 'spike_atgm', suppressed: false };
    mixed.losses.push(
      { tick: 3000, entity: 10, type: 'jeep_shoded', x: 1, y: 1, cause: { kind: 'other', attacker: 'inf_squad', suppressed: false } },
      { tick: 3100, entity: 11, type: 'jeep_shoded', x: 1, y: 1, cause: { kind: 'other', attacker: 'inf_squad', suppressed: false } },
      { tick: 3200, entity: 12, type: 'inf_squad', x: 1, y: 1, cause: { kind: 'collapse', suppressed: false } }
    );
    const poor = afterAction(wh5({ log: mixed })).poor;
    expect(poor.find(jeep)?.sub).toBe('2× Destroyed by Rifle Squad. 1× Caught in a blast from Spike AT Team (Spike anti-tank missile).');
    // A type with one nameless loss keeps the plain line, next to the tally of another type.
    expect(poor.find((p) => p.text.startsWith('Rifle Squad ×1'))?.sub).toBe('Killed in a collapse.');

    const legacy = log();
    legacy.losses.push({ tick: 3000, entity: 10, type: 'jeep_shoded', x: 1, y: 1 });
    expect(afterAction(wh5({ log: legacy })).poor.find(jeep)?.sub).toBeUndefined();
  });

  // PA-21: an unlock is something to BUY, not a unit in the next force.
  it('says what changed, in the garage’s words', () => {
    const changed = afterAction(wh5()).changed.map((c) => c.text);
    expect(changed[0]).toBe('Credits paid · brigade now 1460');
    expect(changed).toContain('Tzur ★★ → ★★★');
    expect(changed).toContain('Gefen took Barzel’s place');
    expect(changed).toContain('Can now be bought: Lavi MBT, Recon Drone');
    expect(changed.join(' ')).not.toMatch(/available/);
  });

  it('pins every loss and every deduction that names a place, and only those', () => {
    const pins = afterAction(wh5()).pins;
    expect(pins).toEqual([
      { kind: 'loss', x: 33, y: 24, label: 'Barzel · 5:40' },
      { kind: 'loss', x: 27, y: 42, label: 'Shoded Jeep · 2:10' },
      { kind: 'deduction', x: 23, y: 29, label: '−5 · 2:00' },
    ]);
  });

  // Four labels on one tile read as a smear. Falsified: PIN_MERGE_TILES 0.
  it('losses that fell together share one pin', () => {
    const l = log();
    l.losses.push({ tick: 7000, entity: 11, type: 'inf_squad', x: 34, y: 25 }, { tick: 7200, entity: 12, type: 'inf_squad', x: 33, y: 23 });
    const pins = afterAction(wh5({ log: l })).pins.filter((p) => p.kind === 'loss');
    expect(pins).toHaveLength(2);
    expect(pins[0]).toEqual({ kind: 'loss', x: 33, y: 24, label: '3 lost · by 6:00' });
  });

  it('the third star is met only with Conduct over the floor AND every carrier done', () => {
    const allDone = wh5().objectives.map((o) => ({ ...o, status: 'complete' as const }));
    expect(afterAction(wh5({ objectives: allDone })).ladder[2].met).toBe(true);
    expect(afterAction(wh5({ objectives: allDone, roe: 50 })).ladder.map((r) => r.met)).toEqual([true, false, false]);
    const noCarrier = wh5().objectives.map((o) => ({ ...o, carries: false }));
    expect(afterAction(wh5({ objectives: noCarrier })).ladder[2]).toEqual({ stars: 3, met: false, text: 'No optional objective carries forward on this mission' });
  });

  // KS-12 (keyboard-and-saves): when the victory write is refused, nothing
  // from the win was kept -- not the pay, not a promotion, not an unlock --
  // and the report used to claim all of it. It says so instead.
  it('a win the browser refused to save claims nothing kept, and says why', () => {
    const a = afterAction(wh5({ unsaved: true }));
    expect(a.changed.map((c) => [c.mark, c.tone, c.text])).toEqual([
      ['0', 'bad', 'Not saved: browser storage refused the write, so nothing from this win was kept'],
    ]);
    expect(a.changed[0].sub).toBe('Free some space and play it again. Your campaign is as it was before this mission.');
    // the verdict and the ladder are about the fight, and still stand
    expect(a.ladder.map((r) => r.met)).toEqual([true, true, false]);
  });

  // GH-317: the Roar coins a win paid are rows beside the credits, one per payout, then the balance.
  it('a win that paid coins lists each payout and the balance; a replay that paid none lists nothing', () => {
    const a = afterAction(
      wh5({
        coins: {
          awards: [
            { source: 'welcome', coins: 100 },
            { source: 'first_win', coins: 10, missionId: 'm' },
            { source: 'star', coins: 10, missionId: 'm', stars: 2 },
          ],
          balance: 120,
        },
      })
    );
    const coin = a.changed.filter((c) => c.text.startsWith('Roar coins') || c.text.startsWith('You now hold'));
    expect(coin.map((c) => [c.mark, c.text])).toEqual([
      ['+100', 'Roar coins: your welcome issue'],
      ['+10', 'Roar coins: the first win of this mission'],
      ['+10', 'Roar coins: 2 new stars on this mission'],
      ['', 'You now hold 120 Roar coins'],
    ]);
    expect(a.changed.findIndex((c) => c.mark === '+220')).toBeLessThan(a.changed.findIndex((c) => c.mark === '+100'));
    expect(afterAction(wh5()).changed.some((c) => c.text.includes('Roar coin'))).toBe(false);
  });

  it('a refused save claims no coins either', () => {
    const a = afterAction(wh5({ unsaved: true, coins: { awards: [{ source: 'welcome', coins: 100 }], balance: 100 } }));
    expect(a.changed.some((c) => c.text.includes('Roar coin'))).toBe(false);
  });

  it('a defeat: the reason, what went wrong, and nothing written', () => {
    const lost = wh5({
      result: 'defeat',
      stars: 0,
      credits: undefined,
      failure: 'Objective failed: Raze the depot inside five minutes · 5:00',
      objectives: wh5().objectives.map((o) => (o.id === 'raze' ? { ...o, status: 'failed' as const } : o.id === 'gate' ? o : { ...o, status: 'active' as const })),
    });
    lost.log.objectives = [{ tick: 6000, id: 'raze', status: 'failed' }];
    const a = afterAction(lost);
    expect(a.reason).toEqual(['Objective failed: Raze the depot inside five minutes · 5:00']);
    expect(a.ladder).toEqual([]);
    expect(a.poor[0]).toMatchObject({ mark: '5:00', text: 'Failed: Raze the depot inside five minutes' });
    expect(a.changed.map((c) => c.text)).toEqual(['Nothing was written to the campaign']);
    // K-07 (PR 437): the defeat's meaning and what next, in the end screen's words.
    expect(a.changed[0].sub).toBe('Nothing from before this attempt is lost. Try again with a new plan, or step back to the campaign map.');
    // A defeat promotes nobody and unlocks nothing, whatever it was handed
    // (this fixture still carries Tzur's promotion and two unlocks).
    expect(a.changed.some((c) => c.text.includes('Tzur') || c.text.includes('bought'))).toBe(false);
  });
});

// GH-912 G-T: "Carries into ..." names the mission that READS the tag, not the town's next one.
describe('what a carrying objective says it carries into (GH-912 G-T)', () => {
  const carrier = (carriesInto?: { name: string } | null) => [
    { id: 'raze', text: 'Raze the depot', primary: true, carries: false, status: 'complete' as const },
    {
      id: 'cell',
      text: 'Find the reed cell',
      primary: false,
      carries: true,
      status: 'complete' as const,
      ...(carriesInto !== undefined ? { carriesInto } : {}),
    },
  ];
  const carried = (objectives: ReturnType<typeof carrier>) =>
    afterAction(wh5({ objectives, next: { name: 'Khan Rafid I' } })).changed.filter((c) => c.text.includes('Find the reed cell'));

  it('names the reader, not the town\u2019s next mission', () => {
    const c = carried(carrier({ name: 'Ein Qasab III' }));
    expect(c.map((x) => x.text)).toEqual(['Carries into Ein Qasab III: Find the reed cell']);
  });

  it('a tag nothing later reads says "forward", never a mission', () => {
    expect(carried(carrier(null)).map((x) => x.text)).toEqual(['Carries forward: Find the reed cell']);
  });

  it('an objective with no tag keeps naming the town\u2019s next mission', () => {
    expect(carried(carrier(undefined)).map((x) => x.text)).toEqual(['Carries into Khan Rafid I: Find the reed cell']);
  });

  it('the "done well" sub-line no longer claims the next mission', () => {
    const well = afterAction(wh5({ objectives: carrier({ name: 'Ein Qasab III' }) })).well.find((w) => w.text === 'Find the reed cell');
    expect(well?.sub).toBe('Carries into a later mission');
  });
});

describe('afterAction, review round', () => {
  it('a defeat below the line says its Conduct; a win’s recon marks are a thing done well', () => {
    const lost = afterAction(wh5({ result: 'defeat', roe: 32, failure: 'Conduct fell below the mission floor · 4:00' }));
    expect(lost.poor[0]).toMatchObject({ mark: '32', text: 'Conduct 32, under the second-star line (60)' });
    const won = afterAction(wh5({ marked: 4 }));
    expect(won.well.map((w) => w.text)).toContain('4 positions marked, on your map next time');
  });
  it('withdrew shows even when nobody was killed', () => {
    const l = log();
    l.kills = 0;
    expect(afterAction(wh5({ log: l })).well.map((w) => w.text)).toContain('6 withdrew');
  });
});

describe('K-07 in the report (PR 437)', () => {
  // Falsified: dropping the `won && !i.next` item leaves a finished town with
  // no word on where to go.
  it('a won town with nothing to follow points at the campaign map', () => {
    const last = afterAction(wh5({ next: undefined })).changed.map((c) => c.text);
    expect(last).toContain("This town's operations are done. Choose the next one on the campaign map.");
    expect(afterAction(wh5()).changed.map((c) => c.text)).not.toContain("This town's operations are done. Choose the next one on the campaign map.");
    // The end of the war: no next town to choose, so the row is not drawn.
    // Falsified: dropping `!i.campaignOver` puts it back.
    const over = afterAction(wh5({ next: undefined, campaignOver: true })).changed.map((c) => c.text);
    expect(over).not.toContain("This town's operations are done. Choose the next one on the campaign map.");
  });
});

describe('promotionsBetween', () => {
  it('matches by slot, and a new body in an old place is not a promotion', () => {
    const before = [
      { slot: 1, name: 'Tzur', type: 'inf_squad', veterancy: 2 },
      { slot: 2, name: 'Barzel', type: 'inf_squad', veterancy: 1 },
      { slot: 3, name: 'Sela', type: 'at_team', veterancy: 1 },
    ];
    const after = [
      { slot: 1, name: 'Tzur', type: 'inf_squad', veterancy: 3 },
      { slot: 2, name: 'Gefen', type: 'inf_squad', veterancy: 2 },
      { slot: 3, name: 'Sela', type: 'at_team', veterancy: 1 },
    ];
    expect(promotionsBetween(before, after)).toEqual([{ name: 'Tzur', type: 'inf_squad', from: 2, to: 3 }]);
  });
});

describe('the officer who was sent in (GH-2847)', () => {
  const MAYA = { type: 'officer_infantry', name: 'Maya', lived: true, missions: 3, reached: [{ missions: 3, patch: { 'aura.area[0].radius': 1 } }] };
  /** His rows, with the column each stands in. */
  const rows = (over: Partial<AfterActionInputs>): unknown[] => {
    const a = afterAction(wh5(over));
    return (['well', 'poor', 'changed'] as const).flatMap((c) => a[c].filter((x) => x.person?.type === 'officer_infantry').map((x) => [c, x.text, x.sub ?? null, x.person?.lost]));
  };
  const fell = { ...MAYA, lived: false, reached: [] };
  it('won and lived: the count, and the step it reached', () => {
    expect(rows({ officer: MAYA })).toEqual([['changed', 'Maya came through. 3 missions.', 'From the next mission: command radius +1 tile.', false]]);
    expect(rows({ officer: { ...MAYA, missions: 1, reached: [] } })).toEqual([['changed', 'Maya came through. 1 mission.', null, false]]);
  });
  it('won and fell: wounded, and what it costs', () => {
    expect(rows({ officer: fell })).toEqual([['poor', 'Maya was wounded and sits out the next mission.', null, true]]);
  });
  it('lost and fell: nothing is recorded, and it says so; lost and lived: no row', () => {
    expect(rows({ result: 'defeat', officer: fell })).toEqual([['poor', 'Maya was wounded, but a lost mission records nothing: fit for the next try.', null, true]]);
    expect(rows({ result: 'defeat', officer: MAYA })).toEqual([]);
  });
  it('a win that could not be saved claims nothing about him, either way', () => {
    expect(rows({ unsaved: true, officer: MAYA })).toEqual([]);
    expect(rows({ unsaved: true, officer: fell })).toEqual([]);
  });
  it('nobody sent: no row', () => expect(rows({ officer: null })).toEqual([]));
  it('one the mission opened is named on a win that was kept, and only there', () => {
    const newOfficers = [{ type: 'officer_infantry', name: 'Maya' }];
    expect(rows({ newOfficers })).toEqual([['changed', 'Maya can now be sent in.', null, false]]);
    expect(rows({ newOfficers, unsaved: true })).toEqual([]);
    expect(rows({ newOfficers, result: 'defeat' })).toEqual([]);
  });
});
