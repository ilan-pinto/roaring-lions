import { describe, expect, it } from "vitest";
import { units } from "@lions/data";
import {
  unitTypeFromJson,
  type UnitTypeJson,
} from "../../packages/sim/src/sim";

// GH-1889 T3 ("B+C held", spec section 10.9.5 F5): the slew credits only the hull turn made by the COMBAT aim. A body-aimed type's
// combat turn is rewound by `stepMovement` when it is on the move, so a body-aimed type with a turret would have its gun carried by a
// turn that is then taken back. No shipped type may be both. And the ruling puts a traverse rate on the two Lavis and on nothing else
// (no class defaults): a rate added to any other type is a balance change the lead reads first, so it fails here until this list
// says so.

const TURRETED = ["mbt_lavi", "mbt_lavi_camo"];

describe("the shipped turret roster (GH-1889 T3)", () => {
  const all = Object.values(units) as readonly UnitTypeJson[];

  it("exactly the two Lavis author a traverse rate, both at 30 degrees a second", () => {
    const rated = all.filter(
      (u) => u.mobility.turret_traverse_deg_s !== undefined,
    );
    expect(rated.map((u) => u.id).sort()).toEqual(TURRETED);
    for (const u of rated) expect(u.mobility.turret_traverse_deg_s).toBe(30);
  });

  it("no type with a traverse rate is body-aimed", () => {
    const rated = all.filter(
      (u) => u.mobility.turret_traverse_deg_s !== undefined,
    );
    expect(rated.length).toBeGreaterThan(0); // a filter that matched nothing would pass the loop below vacuously
    for (const u of rated)
      expect(unitTypeFromJson(u).bodyAimed, u.id).toBe(false);
  });
});
