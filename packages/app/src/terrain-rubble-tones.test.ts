import { describe, expect, it } from 'vitest';
import { TERRAIN_THEMES } from './terrain-themes';

const brightness = (hex: string): number => [1, 3, 5].reduce((sum, i) => sum + parseInt(hex.slice(i, i + 2), 16), 0);

describe('stone tones (GH-3109)', () => {
  it('only arid has its own: the other themes draw cover stones in their cover colours', () => {
    const own = Object.entries(TERRAIN_THEMES).filter(([, tones]) => tones.rubble !== undefined);
    expect(own.map(([id]) => id)).toEqual(['arid']);
  });

  it('the lit top is paler than the shaded side', () => {
    const rubble = TERRAIN_THEMES.arid.rubble;
    expect(rubble).toBeDefined();
    expect(brightness(rubble?.lit ?? '#000000')).toBeGreaterThan(brightness(rubble?.shade ?? '#FFFFFF'));
  });
});
