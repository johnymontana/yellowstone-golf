import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Hole } from '../src/course/hole.ts';
import { planes8 } from '../src/course/planes.ts';
import { Surface } from '../src/course/surfaces.ts';
import type { XZ } from '../src/course/types.ts';
import { afterglow, dimples, sample, touch } from '../src/render/ball.ts';
import { flight, travel } from '../src/render/effects.ts';
import { lip } from '../src/render/course.ts';
import { plan, polyArea } from '../src/render/course-lodges.ts';
import { Builder } from '../src/render/course-parts.ts';
import { fit, lineWidth } from '../src/render/course-sign.ts';
import { clip, layDecks, resample } from '../src/render/course-walks.ts';
import { diskFetcher, holeIds } from './helpers.ts';

// Some of these look at every metre of every hole, and there are eighteen.
vi.setConfig({ testTimeout: 120_000 });

describe('ball', () => {
  it('has 332 dimples, evenly spread', () => {
    const d = dimples();
    expect(d).toHaveLength(332);
    for (let i = 0; i < d.length; i++) {
      let near = Infinity;
      for (let j = 0; j < d.length; j++)
        if (i !== j)
          near = Math.min(near, Math.hypot(d[i]![0] - d[j]![0], d[i]![1] - d[j]![1], d[i]![2] - d[j]![2]));
      expect(near).toBeGreaterThan(0.16);
      expect(near).toBeLessThan(0.24);
    }
  });

  it('moves in a straight line between two samples and stops at the ends', () => {
    const track = new Float32Array([0, 1, 2, 3, 1 / 120, 2, 4, 6]);
    const v = new THREE.Vector3();
    expect(sample(track, 0.5 / 120, v).toArray()).toEqual([1.5, 3, 4.5]);
    expect(sample(track, -1, v).toArray()).toEqual([1, 2, 3]);
    expect(sample(track, 9, v).toArray()).toEqual([2, 4, 6]);
  });

  it('ends the line in the air at the first touch of the ground and lets go of it at once', () => {
    const e = (t: number, kind: 'canopy' | 'bounce') => ({
      t,
      kind,
      at: [0, 0, 0] as [number, number, number],
      speed: 1,
      surface: 0 as const,
    });
    expect(
      touch({ duration: 9, events: [e(0.05, 'bounce'), e(1, 'canopy'), e(4, 'bounce'), e(5, 'bounce')] }),
    ).toBe(4);
    expect(touch({ duration: 3, events: [] })).toBe(3);
    expect(afterglow(-2)).toBe(1);
    expect(afterglow(0)).toBe(1);
    // By the second bounce it would stand beside the ball like a stick.
    expect(afterglow(0.4)).toBe(0);
  });
});

describe('spray', () => {
  it('falls at the pull of gravity when the air is thin, and slows down when it is not', () => {
    expect(flight(0, 5, 1e-4, 1)).toBeCloseTo(5 - 9.81 / 2, 2);
    // After a long fall the speed is the settling speed.
    expect(flight(0, 5, 4, 10) - flight(0, 5, 4, 11)).toBeCloseTo(9.81 / 4, 3);
    expect(travel(8, 2, 100)).toBeCloseTo(4, 5);
  });
});

describe('sign', () => {
  it('fits any hole name on the board', () => {
    for (const s of ['Midway', 'Grand Canyon of the Yellowstone', 'Par 5   612 yards', '1']) {
      const h = fit(s, 400, 90);
      expect(h).toBeLessThanOrEqual(90);
      expect((lineWidth(s) * h) / 10).toBeLessThanOrEqual(400.001);
    }
  });
});

describe('footprints', () => {
  it('covers an L with two blocks and nothing outside it, whichever way it is turned', () => {
    const l: XZ[] = [
      [0, 0],
      [20, 0],
      [20, 8],
      [8, 8],
      [8, 18],
      [0, 18],
      [0, 0],
    ];
    for (const a of [0, 0.4, 1.3]) {
      const c = Math.cos(a);
      const s = Math.sin(a);
      const p = l.map(([x, z]): XZ => [x * c - z * s, x * s + z * c]);
      const q = plan(p);
      expect(q.blocks).toHaveLength(2);
      expect(q.area).toBeCloseTo(polyArea(l), 3);
      for (let x = 0.5; x < 20; x++) {
        for (let z = 0.5; z < 18; z++) {
          const w: XZ = [x * c - z * s, x * s + z * c];
          const u = w[0] * q.ax[0] + w[1] * q.ax[1];
          const v = -w[0] * q.ax[1] + w[1] * q.ax[0];
          const covered = q.blocks.some((b) => u > b.u0 && u < b.u1 && v > b.v0 && v < b.v1);
          expect(covered, `${x}, ${z}`).toBe(z < 8 || x < 8);
        }
      }
    }
  });
});

