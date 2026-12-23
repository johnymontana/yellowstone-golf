import { Heightfield } from './heightfield.ts';
import { planes8 } from './planes.ts';
import { Surface, type SurfaceId } from './surfaces.ts';
import { TreeSet } from './trees.ts';
import type { HoleJson, TeeId, XZ } from './types.ts';

/** Returns the bytes of a file under public/, e.g. "holes/x/hole.json". Injected so Node tests can read from disk. */
export type Fetcher = (path: string) => Promise<ArrayBuffer>;

declare const __PACKED__: boolean | undefined;
/** Set by `npm run build:packed`, for hosts that serve only web formats: .bin and .glb come as base64 in JSON. */
const packed = typeof __PACKED__ !== 'undefined' && __PACKED__;
/** All .bin files of the hole asked for last; tools/pack.mjs puts them in one file. */
let crate: { at: string; files: Promise<Record<string, string>> } | null = null;

/** A fault that asking again will not mend. */
class Refused extends Error {}
/** Answers of a host that is only slow or asked too often. */
const BUSY = [408, 429];
/** Pauses before asking again, milliseconds. */
const PAUSES = [500, 2000];

/** Phones lose their connection for a moment all the time: what failed is asked for twice more. */
export async function again<T>(f: () => Promise<T>, pauses: readonly number[] = PAUSES): Promise<T> {
  for (const pause of pauses) {
    try {
      return await f();
    } catch (e) {
      if (e instanceof Refused) throw e;
      await new Promise((r) => setTimeout(r, pause));
    }
  }
  return f();
}

/** A file under public/, read as `read` says; the connection may also break while reading. */
export const load = <T>(path: string, read: (r: Response) => Promise<T>): Promise<T> =>
  again(async () => {
    const r = await fetch(new URL(path, document.baseURI));
    if (!r.ok) throw new (r.status < 500 && !BUSY.includes(r.status) ? Refused : Error)(`${path}: HTTP ${r.status}`);
    return read(r);
  });

const getJson = <T>(path: string): Promise<T> => load(path, (r) => r.json() as Promise<T>);

async function unpack(path: string): Promise<ArrayBuffer> {
  const [, dir, name] = /^(holes\/[^/]+)\/(.+)$/.exec(path) ?? [];
  let text: string | undefined;
  if (dir) {
    if (crate?.at !== dir) {
      const files = getJson<Record<string, string>>(`${dir}/data.json`);
      crate = { at: dir, files };
      // A failed download is asked for again.
      files.catch(() => void (crate?.files === files && (crate = null)));
    }
    text = (await crate.files)[name!];
  } else text = (await getJson<{ base64: string }>(`${path}.json`)).base64;
  if (text === undefined) throw new Error(`${path}: not in the pack`);
  const s = atob(text);
  const b = new Uint8Array(s.length);
  for (let k = 0; k < b.length; k++) b[k] = s.charCodeAt(k);
  return b.buffer;
}

export const httpFetcher: Fetcher = (path) => (packed && /\.(bin|glb)$/.test(path) ? unpack(path) : load(path, (r) => r.arrayBuffer()));

export type MaskName = 'fairway' | 'green' | 'sand' | 'tee';
const MASKS: MaskName[] = ['fairway', 'green', 'sand', 'tee'];
/** Width of the collar around a green and of the first cut along a fairway, metres. */
export const FRINGE = 1.2;
export const FIRST_CUT = 3;

/** Everything the simulation needs to know about one hole. No rendering types here. */
export class Hole {
  readonly json: HoleJson;
  readonly ground: Heightfield;
  readonly trees: TreeSet;
  /** Cells per side of the 1 m rasters. */
  readonly n: number;
  /** Signed distance planes, see bake.py: 128 = edge, 16 steps per metre, inside > 128. */
  readonly masks: Record<MaskName, Uint8Array>;
  /** forest litter, living grass, thermal ground, bare rock */
  readonly cover: Uint8Array[];
  /** sun visibility, sky visibility, water */
  readonly light: Uint8Array[];
  readonly surface: Uint8Array;

