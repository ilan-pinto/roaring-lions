import { OFFICERS_OPEN, units } from '@lions/data';
import { describe, expect, it } from 'vitest';
import { creditCatalogue } from './credit-catalogue';

describe('the credit catalogue the playtest prints', () => {
  it('adds a listed unit\'s price and every tier, and nothing of the other side', () => {
    const of = {
      squad: { faction: 'kdf', role: 'infantry', unlock: { price: 100 }, upgrades: { a: { tiers: [{ price: 10 }, { price: 20 }] }, b: { tiers: [{ price: 5 }] } } },
      issued: { faction: 'kdf', role: 'infantry' },
      cell: { faction: 'sarim', role: 'infantry', unlock: { price: 1000 } },
      officer: { faction: 'kdf', role: 'infantry', officer: {}, unlock: { price: 7 } },
    };
    expect([creditCatalogue(of, false), creditCatalogue(of, true)]).toEqual([135, 142]);
  });

  it('leaves the four shipped officers out while they are hidden, by the switch the screens ask', () => {
    const officers = Object.values(units as Record<string, { officer?: unknown; unlock?: { price?: number } }>).filter((u) => u.officer !== undefined);
    expect(officers).toHaveLength(4);
    const theirs = officers.reduce((n, u) => n + (u.unlock?.price ?? 0), 0);
    expect(theirs).toBeGreaterThan(0);
    expect(creditCatalogue(units, true) - creditCatalogue(units, false)).toBe(theirs);
    expect(creditCatalogue()).toBe(creditCatalogue(units, OFFICERS_OPEN));
  });
});
