// GH-2372: the feedback draft's storage write must not throw when storage refuses it. The form calls persistDraft from
// a debounce timer and persistDraft/clearDraft after a send, so a refusal there would surface as an uncaught error; the
// draft must stay in memory instead. A storage that works is written exactly as before.
//
// Each spec installs its own store (jsdom's localStorage has differed by Node version, CLAUDE.md); the oracles are
// literal drafts and literal JSON strings.
import { beforeEach, describe, expect, it } from 'vitest';
import type { StorageLike } from '../telemetry/identity';
import { clearDraft, forgetDraftForTest, persistDraft, readDraft } from './draft';

/** A store that reads nothing and refuses every write, as a full quota does. */
function quotaStore(): StorageLike & { attempts: number } {
  return {
    attempts: 0,
    getItem: () => null,
    setItem(): void {
      this.attempts++;
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    },
  };
}

/** A store whose very `setItem` access throws. No browser store does this (blocked site data throws on reaching
 *  `window.localStorage`, which safeStorage turns into null), but StorageLike admits it, so the guard covers it. */
function blockedStore(): StorageLike {
  const s = { getItem: () => null } as unknown as StorageLike;
  Object.defineProperty(s, 'setItem', {
    get(): never {
      throw new DOMException('Access is denied for this document.', 'SecurityError');
    },
  });
  return s;
}

/** A store that works, keeping what it was given. */
function memoryStore(): StorageLike & { held: Map<string, string> } {
  const held = new Map<string, string>();
  return { held, getItem: (k) => held.get(k) ?? null, setItem: (k, v) => void held.set(k, v) };
}

beforeEach(() => forgetDraftForTest());

describe('the draft when storage refuses the write (GH-2372)', () => {
  it('persistDraft does not throw on a quota refusal, and the draft stays in memory', () => {
    const store = quotaStore();
    expect(() => persistDraft(store, { kind: 'bug', text: 'the tank froze on the ridge', contact: 'rl@example.test' })).not.toThrow();
    expect(store.attempts).toBe(1);
    expect(readDraft(store)).toEqual({ kind: 'bug', text: 'the tank froze on the ridge', contact: 'rl@example.test' });
  });

  it('clearDraft does not throw on a quota refusal, and still empties the memory copy', () => {
    const store = quotaStore();
    expect(() => persistDraft(store, { kind: 'idea', text: 'a night map', contact: '' })).not.toThrow();
    expect(() => clearDraft(store)).not.toThrow();
    expect(store.attempts).toBe(2);
    expect(readDraft(store)).toEqual({ kind: null, text: '', contact: '' });
  });

  it('clearDraft alone does not throw on a quota refusal', () => {
    const store = quotaStore();
    expect(() => clearDraft(store)).not.toThrow();
    expect(store.attempts).toBe(1);
    expect(readDraft(store)).toEqual({ kind: null, text: '', contact: '' });
  });

  it('neither throws for a store whose setItem access itself throws', () => {
    const store = blockedStore();
    expect(() => persistDraft(store, { kind: 'confusing', text: 'where is the exit', contact: 'tester' })).not.toThrow();
    expect(readDraft(store)).toEqual({ kind: 'confusing', text: 'where is the exit', contact: 'tester' });
    expect(() => clearDraft(store)).not.toThrow();
    expect(readDraft(store)).toEqual({ kind: null, text: '', contact: '' });
  });
});

describe('the draft when storage works (GH-2372)', () => {
  it('persistDraft writes the same JSON as before', () => {
    const store = memoryStore();
    persistDraft(store, { kind: 'bug', text: 'the tank froze on the ridge', contact: 'rl@example.test' });
    expect([...store.held]).toEqual([
      ['lions.feedback.draft', '{"kind":"bug","text":"the tank froze on the ridge","contact":"rl@example.test"}'],
    ]);
  });

  it('clearDraft writes the empty draft, and a fresh read finds it empty', () => {
    const store = memoryStore();
    persistDraft(store, { kind: 'praise', text: 'good smoke', contact: 'x' });
    clearDraft(store);
    expect([...store.held]).toEqual([['lions.feedback.draft', '{"kind":null,"text":"","contact":""}']]);
    forgetDraftForTest();
    expect(readDraft(store)).toEqual({ kind: null, text: '', contact: '' });
  });

  it('a stored draft is read back after the memory copy is gone', () => {
    const store = memoryStore();
    persistDraft(store, { kind: 'balance', text: 'mortars too strong', contact: 'c' });
    forgetDraftForTest();
    expect(readDraft(store)).toEqual({ kind: 'balance', text: 'mortars too strong', contact: 'c' });
  });
});
