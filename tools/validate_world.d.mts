export function townGateFailures(world: {
  regions: {
    id: string;
    unlock?: { after_mission?: string };
    towns: { id: string; missions: string[]; unlock?: { after_mission?: string } }[];
  }[];
}): string[];
