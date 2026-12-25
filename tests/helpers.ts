import { readFile } from 'node:fs/promises';
import type { Fetcher } from '../src/course/hole.ts';

export const diskFetcher: Fetcher = async (path) => {
  const b = await readFile(new URL(`../public/${path}`, import.meta.url));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

export const holeIds = async (): Promise<string[]> =>
  (
    JSON.parse(await readFile(new URL('../public/holes/index.json', import.meta.url), 'utf8')) as {
      id: string;
    }[]
  ).map((h) => h.id);
