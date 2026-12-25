import * as THREE from 'three';
import type { Fetcher } from '../course/hole.ts';
import { load, loadBy } from '../course/files.ts';
import { httpFetcher } from '../course/hole.ts';
import { DETAIL, type GroundAssets, type GroundTextures } from './terrain.ts';
import { Heightfield } from '../course/heightfield.ts';
import { planes8 } from '../course/planes.ts';
import type { HoleJson } from '../course/types.ts';
import type { Quality } from './quality.ts';
import { sheetsFor } from './rock.ts';
import { rockSheets } from './rock-sheets.ts';
import { sectorOf } from './sector.ts';

const tex = new THREE.TextureLoader();

export async function photo(path: string, anisotropy: number): Promise<THREE.Texture> {
  const t = await loadBy(path, (url) => tex.loadAsync(url));
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}

/** Pixels of an image file, read back through a canvas. */
export async function pixels(path: string): Promise<ImageData> {
  const b = await createImageBitmap(await load(path, (r) => r.blob()), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  const c = new OffscreenCanvas(b.width, b.height);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(b, 0, 0);
  b.close();
  return g.getImageData(0, 0, c.width, c.height);
}

/** The ground detail strips (tools/textures/ground.py) as one texture array. */
export interface Detail extends GroundTextures {
  /** Only the colours are there at first, and small: from afar nothing else shows. This fetches the rest, once. */
  sharpen(): Promise<void>;
}
const ROUGH = 512;

export async function groundTextures(q: Quality): Promise<Detail> {
  const s = q.detailSize;
  const strip = (f: string, size: number) => pixels(`textures/ground-${size}-${f}.webp`).then((i) => i.data);
  const fill = (d: Uint8Array<ArrayBuffer>, size: number) => {
    // The size may change, and the memory of a texture does not.
    sheets.dispose();
    sheets.image = { data: d, width: size, height: size, depth: DETAIL.length * 2 };
    sheets.needsUpdate = true;
  };
  const sheets = new THREE.DataArrayTexture();
  sheets.wrapS = sheets.wrapT = THREE.RepeatWrapping;
  sheets.minFilter = THREE.LinearMipmapLinearFilter;
  sheets.magFilter = THREE.LinearFilter;
  sheets.generateMipmaps = true;
  sheets.anisotropy = q.anisotropy;
  let first: Uint8ClampedArray<ArrayBuffer> | null = await strip('color', ROUGH);
  const flat = new Uint8Array(first.length * 2);
  // Level, and as high, rough and open as the strips are on average.
  for (let i = 0; i < flat.length; i++) flat[i] = [128, 128, 190, 219][i % 4]!;
  flat.set(first);
  for (let i = 3; i < first.length; i += 4) flat[i] = 112;
  fill(flat, ROUGH);
  if (s !== ROUGH) first = null;

  let coming: Promise<void> | null = null;
  const rest = async () => {
    const [c, n, relief] = await Promise.all([
      first ?? strip('color', s),
      strip('surface', s),
      strip('relief', s),
    ]);
    const all = new Uint8Array(c.length * 2);
    all.set(c);
    all.set(n, c.length);
    for (let i = 0; i < relief.length; i += 4) {
      all[i + 3] = relief[i]!;
      all[c.length + i + 3] = relief[i + 1]!;
    }
    fill(all, s);
    first = null;
  };
  return {
    sheets,
    sharpen: () =>
      (coming ??= rest().catch((e: unknown) => {
        // The next hole asks again.
        coming = null;
        throw e;
      })),
  };
}

/** What the ground of a hole is made of. Forest, grass and steam take their share from here too, so nothing is fetched or decoded twice. */
export interface Land extends Omit<GroundAssets, 'detail'> {
  /** The aerial photograph in memory, `SMALL` pixels wide. */
  small: ImageData;
}
const SMALL = 512;

async function shrink(photo: THREE.Texture): Promise<ImageData> {
  const b = await createImageBitmap(photo.image as HTMLImageElement, {
    resizeWidth: SMALL,
    resizeHeight: SMALL,
    resizeQuality: 'medium',
  });
  const g = new OffscreenCanvas(SMALL, SMALL).getContext('2d', { willReadFrequently: true })!;
  g.drawImage(b, 0, 0, SMALL, SMALL);
  b.close();
  return g.getImageData(0, 0, SMALL, SMALL);
}

export async function landOf(
  hole: HoleJson,
  q: Quality,
  get: Fetcher = httpFetcher,
  onPart: () => void = () => {},
): Promise<Land> {
  const at = `holes/${hole.id}/`;
  const seen = <T>(p: Promise<T>): Promise<T> => p.then((v) => (onPart(), v));
  const ring = async (k: 'ring4' | 'ring32' | 'ring128') => {
    const c = hole.rings[k];
    const [field, p] = await Promise.all([
      get(`${at}${k}.bin`).then((b) => Heightfield.decode(b, c, c.size)),
      photo(`${at}${k}.webp`, q.anisotropy),
    ]);
    return { field, photo: p };
  };
  const [[p, small], ring4, ring32, ring128, ringLight, ringWater, rock, sector] = await Promise.all([
    seen(photo(`${at}albedo.webp`, q.anisotropy).then(async (t) => [t, await shrink(t)] as const)),
    seen(ring('ring4')),
    seen(ring('ring32')),
    hole.rings.ring128 ? seen(ring('ring128')) : null,
    get(`${at}ringlight.bin`).then((b) => planes8(b, 512, 4)),
    hole.rings.ring128
      ? get(`${at}ringwater.bin`).then((b) => planes8(b, 512, 4))
      : [0, 0, 0, 255].map((v) => new Uint8Array(512 * 512).fill(v)),
    hole.rock?.length ? rockSheets(q, sheetsFor(hole.rock)) : null,
    sectorOf(hole, q, get, photo),
  ]);
  return { photo: p, small, ring4, ring32, ring128, ringLight, ringWater, rock, sector };
}
