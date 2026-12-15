/**
 * The credit price of an upgrade tier: `creditAsk` and its `CreditAsk` moved to `@lions/economy` (GH-1680 C4, no
 * behaviour change), so the Worker's `credits/spend` prices a run by the very rule the Garage draws. Re-exported here so
 * no caller changes; the doc is at the definition (`packages/economy/src/credit-spend.ts`).
 */
export { creditAsk, type CreditAsk } from '@lions/economy';
