import { Document } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { needsPinned } from './pinned';

function withClips(...names: string[]): Document {
  const doc = new Document();
  for (const n of names) doc.createAnimation(n);
  return doc;
}

describe('needsPinned', () => {
  it('is true for a file with both down and wreck', () => {
    expect(needsPinned(withClips('idle', 'down', 'wreck'))).toBe(true);
    expect(needsPinned(withClips('wreck', 'down'))).toBe(true);
  });

  it('is false with only one of them, or neither', () => {
    expect(needsPinned(withClips('idle', 'down'))).toBe(false);
    expect(needsPinned(withClips('idle', 'wreck'))).toBe(false);
    expect(needsPinned(withClips('idle', 'move'))).toBe(false);
    expect(needsPinned(withClips())).toBe(false);
  });
});
