import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { Hole } from '../src/course/hole.ts';
import { Surface } from '../src/course/surfaces.ts';
import { flocks } from '../src/render/birds.ts';
import { Herd, site, SPECIES } from '../src/render/wildlife-herd.ts';
import { Rig, type RigData } from '../src/render/wildlife-motion.ts';

const root = new URL('../public/', import.meta.url);
const holes = [
  'hayden',
  'lamar',
  'lower-falls',
  'mammoth',
  'upper-basin',
  'washburn',
  'west-thumb',
  'midway',
  'norris',
].filter((h) => existsSync(new URL(`holes/${h}/hole.json`, root)));
const load = (id: string) =>
  Hole.load(id, (p) => {
    const b = readFileSync(new URL(p, root));
    return Promise.resolve(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
  });
function rigs(species: string): Rig[] {
  const b = readFileSync(new URL(`models/animal-${species}.glb`, root));
  const j = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString()) as {
    nodes: { name: string; extras?: { rig?: RigData } }[];
  };
  return SPECIES[species]!.kinds.map(
    (k) => new Rig(j.nodes.find((n) => n.name === `${k.name}_0`)!.extras!.rig!),
  );
}
const shut = new Set<number>([
  Surface.green,
  Surface.tee,
  Surface.sand,
  Surface.hotwater,
  Surface.mat,
  Surface.boardwalk,
]);

describe.each(holes)('%s', (id) => {
  it('has its herds on grass, apart from each other, the same every time', async () => {
    const hole = await load(id);
    const land = site(hole);
    (hole.json.wildlife ?? []).forEach((h, i) => {
      if (!SPECIES[h.species]) return;
      const make = () =>
        new Herd(`${id}/${h.species}-${i}`, h.species, h.count, h.at, h.radius, rigs(h.species), land);
      const herd = make();
      expect(herd.animals.length).toBeGreaterThan(h.count * 0.7);
      const again = make();
      herd.animals.forEach((a, k) => {
        const b = a.body;
        expect([b.x, b.z]).toEqual([again.animals[k]!.body.x, again.animals[k]!.body.z]);
        expect(shut.has(hole.surfaceAt(b.x, b.z))).toBe(false);
        expect(hole.surfaceAt(b.x, b.z)).not.toBe(Surface.water);
        expect(Math.hypot(b.x - h.at[0], b.z - h.at[1])).toBeLessThan(h.radius * 1.6 + 6);
        for (const o of herd.animals)
          if (o !== a) expect(Math.hypot(o.body.x - b.x, o.body.z - b.z)).toBeGreaterThan(0.7);
      });
    });
  });

  it('keeps swimmers on the water, fliers in the air and cranes on their feet', async () => {
    const hole = await load(id);
    for (const f of flocks(hole)) {
      const want = (hole.json.wildlife ?? [])
        .filter((h) => h.species === (f.kind as string))
        .reduce((n, h) => n + h.count, 0);
      if (want) expect(f.birds.length).toBe(want);
      for (let t = 0; t < 180; t += 1 / 20) {
        for (const b of f.birds) {
          b.update(1 / 20);
          const g = hole.ground.height(b.x, b.z);
          if (f.kind === 'swan' || f.kind === 'pelican') expect(hole.surfaceAt(b.x, b.z)).toBe(Surface.water);
          else if (f.kind === 'crane') expect(Math.abs(b.y - g)).toBeLessThan(0.25);
          else expect(b.y - g).toBeGreaterThan(6);
          if (!Number.isFinite(b.x + b.y + b.z + b.psi)) throw new Error('lost');
        }
      }
    }
  }, 30000);
});

describe('a startled herd', () => {
  it('walks off to its new ground and grazes there', async () => {
    const hole = await load('hayden');
    const h = hole.json.wildlife!.find((w) => w.species === 'elk')!;
    const herd = new Herd('hayden/elk-0', 'elk', 12, h.at, h.radius, rigs('elk'), site(hole));
    const to: [number, number] = [h.at[0] + 40, h.at[1] + 10];
    herd.move(to, [h.at[0] - 20, h.at[1]]);
    let fast = 0;
    for (let t = 0; t < 150; t += 1 / 30) {
      const was = herd.animals.map((a) => [a.body.x, a.body.z]);
      herd.update(1 / 30);
      herd.animals.forEach((a, i) => {
        fast = Math.max(fast, Math.hypot(a.body.x - was[i]![0]!, a.body.z - was[i]![1]!) * 30);
        expect(shut.has(hole.surfaceAt(a.body.x, a.body.z))).toBe(false);
      });
    }
    expect(fast).toBeLessThan(3);
    expect(herd.moving).toBe(false);
    const n = herd.animals.length;
    const x = herd.animals.reduce((s, a) => s + a.body.x, 0) / n;
    const z = herd.animals.reduce((s, a) => s + a.body.z, 0) / n;
    expect(Math.hypot(x - to[0], z - to[1])).toBeLessThan(h.radius * 0.7);
  }, 30000);
});
