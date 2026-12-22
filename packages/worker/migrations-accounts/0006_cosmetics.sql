-- GH-1416 C3b: what a member owns from the cosmetics shelf, and the frame they chose. Applied to production by the LEAD before the promotion
-- that carries it merges (data/release/deploy-steps.json lists the step):
--   npx wrangler d1 migrations apply roaring-lions-accounts --remote
-- Two plain ADD COLUMNs, so no table rebuild and no new table. That is on purpose: a new member table is one more statement in the guarded member
-- delete batch (19 now), and the main cron pass is held at 49 of the Free plan's 50 per-statement; the wallet row is already deleted and exported.
--   wallet.cosmetics  the cosmetic ids the member owns, a JSON array of ids (data/cosmetics/*.json), sorted, NOT NULL, '[]' = nothing. It lives on the wallet
--                     because a purchase is one wallet row written at a revision with its journal line, so ownership and payment commit together
--                     (C3c). It is NOT in `entitlements`: that JSON is read by the unit and tier plumbing the sim's setup goes through, and a cosmetic must
--                     never sit beside it (guards C2 and C3). Nothing writes it yet: the shelf is closed and no route grants a cosmetic.
--                     ST7 rebuilds this table to lift `paid = 0`: that rebuild carries this column.
--   profile.frame     the chosen frame's cosmetic id, NULL = none. Checked in code against the three frame cosmetics and against ownership, because a
--                     CHECK cannot list a growing set.
ALTER TABLE wallet ADD COLUMN cosmetics TEXT NOT NULL DEFAULT '[]';
ALTER TABLE profile ADD COLUMN frame TEXT CHECK (frame IS NULL OR length(frame) <= 48);
