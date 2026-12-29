# GH-3262: the F-35I, staged (no art, no flight yet), 2026-12-28

Design: `docs/design/f35-strike.md` (GH-57). `jet_adir.json` is that note's section 2.3, with the lead's numbers of
28 Nov 2026: 440 logistics, population 3, 55 s, conduct 92, 880 credits, bombs only.

## Why it is here and not in `data/units/kdf/`

It has no model (GH-3263), and the sim cannot yet fly it (GH-3260) or send it home to rearm (GH-3261). A file here is not
in `data/units`, so it cannot be built or met in the game. `validate:data` holds it to the unit schema and the sortie rules,
CI fits it through `validate_balance.py --also docs/campaign/special_units/gh57`, and `tools/src/e5_staged.test.ts` fails
if it is in both places.

## HOLD FOR LEAD: copy

`name` and `blurb` are the design's draft words. They are **not approved** and nothing shows them to a player. The role
label ("Gunship" today, "Strike" proposed) and the two branch label keys (`garage.branch.jet_adir.accuracy` and
`.penetration`, which `en.json` does not have) are held the same way.

## The price (measured 2026-12-28 on dev `1676c8bc8`, roster of 50 plus this file)

| run | cost | curve | off | band |
|---|---|---|---|---|
| plain | 440 | 402 | +9.6% | 18% |
| max tier, branch `accuracy` | 490 | 429 | +14.2% | 18% |
| max tier, branch `penetration` | 490 | 429 | +14.1% | 18% |

Inside the band, so no other price is proposed. The curve cannot see the two-bomb magazine, the sortie or the pass, so
this says the price is legal, not that it is fair.

## Upgrade tracks

The Peten's three tracks with each tier's price x 440/402, rounded to the nearest whole number. The patches are the
Peten's. At branch `accuracy` the bomb's accuracy reaches 1.0 (0.9 + 0.1).

## Due when it lands in `data/units/kdf/`

- A row in `BRANCH_CEILING` (`tools/validate_branches.mjs`), which refuses a branched track without one.
- The two branch label keys in `en.json`, with the lead's words.
- The GDD sentence, the model, the mesh catalogue, the portrait, registration in `@lions/data` and the versus held list
  (design sections 2.8, 4 and 6).

## Combat probes waiting for the two sim slices

None of these is run. A hovering jet would measure a different unit, so none is faked with one.

| probe (design section 6) | waits for |
|---|---|
| Cost exchange against a Peten on the soft-target mix | GH-3260 and GH-3261 |
| The apron raid: a landed jet as a ground target | GH-3261 |
| What MANPAD teams and ZU-23s do to a jet on its run | GH-3260 |
| Sortie time on a shipped map | GH-3260 and GH-3261 |

One probe does not need flight and was not run in this slice: what two 450-damage bombs do to a Lavi (Q6).
`pnpm vehicle-health:probe` reads the shipped roster, which this file is not part of.
