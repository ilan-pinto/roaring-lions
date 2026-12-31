// @vitest-environment jsdom
// GH-3061: the commander bar keeps a radio line for its reading time before it shows the next one. Driven through the real
// `Hud`, a tick every 50 ms of a fake clock, as the battlefield drives it. Every time below is a literal.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sim } from '@lions/sim';
import { units } from '@lions/data';
import { Hud, type MissionView } from './hud';
import { sayHoldMs } from './say-queue';

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
});
afterEach(() => {
  vi.useRealTimers();
});

const chars = (n: number, name: string): string => (name + ' ').padEnd(n, 'x');

function bar() {
  const view = { name: 'M', result: 'ongoing', objectives: [] } as unknown as MissionView;
  const sim = new Sim({ seed: 1, width: 16, height: 16, capacity: 4 });
  sim.addUnitType(units.inf_squad as never);
  const hud = new Hud(document.body, {
    sim,
    getSelection: () => [],
    getMission: () => view,
    hoverStructure: () => -1,
    hoverEntity: () => -1,
    gameVersion: '0.1',
    commander: { shai: { rank: 'Rav Seren', name: 'Shai Hammai', plate: 'Hammai', stars: 1 }, idit: { name: 'Idit Zohar', plate: 'Zohar' } },
  });
  hud.onTick();
  return {
    hud,
    /** The first word on the bar. */
    shown: (): string => (document.querySelector('.rl-cmd__quote')?.textContent ?? '').replace('“', '').split(' ')[0],
    /** The game runs for `ms`. */
    play: (ms: number): void => {
      for (let i = 0; i < ms / 50; i++) {
        vi.advanceTimersByTime(50);
        hud.onTick();
      }
    },
    end: (result: 'victory' | 'defeat'): void => {
      (view as { result: string }).result = result;
      hud.onTick();
    },
  };
}

describe('the reading time', () => {
  it('is a second for every 17 characters, and never under four', () => {
    expect(sayHoldMs(chars(170, 'a'))).toBe(10000);
    expect(sayHoldMs(chars(34, 'a'))).toBe(4000);
    expect(sayHoldMs('')).toBe(4000);
  });
});

describe('the commander bar and lines close together (GH-3061)', () => {
  it('two lines: the first is kept for its reading time, then the second is shown', () => {
    const b = bar();
    b.hud.say('idit', chars(136, 'first')); // 8 s
    b.play(1000);
    b.hud.say('idit', chars(40, 'second'));
    expect(b.shown()).toBe('first');
    b.play(6900);
    expect(b.shown()).toBe('first');
    b.play(100);
    expect(b.shown()).toBe('second');
  });

  it('three lines are shown in the order they came, each for its own time', () => {
    const b = bar();
    b.hud.say('idit', chars(40, 'first'));
    b.hud.say('idit', chars(85, 'second')); // 5 s
    b.hud.say('net', chars(40, 'third'));
    b.play(3950);
    expect(b.shown()).toBe('first');
    b.play(50);
    expect(b.shown()).toBe('second');
    b.play(4950);
    expect(b.shown()).toBe('second');
    b.play(50);
    expect(b.shown()).toBe('third');
    b.play(60000);
    expect(b.shown()).toBe('third');
  });

  it('a line that comes once the last one has been read is shown at once', () => {
    const b = bar();
    b.hud.say('idit', chars(40, 'first'));
    b.play(4000);
    b.hud.say('idit', chars(40, 'second'));
    expect(b.shown()).toBe('second');
  });

  it('a briefing beat is not waited for', () => {
    const b = bar();
    b.hud.brief([chars(300, 'beat')]);
    b.hud.say('idit', chars(40, 'first'));
    expect(b.shown()).toBe('first');
  });

  it('a line whose turn comes more than twelve seconds late is not shown; one within twelve is', () => {
    const b = bar();
    b.hud.say('idit', chars(170, 'first')); // 10 s
    b.hud.say('idit', chars(85, 'second')); // shown at 10 s, read by 15 s
    b.play(1000);
    b.hud.say('idit', chars(40, 'late')); // would wait 14 s
    b.play(3000);
    b.hud.say('idit', chars(40, 'intime')); // waits 11 s
    b.play(11000);
    expect(b.shown()).toBe('intime');
  });

  it('paused time is not reading time: the tick stops, and the minute away does not count', () => {
    const b = bar();
    b.hud.say('idit', chars(40, 'first'));
    b.hud.say('idit', chars(40, 'second'));
    b.play(1000);
    vi.advanceTimersByTime(60000); // the pause menu is up: no tick
    b.play(2500);
    expect(b.shown()).toBe('first');
    b.play(500);
    expect(b.shown()).toBe('second');
  });

  it('paging away from a line shows the one waiting behind it', () => {
    const b = bar();
    b.hud.brief(['Beat one.', 'Beat two.']);
    b.hud.say('idit', chars(170, 'first'));
    b.hud.say('idit', chars(40, 'second'));
    const next = document.querySelectorAll<HTMLButtonElement>('.rl-cmd__page button')[1];
    next.click();
    expect(b.shown()).toBe('second');
  });

  it('the end of the mission clears what was waiting', () => {
    const b = bar();
    b.hud.say('idit', chars(40, 'first'));
    b.hud.say('idit', chars(40, 'second'));
    b.play(1000);
    b.end('victory');
    b.play(20000);
    expect(b.shown()).toBe('first');
  });

  it('a closing line, said on the tick that ends the mission, is shown at once', () => {
    const b = bar();
    b.hud.say('idit', chars(170, 'first'));
    b.hud.say('idit', chars(40, 'waiting'));
    b.play(1000);
    b.hud.say('idit', chars(40, 'closing'));
    b.end('victory');
    expect(b.shown()).toBe('closing');
  });

  it('leaving the mission leaves nothing behind: no timer, and no line for a tick that still comes', () => {
    const b = bar();
    b.hud.say('idit', chars(40, 'first'));
    b.hud.say('idit', chars(40, 'second'));
    const quote = document.querySelector('.rl-cmd__quote');
    b.hud.destroy();
    expect(vi.getTimerCount()).toBe(0);
    b.play(20000);
    expect(quote?.textContent).toContain('first');
  });
});
