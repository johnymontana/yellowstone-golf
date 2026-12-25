import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { BONES, Body, Rig, STYLES, type Intent, type RigData } from '../src/render/wildlife-motion.ts';

/** Rigs as shipped: read from the JSON chunk of the GLBs. */
function rigs(name: string): Record<string, RigData> {
  const b = readFileSync(new URL(`../public/models/animal-${name}.glb`, import.meta.url));
  const j = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString()) as {
    nodes: { name: string; extras?: { rig?: RigData } }[];
  };
  return Object.fromEntries(
    j.nodes.filter((n) => n.extras?.rig).map((n) => [n.name.replace(/_0$/, ''), n.extras!.rig!]),
  );
}
const idle: Intent = { speed: 0, psi: 0, graze: 0, alert: 0, look: 0, lie: 0, chew: 0 };
const hill = (x: number, z: number) => 100 + x * 0.12 - z * 0.08 + Math.sin(x * 0.7) * 0.05;
const out = new Float32Array(BONES * 12);

for (const species of Object.keys(STYLES)) {
  const all = rigs(species);
  for (const kind of Object.keys(all)) {
    describe(`${species} ${kind}`, () => {
      const make = (seed = 3) => {
        const b = new Body(new Rig(all[kind]!), STYLES[species]!, 1, seed);
        b.place(0, 0, 0, hill);
        return b;
      };

      it('keeps standing feet where they are while it walks and turns', () => {
        const b = make();
        let slip = 0;
        let steps = 0;
        const was = b.legs.map((l) => [l.x, l.z, l.s]);
        for (let f = 0; f < 900; f++) {
          b.update(1 / 60, { ...idle, speed: STYLES[species]!.walk, psi: Math.sin(f / 200) * 0.8 }, hill);
          b.pose(out, 0, hill);
          b.legs.forEach((l, i) => {
            const w = was[i]!;
            if (l.s < 0 && w[2]! < 0) expect(Math.hypot(l.x - w[0]!, l.z - w[1]!)).toBeLessThan(1e-9);
            if (l.s < 0) {
              const [x, y, z] = b.foot(i);
              slip = Math.max(slip, Math.hypot(x - l.x, z - l.z), Math.abs(y - hill(l.x, l.z)));
            } else if (w[2]! < 0) steps++;
            was[i] = [l.x, l.z, l.s];
          });
        }
        expect(steps).toBeGreaterThan(20);
        expect(slip).toBeLessThan(0.035 * all[kind]!.height);
        expect(Math.hypot(b.x, b.z)).toBeGreaterThan(8);
      });

      it('brings its mouth to the grass and lifts it again', () => {
        const b = make();
        for (let f = 0; f < 420; f++) {
          b.update(1 / 60, { ...idle, graze: 1, chew: 1 }, hill);
          b.pose(out, 0, hill);
        }
        const n = b.noseAt();
        expect(Math.abs(n[1] - hill(n[0], n[2]))).toBeLessThan(0.09);
        for (let f = 0; f < 240; f++) {
          b.update(1 / 60, { ...idle, alert: 1 }, hill);
          b.pose(out, 0, hill);
        }
        const up = b.noseAt();
        expect(up[1] - hill(up[0], up[2])).toBeGreaterThan(0.5 * all[kind]!.height);
      });

      it('lies down on the ground, not in it, and gets up on the same spot', () => {
        const b = make();
        const x = b.legs.map((l) => l.x);
        for (let f = 0; f < 400; f++) {
          b.update(1 / 60, { ...idle, lie: 1 }, hill);
          b.pose(out, 0, hill);
        }
        expect(b.lie).toBe(1);
        for (let i = 0; i < 4; i++) {
          const [fx, fy, fz] = b.foot(i);
          expect(fy - hill(fx, fz)).toBeGreaterThan(-0.05);
          expect(fy - hill(fx, fz)).toBeLessThan(0.3 * all[kind]!.height);
        }
        for (let f = 0; f < 400; f++) b.update(1 / 60, idle, hill);
        expect(b.lie).toBe(0);
        b.legs.forEach((l, i) => expect(l.x).toBeCloseTo(x[i]!, 6));
      });

      it('writes finite, rigid bone matrices', () => {
        const b = make();
        b.shake = 0;
        for (let f = 0; f < 60; f++) b.update(1 / 60, { ...idle, look: 1, alert: 1 }, hill);
        b.pose(out, 0, hill);
        for (let i = 0; i < BONES; i++) {
          const m = out.subarray(i * 12, i * 12 + 12);
          expect(m.every(Number.isFinite)).toBe(true);
          expect(Math.hypot(m[0]!, m[4]!, m[8]!)).toBeCloseTo(1, 4);
        }
      });
    });
  }
}
