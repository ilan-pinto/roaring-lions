import { describe, expect, it } from 'vitest';
import { parseReportArgs, pictureFile, sourceLine } from './affordable-set-args';

const there = (): boolean => true;

describe('GH-3223 perf:affordable arguments', () => {
  it('reads assets/meshes unless told otherwise', () => {
    expect(parseReportArgs([], there)).toEqual({ meshes: 'assets/meshes', mission: undefined });
    expect(parseReportArgs(['--', '--meshes=assets/meshes-half/', '--mission=m'], there)).toEqual({
      meshes: 'assets/meshes-half',
      mission: 'm',
    });
  });

  it('refuses a folder that is not there and an argument it does not know, which would read full size unnoticed', () => {
    expect(() => parseReportArgs(['--meshes=assets/meshes-hlaf'], () => false)).toThrow(/no such folder/);
    expect(() => parseReportArgs(['--mesh=assets/meshes-half'], there)).toThrow(/unknown argument/);
  });
});

describe('GH-3223 perf:affordable picture source', () => {
  it("takes the chosen folder's copy, and the full file only where it has none", () => {
    expect(pictureFile('half', 'vehicles/a.glb', there)).toBe('half/vehicles/a.glb');
    expect(pictureFile('half', 'vehicles/a.glb', () => false)).toBe('assets/meshes/vehicles/a.glb');
  });

  it('says which folder it read, names what it read full size, and warns when smaller copies were passed over', () => {
    expect(sourceLine('assets/meshes', [], false)).toBe('Pictures read from assets/meshes/.');
    expect(sourceLine('assets/meshes-half', ['b', 'a'], true)).toBe(
      'Pictures read from assets/meshes-half/.\nNo copy there, so read full size from assets/meshes/ (2 types): a, b.'
    );
    expect(sourceLine('assets/meshes', [], true)).toContain('WARNING: assets/meshes-half/ exists');
  });
});
