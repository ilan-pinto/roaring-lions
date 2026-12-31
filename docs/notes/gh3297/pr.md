# render(GH-3297): a round that misses a building is not claimed by the next hit on it

Part of GH-3088 and GH-1197. Closes GH-3297. Risk: R2 (presentation only; the sim does not change).

## The fault

The renderer records a direct or indirect explosive round fired at a building, and the next `structureHit` by that
shooter claims the record. A miss damages nothing (splash reaches units only), so it has no hit of its own: the record
stayed for up to 40 ticks, and the coaxial machine gun's next hit drew the 120 mm burst and cut its hole.

## The change

`ThreeRenderer`: no record for a round whose `fire` says `willHit: false`, for direct rounds and missiles (with the
face-puff record beside them) and for indirect rounds.

## Checks

- `ThreeRenderer.building-hit.test.ts`, five new cases: the shipped Lavi's missed `gun_120` then a `coax_mg` hit; a
  squad's RPG misses then its rifles hit; a mortar bomb that misses; a tank round that hits after a miss; a missile that
  hits late after a miss (GH-1957). The first, second, fourth and fifth were red on the base.
- Mutations: the direct records made for a miss, 4 red; the indirect record made for a miss, 1 red.

## Seen, not changed

- A record is claimed by shooter and building alone, so a rifle hit while the same squad's RPG is in flight takes the
  RPG's record. The burst still waits for the missile to reach the wall, and the RPG's own hit then draws a puff.

## A picture, if wanted

Not taken. Any map with a house, a Lavi 8-10 tiles from it, and the tick of a `fire` of `gun_120` with `willHit: false`
followed by a `coax_mg` hit within 40 ticks: before the fix the coax hit cuts a hole, after it there is a puff only.