describe('walks', () => {
  it('steps evenly along a line and clips it to the square', () => {
    const r = resample(
      [
        [0, 0],
        [10, 0],
        [10, 10],
      ],
      0.5,
    );
    for (let i = 1; i < r.length; i++)
      expect(Math.hypot(r[i]!.x - r[i - 1]!.x, r[i]!.z - r[i - 1]!.z)).toBeLessThan(0.51);
    const c = clip(
      [
        [-20, 0],
        [20, 0],
        [20, 5],
        [0, 5],
      ],
      10,
    );
    expect(c).toHaveLength(2);
    for (const l of c)
      for (const [x, z] of l) expect(Math.max(Math.abs(x), Math.abs(z))).toBeLessThanOrEqual(10.001);
  });

  it('keeps every deck above the ground and within reach of it, on every hole', async () => {
    for (const id of await holeIds()) {
      const hole = await Hole.load(id, diskFetcher);
      const { decks, roads, find } = layDecks(hole);
      for (const d of decks) {
        let steep = 0;
        for (let i = 0; i < d.n; i++) {
          expect(d.y[i]! - d.ground[i]!, `${id} deck at ${d.x[i]}, ${d.z[i]}`).toBeGreaterThan(0);
          if (i) steep = Math.max(steep, Math.abs(d.y[i]! - d.y[i - 1]!));
          if (d.use[i] && i % 50 === 25) expect(find(d.x[i]!, d.z[i]!)).toBeGreaterThan(d.ground[i]!);
        }
        // Planks are 15 cm apart; on a cliff the walk is a stair, and its risers must be climbable.
        expect(steep, `${id} step`).toBeLessThan(0.24);
      }
      for (const r of roads) for (const p of r.pts) expect(p.y, `${id} road bridge`).toBeGreaterThan(p.bed);
    }
  });
});

describe('the edge of a bunker', () => {
  it('is cut no higher than the turf behind it, on banks too, and faces the sand', async () => {
    for (const id of await holeIds()) {
      const hole = await Hole.load(id, diskFetcher);
      hole.json.bunkers.forEach((poly, k) => {
        const sod = new Builder(new THREE.Vector3());
        const { tufts } = lip(hole, poly, k, 1, sod);
        // The bank of a wash runs for hundreds of metres: what grows on it is drawn a stretch at a time.
        for (const { matrices: m } of tufts)
          for (let i = 0; i < m.length; i += 160)
            expect(Math.hypot(m[i + 12]! - m[12]!, m[i + 14]! - m[14]!), `${id} bunker ${k}`).toBeLessThan(
              40,
            );
        let high = 0;
        for (let i = 0; i < sod.pos.length; i += 6)
          high = Math.max(high, sod.pos[i + 1]! - hole.ground.height(sod.pos[i]!, sod.pos[i + 2]!));
        expect(high, `${id} bunker ${k}`).toBeLessThan(0.03);
        // Both corners of a stretch, and the way it looks.
        let away = 0;
        for (let i = 0; i < sod.idx.length; i += 6) {
          const [a, b, c] = [0, 1, 2].map((n) =>
            new THREE.Vector3().fromArray(sod.pos, sod.idx[i + n]! * 3),
          ) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
          const n = b.clone().sub(a).cross(c.clone().sub(a)).setY(0).normalize();
          if (hole.surfaceAt(a.x + n.x * 0.4, a.z + n.z * 0.4) !== Surface.sand) away++;
        }
        expect(away / Math.max(sod.idx.length / 6, 1), `${id} bunker ${k}`).toBeLessThan(0.05);
      });
    }
  });
});

