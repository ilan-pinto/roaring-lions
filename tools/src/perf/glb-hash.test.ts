import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { glbPathFor, glbSha256 } from './glb-hash';

// Known SHA-256 digests, written out (the standard test vectors), never computed here.
const SHA256_EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const SHA256_ABC = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

describe('glb-hash against a temporary root', () => {
  let root = '';
  const put = (rel: string, body: string): void => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), body);
  };

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'glb-hash-'));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('picks the vehicle GLB over the team GLB when both exist', () => {
    put('assets/meshes/vehicles/both.glb', 'abc');
    put('assets/meshes/both.glb', '');
    expect(glbPathFor('both', root)).toBe(`${root}/assets/meshes/vehicles/both.glb`);
    expect(glbSha256('both', root)).toBe(SHA256_ABC);
  });

  it('falls back to the team GLB when there is no vehicle GLB', () => {
    put('assets/meshes/team_only.glb', 'abc');
    expect(glbPathFor('team_only', root)).toBe(`${root}/assets/meshes/team_only.glb`);
    expect(glbSha256('team_only', root)).toBe(SHA256_ABC);
  });

  it('finds a vehicle GLB with no team GLB beside it', () => {
    put('assets/meshes/vehicles/vehicle_only.glb', '');
    expect(glbPathFor('vehicle_only', root)).toBe(`${root}/assets/meshes/vehicles/vehicle_only.glb`);
  });

  it('throws naming the id when neither GLB exists', () => {
    put('assets/meshes/other.glb', '');
    put('assets/meshes/vehicles/other.glb', '');
    expect(() => glbPathFor('missing_unit', root)).toThrow(/"missing_unit"/);
    expect(() => glbSha256('missing_unit', root)).toThrow(/"missing_unit"/);
  });

  it('hashes an empty file to the SHA-256 of nothing', () => {
    put('assets/meshes/empty.glb', '');
    expect(glbSha256('empty', root)).toBe(SHA256_EMPTY);
  });
});
