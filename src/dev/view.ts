/**
 * Development viewer: /src/dev/view.html?hole=<id>&tier=high&cam=x,z,up&look=x,z,up[&fov=46]
 *   &with=forest,golfer  actors to load     &steps=120  world steps before drawing
 * `up` is metres above the ground at that point. window.view renders on demand for screenshots.
 */
import { Hole } from '../course/hole.ts';
import { World, type Actor } from '../render/world.ts';
import type { Tier } from '../render/quality.ts';

const p = new URLSearchParams(location.search);
const w = await World.create(document.querySelector('canvas')!, (p.get('tier') as Tier) ?? 'high');
await w.sharpen();
const hole = await Hole.load(p.get('hole') ?? 'midway');
await w.setHole(hole);
/** &with=forest,steam loads src/render/<name>.ts and adds what its create(world) returns. */
const actors: Record<string, Actor> = {};
for (const name of p.get('with')?.split(',').filter(Boolean) ?? []) {
  const m = (await import(`../render/${name}.ts`)) as { create(w: World): Promise<Actor> };
  w.add((actors[name] = await m.create(w)));
}

function shot(cam: number[], look: number[], fov = 46): void {
  const g = hole.ground;
  const [x, z, up] = cam as [number, number, number];
  const [lx, lz, lu] = look as [number, number, number];
  w.camera.fov = fov;
  w.camera.updateProjectionMatrix();
  w.camera.position.set(x, g.height(x, z) + up, z);
  w.camera.lookAt(lx, g.height(lx, lz) + lu, lz);
  w.focus.set(x + (lx - x) * 0.1, g.height(x, z), z + (lz - z) * 0.1);
  // A few steps, so things that ease in or fall into place have done so.
  for (let i = 0; i < Number(p.get('steps') ?? 2); i++) w.update(1 / 60);
  w.render();
}
const nums = (k: string, d: number[]) => p.get(k)?.split(',').map(Number) ?? d;
const tee = Object.values(hole.json.tees)[0]!;
const pin = hole.json.pins[0]!;
shot(nums('cam', [...tee.at, 2.2]), nums('look', [pin[0], pin[1], 1]), Number(p.get('fov') ?? 46));
Object.assign(window, {
  view: {
    w,
    hole,
    shot,
    actors,
    info: () => ({ exposure: w.post.exposure, ...w.renderer.info.render, ...w.renderer.info.memory }),
  },
});
