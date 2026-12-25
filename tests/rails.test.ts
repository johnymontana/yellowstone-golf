/** The rails of the timber tees: where somebody could fall, and never before what a player looks at. */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { onDeck } from '../src/course/decks.ts';
import type { Hole } from '../src/course/hole.ts';
import { sightOf } from '../src/game/sight.ts';
import { RAIL, along, edges, kerbs, length, rails, stairs } from '../src/render/deck-rails.ts';
import { PHONES, WIDE, allTees, settle } from './lens.ts';

const tees = (await allTees()).filter((t) => t.hole.ground.decks.length > 0);
const holes = [...new Set(tees.map((t) => t.hole))];

/** Points on posts and bars of all rails of a hole, a hand apart. */
function wood(hole: Hole): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (const d of hole.ground.decks) {
    const all = edges(hole, d);
    const steps = stairs(all);
    for (const k of all)
      for (const [p, q] of rails(hole, d, k, steps))
        for (let s = p; s <= q; s += 0.15)
          for (const y of [0.1, RAIL / 2, RAIL + 0.06]) {
            const [x, z] = onDeck(d, ...along(k, s, 0.055));
            out.push(new THREE.Vector3(x, d.y + y, z));
          }
  }
  return out;
}

describe('the rails of the timber tees', () => {
  it('leave ball, line, flag and sight free from every tee', () => {
    for (const hole of holes) {
      const all = wood(hole);
      const sight = sightOf(hole);
      for (const t of tees.filter((k) => k.hole === hole))
        for (const size of [...PHONES, ...WIDE]) {
          const { camera, screen } = settle(hole, t.ball, t.plan.plan.aimDeg, size);
          const [w, h] = size;
          const from = camera.position;
          const look = (x: number, y: number, z: number, name: string, room: number) => {
            const at = new THREE.Vector3(x, y, z);
            const p = screen(at);
            if (p.x < 0 || p.x > w || p.y < 0 || p.y > h) return;
            const far = at.distanceTo(from);
            const near = all.filter(
              (r) => r.distanceTo(from) < far - 0.3 && screen(r).distanceTo(p) < room && inFront(r),
            );
            expect(near.length, `${t.id}, ${t.tee}, ${size.join(' x ')}: ${name}`).toBe(0);
          };
          const ahead = camera.getWorldDirection(new THREE.Vector3());
          const inFront = (r: THREE.Vector3) => r.clone().sub(from).dot(ahead) > 0.2;
          look(t.ball[0], t.ball[1], t.ball[2], 'the ball', 22);
          look(t.pin[0], t.pin[1] + 2, t.pin[2], 'the flag', 14);
          if (sight) look(...sight.at, 'the sight', 14);
          const a = (t.plan.plan.aimDeg * Math.PI) / 180;
          for (const s of [25, 60, 120]) {
            const [x, z] = [t.ball[0] + Math.sin(a) * s, t.ball[2] - Math.cos(a) * s];
            look(x, t.ball[1], z, `the line at ${s} m`, 14);
          }
        }
    }
  });

  it('stand behind the player over a drop, never in front of him', () => {
    let high = 0;
    for (const hole of holes)
      for (const d of hole.ground.decks) {
        const all = edges(hole, d);
        const steps = stairs(all);
        for (const k of all) {
          const got = rails(hole, d, k, steps);
          if (k.name === 'front') expect(got).toEqual([]);
          for (const [p, q] of got) {
            expect(q - p).toBeGreaterThan(0.7);
            for (const s of [p, (p + q) / 2, q]) {
              const [x, z] = onDeck(d, ...along(k, s, 0.35));
              expect(d.y - hole.ground.bare(x, z)[0], `${hole.json.id}, ${d.id}`).toBeGreaterThan(0.5);
              expect(along(k, s, 0)[0], `${hole.json.id}, ${d.id}`).toBeLessThan(0.1);
            }
          }
          high += got.length;
          // Where no rail may stand, a log lies over the drop.
          if (k.name !== 'back' && !k.joined && Math.max(...k.drop) > 0.6 && !got.length)
            expect(kerbs(k, got, steps).length, `${hole.json.id}, ${d.id}, ${k.name}`).toBeGreaterThan(0);
          for (const [p, q] of kerbs(k, got, steps)) {
            expect(p).toBeGreaterThan(0);
            expect(q).toBeLessThan(length(k));
          }
        }
      }
    expect(high).toBeGreaterThan(holes.length);
  });
});
