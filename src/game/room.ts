/** What stands on a hole, as the lens needs to know it: ground, crowns, and what is in the way between two points. */
import type { Hole } from '../course/hole.ts';

interface Point {
  x: number;
  y: number;
  z: number;
}

export class Room {
  private readonly hole: Hole;

  constructor(hole: Hole) {
    this.hole = hole;
  }

  ground(x: number, z: number): number {
    return this.hole.ground.height(x, z);
  }

  /** Highest crown within `r` metres, or -Infinity. */
  canopyTop(x: number, z: number, r: number): number {
    let top = -Infinity;
    const T = this.hole.trees;
    T.near(x, z, r + 4, (i) => {
      if (Math.hypot(T.x[i]! - x, T.z[i]! - z) < r + T.radius[i]!)
        top = Math.max(top, this.ground(T.x[i]!, T.z[i]!) + T.height[i]!);
    });
    return top;
  }

  /** Highest ground or crown within a few metres. */
  top(x: number, z: number): number {
    const near = [-5, 5].flatMap((d) => [this.ground(x + d, z), this.ground(x, z + d)]);
    return Math.max(this.canopyTop(x, z, 3), this.ground(x, z), ...near);
  }

  /** What stands between two points: 0 nothing, 1 a tree, 3 the ground. Beyond the square nothing is known. */
  between(a: Point, b: Point): number {
    const n = Math.ceil(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) / 3);
    const T = this.hole.trees;
    let tree = 0;
    for (let i = 1; i < n; i++) {
      const k = i / n;
      const [x, y, z] = [a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k];
      if (!this.hole.ground.contains(x, z)) break;
      if (this.ground(x, z) > y) return 3;
      T.near(x, z, 5, (j) => {
        const up = (y - this.ground(T.x[j]!, T.z[j]!)) / T.height[j]!;
        if (up > 0.18 && up < 1 && Math.hypot(T.x[j]! - x, T.z[j]! - z) < T.radius[j]! * (1.1 - up)) tree = 1;
      });
    }
    return tree;
  }
}
