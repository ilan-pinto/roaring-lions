import { describe, expect, it } from 'vitest';
import { chatClosedByEnv, chatOpen, setChatOpen } from './chat-switch';
import { openTestD1 } from './test-d1';
import type { Env } from './d1';

// GH-2718 (review of PR 2725): the switch's read, pinned on literals.
describe('chat-switch (GH-2718)', () => {
  it('CHAT_CLOSED closes on any non-empty value but 0 and false, in any case and with spaces', () => {
    for (const v of ['1', 'yes', 'TRUE', 'closed', ' on ']) expect([v, chatClosedByEnv({ CHAT_CLOSED: v })]).toEqual([v, true]);
    for (const v of [undefined, '', '  ', '0', 'false', 'FALSE', ' False ']) expect([v, chatClosedByEnv({ CHAT_CLOSED: v })]).toEqual([v, false]);
  });

  it('the D1 row closes only when it reads exactly closed: no row, open and any other value read as open, as feedback\'s do', async () => {
    const db = openTestD1();
    const env = { DB: db } as unknown as Env;
    expect(await chatOpen(env)).toBe(true);
    for (const [value, open] of [['closed', false], ['open', true], ['CLOSED', true], ['shut', true], ['', true]] as const) {
      db.raw.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('chat', ?, 0) ON CONFLICT (name) DO UPDATE SET value = excluded.value").run(value);
      expect([value, await chatOpen(env)]).toEqual([value, open]);
    }
  });

  it('setChatOpen writes the one row, and the env half wins over it', async () => {
    const db = openTestD1();
    await setChatOpen(db, false, 5);
    expect(db.raw.prepare("SELECT value, updated_at FROM flags WHERE name = 'chat'").get()).toEqual({ value: 'closed', updated_at: 5 });
    await setChatOpen(db, true, 6);
    expect(await chatOpen({ DB: db } as unknown as Env)).toBe(true);
    expect(await chatOpen({ DB: db, CHAT_CLOSED: '1' } as unknown as Env)).toBe(false);
  });
});
