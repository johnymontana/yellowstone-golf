import * as THREE from 'three';
import type { Fetcher } from '../course/hole.ts';
import { again, httpFetcher, load } from '../course/hole.ts';
import { DETAIL, type GroundAssets, type GroundTextures } from './terrain.ts';
import { Heightfield } from '../course/heightfield.ts';
import { planes8 } from '../course/planes.ts';
import type { HoleJson } from '../course/types.ts';
import type { Quality } from './quality.ts';

const tex = new THREE.TextureLoader();
const url = (p: string) => new URL(p, document.baseURI).href;

export async function photo(path: string, anisotropy: number): Promise<THREE.Texture> {
  const t = await again(() => tex.loadAsync(url(path)));
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}

/** Pixels of an image file, read back through a canvas. */
async function pixels(path: string): Promise<ImageData> {
  const b = await createImageBitmap(await load(path, (r) => r.blob()), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(b.width, b.height);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(b, 0, 0);
  b.close();
  return g.getImageData(0, 0, c.width, c.height);
}

/** The ground detail strips (tools/textures/ground.py) as two texture arrays. */
export async function groundTextures(q: Quality): Promise<GroundTextures> {
  const s = q.detailSize;
  const [c, n, r] = await Promise.all(['color', 'surface', 'relief'].map((f) => pixels(`textures/ground-${s}-${f}.webp`)));
  const color = c!.data;
  const normal = n!.data;
  const relief = r!.data;
  for (let i = 0; i < relief.length; i += 4) {
    color[i + 3] = relief[i]!;
    normal[i + 3] = relief[i + 1]!;
  }
  const make = (d: Uint8ClampedArray) => {
    const t = new THREE.DataArrayTexture(new Uint8Array(d.buffer as ArrayBuffer), s, s, DETAIL.length);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = q.anisotropy;
    t.needsUpdate = true;
    return t;
  };
  return { color: make(color), normal: make(normal) };
}

/** What the ground of a hole is made of. Forest, grass and steam take their share from here too, so nothing is fetched or decoded twice. */
export interface Land extends Omit<GroundAssets, 'detail'> {
  /** The aerial photograph in memory, `SMALL` pixels wide. */
  small: ImageData;
}
const SMALL = 512;

async function shrink(photo: THREE.Texture): Promise<ImageData> {
  const b = await createImageBitmap(photo.image as HTMLImageElement, { resizeWidth: SMALL, resizeHeight: SMALL, resizeQuality: 'medium' });
  const g = new OffscreenCanvas(SMALL, SMALL).getContext('2d', { willReadFrequently: true })!;
  g.drawImage(b, 0, 0, SMALL, SMALL);
  b.close();
  return g.getImageData(0, 0, SMALL, SMALL);
}

export async function landOf(hole: HoleJson, q: Quality, get: Fetcher = httpFetcher, onPart: () => void = () => {}): Promise<Land> {
  const at = `holes/${hole.id}/`;
  const seen = <T>(p: Promise<T>): Promise<T> => p.then((v) => (onPart(), v));
  const ring = async (k: 'ring4' | 'ring32' | 'ring128') => {
    const c = hole.rings[k];
    const [field, p] = await Promise.all([get(`${at}${k}.bin`).then((b) => Heightfield.decode(b, c, c.size)), photo(`${at}${k}.webp`, q.anisotropy)]);
    return { field, photo: p };
  };
  const [[p, small], ring4, ring32, ring128, ringLight, ringWater] = await Promise.all([
    seen(photo(`${at}albedo.webp`, q.anisotropy).then(async (t) => [t, await shrink(t)] as const)),
    seen(ring('ring4')),
    seen(ring('ring32')),
    hole.rings.ring128 ? seen(ring('ring128')) : null,
    get(`${at}ringlight.bin`).then((b) => planes8(b, 512, 4)),
    hole.rings.ring128 ? get(`${at}ringwater.bin`).then((b) => planes8(b, 512, 4)) : [0, 0, 0, 255].map((v) => new Uint8Array(512 * 512).fill(v)),
  ]);
  return { photo: p, small, ring4, ring32, ring128, ringLight, ringWater };
}
