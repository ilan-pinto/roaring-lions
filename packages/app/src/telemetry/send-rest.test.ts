import { describe, it, expect } from 'vitest';
import { createSendRest, restSeconds, REST_MAX_S } from './send-rest';

describe('restSeconds: what an answer\'s retry-after asks for (GH-3129)', () => {
  it('no header is no rest: the answer of every server before this one', () => {
    expect(restSeconds(null)).toBe(0);
  });

  it('whole seconds are taken as they are, up to a day', () => {
    expect(restSeconds('1')).toBe(1);
    expect(restSeconds('600')).toBe(600);
    expect(restSeconds('86400')).toBe(86_400);
    expect(REST_MAX_S).toBe(86_400);
  });

  it('more than a day is cut to a day', () => {
    expect(restSeconds('86401')).toBe(86_400);
    expect(restSeconds('999999999')).toBe(86_400);
  });

  it('anything that is not one to nine digits is no rest', () => {
    for (const junk of ['', '0', '-1', '+5', '1.5', '1e3', ' 60', '60 ', '0x10', 'soon', 'Wed, 21 Oct 2026 07:28:00 GMT', '1234567890', 'NaN', 'Infinity']) {
      expect(restSeconds(junk), JSON.stringify(junk)).toBe(0);
    }
  });
});

describe('createSendRest (GH-3129)', () => {
  function clocked() {
    let now = 1_800_000_000_000;
    const rest = createSendRest(() => now);
    return { rest, wait: (ms: number) => void (now += ms), back: (ms: number) => void (now -= ms) };
  }

  it('is not resting until told', () => {
    expect(clocked().rest.resting()).toBe(false);
  });

  it('rests for the seconds it was told, to the millisecond', () => {
    const c = clocked();
    c.rest.heed('600');
    expect(c.rest.resting()).toBe(true);
    c.wait(599_999);
    expect(c.rest.resting()).toBe(true);
    c.wait(1);
    expect(c.rest.resting()).toBe(false);
  });

  it('a later, shorter answer does not shorten a rest; a longer one lengthens it; no header leaves it as it is', () => {
    const c = clocked();
    c.rest.heed('600');
    c.rest.heed('10');
    c.rest.heed(null);
    c.wait(11_000);
    expect(c.rest.resting()).toBe(true);
    c.rest.heed('1200');
    c.wait(600_000);
    expect(c.rest.resting()).toBe(true);
    c.wait(611_000);
    expect(c.rest.resting()).toBe(false);
  });

  it('a clock set back more than a day ends the rest; set back a little, the rest goes on', () => {
    const c = clocked();
    c.rest.heed('600');
    c.back(60_000);
    expect(c.rest.resting()).toBe(true);
    c.back(2 * 86_400_000);
    expect(c.rest.resting()).toBe(false);
  });

  it('a rest taken while the clock was ten days ahead does not outrank the next answer once the clock is put right', () => {
    const c = clocked();
    c.wait(10 * 86_400_000); // the clock is wrong
    c.rest.heed('600');
    c.back(10 * 86_400_000); // and is put right
    expect(c.rest.resting()).toBe(false);
    // The server refuses again: this answer is heeded, for its own 600 s.
    c.rest.heed('600');
    expect(c.rest.resting()).toBe(true);
    c.wait(600_000);
    expect(c.rest.resting()).toBe(false);
    // Nine days and more on, the old rest does not come back.
    c.wait(10 * 86_400_000 - 600_000 - 1000);
    expect(c.rest.resting()).toBe(false);
  });
});
