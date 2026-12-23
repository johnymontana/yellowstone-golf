import * as THREE from 'three';
import type { Fetcher } from '../course/hole.ts';
import { httpFetcher } from '../course/hole.ts';
import { DETAIL, type GroundAssets, type GroundTextures } from './terrain.ts';
import { Heightfield } from '../course/heightfield.ts';
import { planes8 } from '../course/planes.ts';
import type { HoleJson } from '../course/types.ts';
import type { Quality } from './quality.ts';

const tex = new THREE.TextureLoader();
const url = (p: string) => new URL(p, document.baseURI).href;

export async function photo(path: string, anisotropy: number): Promise<THREE.Texture> {
  const t = await tex.loadAsync(url(path));
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}

/** Pixels of an image file, read back through a canvas. */
async function pixels(path: string): Promise<ImageData> {
  const b = await createImageBitmap(await (await fetch(url(path))).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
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

export async function groundAssets(hole: HoleJson, detail: GroundTextures, q: Quality, get: Fetcher = httpFetcher): Promise<GroundAssets> {
  const at = `holes/${hole.id}/`;
  const ring = async (k: 'ring4' | 'ring32' | 'ring128') => {
    const c = hole.rings[k];
    const [field, p] = await Promise.all([get(`${at}${k}.bin`).then((b) => Heightfield.decode(b, c, c.size)), photo(`${at}${k}.webp`, q.anisotropy)]);
    return { field, photo: p };
  };
  const [p, ring4, ring32, ring128, ringLight, ringWater] = await Promise.all([
    photo(`${at}albedo.webp`, q.anisotropy),
    ring('ring4'),
    ring('ring32'),
    hole.rings.ring128 ? ring('ring128') : null,
    get(`${at}ringlight.bin`).then((b) => planes8(b, 512, 4)),
    hole.rings.ring128 ? get(`${at}ringwater.bin`).then((b) => planes8(b, 512, 4)) : [0, 0, 0, 255].map((v) => new Uint8Array(512 * 512).fill(v)),
  ]);
  return { photo: p, ring4, ring32, ring128, ringLight, ringWater, detail };
}
