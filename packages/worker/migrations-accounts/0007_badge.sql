-- GH-1416 C4b: the unit badge a member chose for their unit icons. Applied to production by the LEAD before the promotion that carries it merges
-- (data/release/deploy-steps.json lists the step):
--   npx wrangler d1 migrations apply roaring-lions-accounts --remote
-- One plain ADD COLUMN, no table (the member delete stays at 19 statements: see 0006_cosmetics.sql). The value is a badge ART id (`tab-bet`,
-- `plate-ari`, `tape-sur`, ...), NULL = none. It is checked in code against the badge cosmetics and against ownership of the cosmetic that unlocks it
-- (`resolveBadge`), because a CHECK cannot list a growing set. Nothing writes it for a member who owns nothing: the shelf is closed.
ALTER TABLE profile ADD COLUMN badge TEXT CHECK (badge IS NULL OR length(badge) <= 48);
