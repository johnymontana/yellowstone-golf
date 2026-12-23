import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { again } from '../src/course/files.ts';
import { httpFetcher } from '../src/course/hole.ts';
import { loadModel } from '../src/render/models.ts';

/** Answers of a host, one for each request; the last one stays. */
function host(...answers: (number | 'broken' | 'cut')[]) {
  const asked: string[] = [];
  vi.stubGlobal('fetch', (url: URL) => {
    asked.push(url.pathname);
    const a = answers.length > 1 ? answers.shift()! : answers[0]!;
    if (a === 'broken') return Promise.reject(new TypeError('Failed to fetch'));
    if (a === 'cut')
      return Promise.resolve({
        ok: true,
        status: 200,
        arrayBuffer: () => Promise.reject(new TypeError('network error')),
      });
    return Promise.resolve(new Response('bytes', { status: a }));
  });
  return asked;
}
const text = (b: ArrayBuffer) => new TextDecoder().decode(b);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('document', { baseURI: 'http://host/game/' });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('downloads', () => {
  it('ask again twice after a fault of the host', async () => {
    const asked = host(429, 503, 200);
    const p = httpFetcher('holes/a/height.bin');
    await vi.runAllTimersAsync();
    expect(text(await p)).toBe('bytes');
    expect(asked).toEqual(Array(3).fill('/game/holes/a/height.bin'));
  });

  it('ask again when the line was dead', async () => {
    const asked = host('broken', 200);
    const p = httpFetcher('a.bin');
    await vi.runAllTimersAsync();
    expect(text(await p)).toBe('bytes');
    expect(asked.length).toBe(2);
  });

  it('ask again when the line breaks in the middle of a file', async () => {
    const asked = host('cut', 200);
    const p = httpFetcher('a.bin');
    await vi.runAllTimersAsync();
    expect(text(await p)).toBe('bytes');
    expect(asked.length).toBe(2);
  });

  it('give up after that, and at once when the file is not there', async () => {
    const down = host('broken');
    const p = httpFetcher('a.bin').catch((e: Error) => e.message);
    await vi.runAllTimersAsync();
    expect(await p).toBe('Failed to fetch');
    expect(down.length).toBe(3);
    const none = host(404);
    await expect(httpFetcher('a.bin')).rejects.toThrow('HTTP 404');
    expect(none.length).toBe(1);
  });

  it('wait a little longer each time', async () => {
    const at: number[] = [];
    const p = again(() => (at.push(Date.now()), Promise.reject(new Error('no')))).catch(() => 'no');
    await vi.runAllTimersAsync();
    expect(await p).toBe('no');
    expect(at.map((t) => t - at[0]!)).toEqual([0, 500, 2500]);
  });

  it('do not leave a model out for the whole visit', async () => {
    const asked = host('broken');
    const first = loadModel('golfer').catch(() => 'failed');
    // While it is on its way everybody shares it.
    expect(loadModel('golfer')).toBe(loadModel('golfer'));
    await vi.runAllTimersAsync();
    expect(await first).toBe('failed');
    const before = asked.length;
    const second = loadModel('golfer').catch(() => 'failed');
    await vi.runAllTimersAsync();
    await second;
    expect(asked.length).toBeGreaterThan(before);
  });
});