  constructor(json: HoleJson, ground: Heightfield, trees: TreeSet, masks: Uint8Array[], cover: Uint8Array[], light: Uint8Array[], surface: Uint8Array) {
    this.json = json;
    this.ground = ground;
    this.trees = trees;
    this.n = json.size;
    this.masks = Object.fromEntries(MASKS.map((k, i) => [k, masks[i]!])) as Record<MaskName, Uint8Array>;
    this.cover = cover;
    this.light = light;
    this.surface = surface;
  }

  /** `onJson` hears of the hole first, for what can be fetched beside the rest. */
  static async load(id: string, get: Fetcher = httpFetcher, onJson: (json: HoleJson) => void = () => {}): Promise<Hole> {
    const at = (f: string) => get(`holes/${id}/${f}`);
    const json = JSON.parse(new TextDecoder().decode(await at('hole.json'))) as HoleJson;
    onJson(json);
    const n = json.size;
    const [ground, trees, masks, cover, light, surface] = await Promise.all([
      at('height.bin').then((b) => Heightfield.decode(b, json.height, n)),
      at('trees.bin').then((b) => TreeSet.decode(b, n)),
      at('masks.bin').then((b) => planes8(b, n, 4)),
      at('cover.bin').then((b) => planes8(b, n, 4)),
      at('light.bin').then((b) => planes8(b, n, 3)),
      at('surface.bin').then((b) => planes8(b, n, 1)),
    ]);
    // The bake counts open sky only. Light also bounces between trunks, litter and lit crowns: under trees it stays above a quarter.
    const sky = light[1]!;
    for (let i = 0; i < sky.length; i++) sky[i] = 68 + sky[i]! * 0.7334;
    return new Hole(json, ground, trees, masks, cover, light, surface[0]!);
  }

  /** Bilinear sample of a 1 m plane (values sit at cell centres). */
  plane(p: Uint8Array, x: number, z: number): number {
    const n = this.n;
    const u = Math.min(Math.max(x + n / 2 - 0.5, 0), n - 1.001);
    const v = Math.min(Math.max(z + n / 2 - 0.5, 0), n - 1.001);
    const i = Math.floor(u);
    const j = Math.floor(v);
    const a = u - i;
    const b = v - j;
    const o = j * n + i;
    return (p[o]! * (1 - a) + p[o + 1]! * a) * (1 - b) + (p[o + n]! * (1 - a) + p[o + n + 1]! * a) * b;
  }

  /** Signed distance to the edge of a mown or built shape in metres, positive inside. Saturates near ±8 m. */
  distance(m: MaskName, x: number, z: number): number {
    return (this.plane(this.masks[m], x, z) - 128) / 16;
  }

  natural(x: number, z: number): SurfaceId {
    const n = this.n;
    const i = Math.min(Math.max(Math.floor(x + n / 2), 0), n - 1);
    const j = Math.min(Math.max(Math.floor(z + n / 2), 0), n - 1);
    return this.surface[j * n + i] as SurfaceId;
  }

  surfaceAt(x: number, z: number): SurfaceId {
    const g = this.distance('green', x, z);
    if (g > 0) return Surface.green;
    if (this.distance('sand', x, z) > 0) return Surface.sand;
    if (g > -FRINGE) return Surface.fringe;
    if (this.distance('tee', x, z) > 0) return Surface.tee;
    const f = this.distance('fairway', x, z);
    if (f > 0) return Surface.fairway;
    const s = this.natural(x, z);
    if (f > -FIRST_CUT && s !== Surface.water && s !== Surface.hotwater) return Surface.firstCut;
    // The mask saturates at -8 m, so rough is what surrounds mown turf up to there.
    if ((f > -7.9 || g > -7.9) && (s === Surface.meadow || s === Surface.sage || s === Surface.forest)) return Surface.rough;
    return s;
  }

  get teeIds(): TeeId[] {
    return Object.keys(this.json.tees) as TeeId[];
  }
}

/** Compass heading from a to b, degrees. */
export const heading = (a: XZ, b: XZ) => ((Math.atan2(b[0] - a[0], -(b[1] - a[1])) * 180) / Math.PI + 360) % 360;
/** Unit step (dx, dz) along a compass heading. */
export const along = (deg: number): XZ => [Math.sin((deg * Math.PI) / 180), -Math.cos((deg * Math.PI) / 180)];

export const YARD = 0.9144;
export const FOOT = 0.3048;
