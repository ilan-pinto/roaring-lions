/**
 * GH-2348: `readCapped`, the byte-bounded body read shared by the feedback ingest and the match routes. Bodies and expected bytes
 * are literals. The over-cap case reads from a counting stream, so it is seen to stop pulling and to cancel.
 */
import { describe, expect, it } from 'vitest';
import { readCapped } from './read-capped';

const post = (body?: BodyInit): Request => new Request('https://rl.example/api/feedback', { method: 'POST', ...(body === undefined ? {} : { body }) });

/** A pull stream of the given chunks that counts its pulls and records a cancel. */
function counting(chunks: number[][]) {
  const seen = { pulls: 0, cancelled: false };
  let i = 0;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(ctl) {
        seen.pulls++;
        if (i < chunks.length) ctl.enqueue(new Uint8Array(chunks[i++] as number[]));
        else ctl.close();
      },
      cancel() {
        seen.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { req: { body: stream } as unknown as Request, seen };
}

describe('readCapped (GH-2348)', () => {
  it('returns an empty array for a request with no body', async () => {
    const out = await readCapped(post(), 10);
    expect(out).toStrictEqual(new Uint8Array([]));
  });

  it('returns the exact bytes at exactly max, and null at max plus one', async () => {
    expect(await readCapped(post('abcdef'), 6)).toStrictEqual(new Uint8Array([97, 98, 99, 100, 101, 102]));
    expect(await readCapped(post('abcdefg'), 6)).toBeNull();
  });

  it('joins a multi-chunk body in order', async () => {
    const { req } = counting([[1, 2], [3], [4, 5, 6]]);
    expect(await readCapped(req, 6)).toStrictEqual(new Uint8Array([1, 2, 3, 4, 5, 6]));
  });

  it('returns bytes that are not UTF-8 exactly as sent, a character split across chunks included (a gzip body is not text)', async () => {
    // 0xc3 0xa9 is "é" split over two chunks; 0xff is never valid UTF-8. A text round-trip would give 0xef 0xbf 0xbd for it.
    const { req } = counting([[0xc3], [0xa9, 0xff]]);
    expect(await readCapped(req, 3)).toStrictEqual(new Uint8Array([0xc3, 0xa9, 0xff]));
    const gzipHead = counting([[0x1f, 0x8b, 0x08, 0x00], [0x00, 0x00, 0x00, 0x00, 0x00, 0xff]]);
    expect(await readCapped(gzipHead.req, 10)).toStrictEqual(new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff]));
  });

  it('cancels the stream once over the cap, and pulls no further', async () => {
    const { req, seen } = counting([[1, 2, 3, 4], [5, 6, 7, 8], [9, 10], [11, 12]]);
    expect(await readCapped(req, 6)).toBeNull();
    expect(seen.cancelled).toBe(true);
    expect(seen.pulls).toBe(2);
  });
});