describe('the baked land', () => {
  it('has water where the aerial photo shows it, and none on flat mats and pans of sinter', async () => {
    const places: Record<string, [number, number, 'dry' | 'cold' | 'hot'][]> = {
      // The lobe of Grand Prismatic's mat, the terrace south of Excelsior, and the two pools themselves.
      midway: [
        [-196, 60, 'dry'],
        [-86, -78, 'dry'],
        [-240, 14, 'hot'],
        [-125, -130, 'hot'],
      ],
      // A pan in the Porcelain Basin; the turquoise lake west of it and the milky pool north of it.
      norris: [
        [-332, -475, 'dry'],
        [-487, -389, 'cold'],
        [-4, -293, 'hot'],
      ],
      // The Three Sisters.
      'upper-basin': [[-409, 245, 'hot']],
    };
    for (const [id, list] of Object.entries(places)) {
      const hole = await Hole.load(id, diskFetcher);
      for (const [x, z, want] of list) {
        const s = hole.surfaceAt(x, z);
        expect(
          s === Surface.water ? 'cold' : s === Surface.hotwater ? 'hot' : 'dry',
          `${id} ${x}, ${z}`,
        ).toBe(want);
      }
    }
    // The pan at Norris goes on beyond the square, eight metres a cell. Hayden's river does too, and that is water.
    for (const [id, x, z, wet] of [
      ['norris', -292, -560, false],
      ['hayden', 684, 836, true],
    ] as const) {
      const [ring] = await planes8(await diskFetcher(`holes/${id}/ringwater.bin`), 512, 4);
      expect(ring![Math.floor(z / 8 + 256) * 512 + Math.floor(x / 8 + 256)]! > 128, `${id} ${x}, ${z}`).toBe(
        wet,
      );
    }
  });

  it('grows no forest in the lakes around the holes', async () => {
    for (const id of await holeIds()) {
      const [canopy] = await planes8(await diskFetcher(`holes/${id}/canopy4.bin`), 512, 1);
      const [water] = await planes8(await diskFetcher(`holes/${id}/ringwater.bin`), 512, 4);
      let wet = 0;
      for (let i = 0; i < canopy!.length; i++) if (water![i]! > 128 && canopy![i]! > 0) wet++;
      expect(wet, id).toBe(0);
    }
  });

  it('has one strip of asphalt along the roads of a hole that is about a road', async () => {
    let looked = 0;
    for (const id of await holeIds()) {
      const hole = await Hole.load(id, diskFetcher);
      if (!hole.json.asphalt) continue;
      const paved = (x: number, z: number) => hole.natural(x, z) === Surface.paved;
      const deck = hole.json.landmarks!.flatMap((l) => (l.model === 'viaduct' ? (l.line ?? []) : []));
      let gaps = 0;
      for (const road of hole.json.roads.filter((r) => r.kind === 'secondary'))
        for (const { x, z } of resample(road.pts, 10)) {
          // The viaduct carries the road over ground that is none, and the map draws it up to 6 m beside its bed.
          if (
            Math.max(Math.abs(x), Math.abs(z)) > 495 ||
            deck.some((p) => Math.hypot(p[0] - x, p[1] - z) < 30)
          )
            continue;
          looked++;
          let near = false;
          for (let dx = -6; dx <= 6; dx++) for (let dz = -6; dz <= 6; dz++) near ||= paved(x + dx, z + dz);
          if (!near) gaps++;
        }
      expect(gaps, id).toBe(0);
    }
    expect(looked).toBeGreaterThan(50);
  });

  it('carries no slur and none of the known slips in a name', async () => {
    const bad = /chinam[ae]n|squaw|negro|papoose|redskin|\bStaem\b|\bScissor Springs|BlueLemon/i;
    for (const id of await holeIds()) {
      for (const file of ['hole.json', 'map.json'])
        expect(
          new TextDecoder().decode(await diskFetcher(`holes/${id}/${file}`)).match(bad)?.[0],
          `${id}/${file}`,
        ).toBeUndefined();
      const map = JSON.parse(new TextDecoder().decode(await diskFetcher(`holes/${id}/map.json`))) as {
        labels: { k: string; t: string; p?: XZ }[];
      };
      // The same name twice within a few steps is one place mapped twice.
      const at = map.labels.filter((l) => l.p);
      for (const a of at)
        for (const b of at)
          if (a !== b && a.t === b.t)
            expect(Math.hypot(a.p![0] - b.p![0], a.p![1] - b.p![1]), `${id} ${a.t}`).toBeGreaterThan(60);
    }
  });
});
