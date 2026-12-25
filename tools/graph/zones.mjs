/**
 * Turns one hole into the graph the caddie and the lines of play use: places a ball can lie (zones), and strokes
 * between them with their expected cost. Runs offline; the game only searches the result.
 *
 * Zone ids come from the ground (a 20 m world grid in the open, compass sectors around the green), not from the
 * order they are found in, so shots played before a hole is retouched still belong to the right place after it.
 */
import { Surface, isThermal, isWater } from '../../src/course/surfaces.ts';
import { along, heading } from '../../src/course/hole.ts';
import { LIE, SKILL, canHit, fallGain, gauss, hash, rng, worth } from '../../src/graph/model.ts';
import { CLUBS } from '../../src/physics/clubs.ts';
import { airFor, RADIUS } from '../../src/physics/flight.ts';
import { launchFor, perfect } from '../../src/physics/launch.ts';
import { play } from '../../src/physics/sim.ts';
import { planTo } from '../../src/physics/solve.ts';
import { makeWind } from '../../src/physics/wind.ts';
import { ZONE_KINDS } from '../../src/graph/content.ts';

const CELL = 20;
const GREEN_CELL = 8;
const RINGS = [0, 5, 10, 16, 24];
const CORRIDOR = 62;
const SAMPLES = 72;
const KEEP_BISON = 23;
const MAX_GROUNDS = 5;
const GROUND_RADIUS = 18;
/** Steeper than this no ball stays where it comes down: rise over a metre, 20 degrees. */
const HOLDS = 0.364;
/** The tee a new player is given, and so the line most people see. */
const USUAL_TEE = 'white';
/** Strokes a line may cost more and still be a good one. */
const GOOD = 0.5;
/**
 * From a tee this high over the target, metres, the yardage book promises too much, for the ball falls too steeply to
 * run. Such a stroke is flown over the ground of the game instead.
 */
const HIGH = 25;
/**
 * If the perfect stroke misses the place by more than this share of the way, or ends in water, nobody is sent there. Twice
 * as much from fairway to fairway: there it only stops a little short.
 */
const ASTRAY = 0.05;
/** Nor where half of so many balls of the reference player are lost, tried where the book sees this much trouble. */
const TRIES = 12;
const DOUBT = 0.25;

const hyp = Math.hypot;
const round1 = (v) => Math.round(v * 10) / 10;

export const inside = (poly, x, z) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[i];
    const [bx, bz] = poly[j];
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) c = !c;
  }
  return c;
};
const toSegment = (x, z, a, b) => {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return hyp(a[0] + dx * t - x, a[1] + dz * t - z);
};
const toPolyline = (x, z, line) => {
  let d = Infinity;
  for (let i = 1; i < line.length; i++) d = Math.min(d, toSegment(x, z, line[i - 1], line[i]));
  return d;
};
const edgeDistance = (poly, x, z) => toPolyline(x, z, [...poly, poly[0]]);
const centroid = (pts) => [
  pts.reduce((s, p) => s + p[0], 0) / pts.length,
  pts.reduce((s, p) => s + p[1], 0) / pts.length,
];
const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

/** Rasters at 2 m so that sampling half a million shots stays quick. */
function rasters(hole) {
  const n = hole.n / 2;
  const half = hole.n / 2;
  const ground = new Float32Array(n * n);
  const canopy = new Float32Array(n * n);
  const surface = new Uint8Array(hole.n * hole.n).fill(255);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) ground[j * n + i] = hole.ground.height(i * 2 + 1 - half, j * 2 + 1 - half);
  const t = hole.trees;
  for (let k = 0; k < t.count; k++) {
    const r = Math.max(1, t.radius[k]);
    const x = t.x[k];
    const z = t.z[k];
    for (let j = Math.floor((z - r + half) / 2); j <= (z + r + half) / 2; j++)
      for (let i = Math.floor((x - r + half) / 2); i <= (x + r + half) / 2; i++)
        if (i >= 0 && j >= 0 && i < n && j < n) canopy[j * n + i] = Math.max(canopy[j * n + i], t.height[k]);
  }
  const at = (a) => (x, z) =>
    a[
      Math.min(n - 1, Math.max(0, Math.floor((z + half) / 2))) * n +
        Math.min(n - 1, Math.max(0, Math.floor((x + half) / 2)))
    ];
  return {
    ground: at(ground),
    canopy: at(canopy),
    inMap: (x, z) => Math.abs(x) < half - 4 && Math.abs(z) < half - 4,
    surface: (x, z) => {
      const i = Math.min(hole.n - 1, Math.max(0, Math.floor(x + half)));
      const j = Math.min(hole.n - 1, Math.max(0, Math.floor(z + half)));
      const o = j * hole.n + i;
      if (surface[o] === 255) surface[o] = hole.surfaceAt(i + 0.5 - half, j + 0.5 - half);
      return surface[o];
    },
  };
}

/** Rise of the ground over the size of a zone. */
const slopeAt = (R, x, z) =>
  hyp(R.ground(x + 5, z) - R.ground(x - 5, z), R.ground(x, z + 5) - R.ground(x, z - 5)) / 10;
const hot = (s) => isThermal(s) || isWater(s);
const mown = (s) => s === Surface.fairway || s === Surface.tee || s === Surface.fringe || s === Surface.green;

/** Share of each surface over a set of points, and the middle of the best part of it. */
function survey(R, pts) {
  const by = new Map();
  for (const [x, z] of pts) {
    const s = R.surface(x, z);
    if (!by.has(s)) by.set(s, []);
    by.get(s).push([x, z]);
  }
  const total = pts.length;
  const share = (f) => [...by].reduce((n, [s, p]) => n + (f(s) ? p.length : 0), 0) / total;
  const most = (f) => [...by].filter(([s]) => f(s)).sort((a, b) => b[1].length - a[1].length)[0];
  return { share, most };
}

export function deriveZones(hole) {
  const h = hole.json;
  const R = rasters(hole);
  const pin = [h.pins[0][0], h.pins[0][1]];
  const mid = centroid(h.green);
  const tees = Object.entries(h.tees);
  const lines = tees.map(([, t]) => [t.at, ...h.path.slice(0, -1), mid]);
  const approach = heading(h.path.length > 1 ? h.path[h.path.length - 2] : tees[0][1].at, mid);
  const zones = [];
  const add = (id, kind, surface, x, z, r, name) =>
    zones.push({
      id,
      kind,
      surface,
      x: round1(x),
      z: round1(z),
      y: round1(R.ground(x, z)),
      r: round1(r),
      pin: hyp(x - pin[0], z - pin[1]),
      name,
    });

  for (const [id, t] of tees) add(`tee-${id}`, 'tee', Surface.tee, t.at[0], t.at[1], 9, `the ${id} tee`);

  // Position words as the player sees them when walking up to the green.
  const words = (x, z) => {
    const b = ((heading(mid, [x, z]) - approach + 540) % 360) - 180;
    const a = Math.abs(b);
    const side = b > 0 ? 'right' : 'left';
    return a < 25 ? 'back' : a < 65 ? `back ${side}` : a < 115 ? side : a < 155 ? `front ${side}` : 'front';
  };

  const beside = (w) =>
    w === 'back'
      ? 'behind'
      : w === 'front'
        ? 'short of'
        : w.startsWith('back')
          ? `long and ${w.slice(5)} of`
          : w.startsWith('front')
            ? `short and ${w.slice(6)} of`
            : `${w} of`;

  const box = h.green.reduce(
    (q, [x, z]) => [Math.min(q[0], x), Math.min(q[1], z), Math.max(q[2], x), Math.max(q[3], z)],
    [1e9, 1e9, -1e9, -1e9],
  );
  for (let i = Math.floor(box[0] / GREEN_CELL); i <= Math.ceil(box[2] / GREEN_CELL); i++)
    for (let j = Math.floor(box[1] / GREEN_CELL); j <= Math.ceil(box[3] / GREEN_CELL); j++) {
      const x = i * GREEN_CELL;
      const z = j * GREEN_CELL;
      if (!inside(h.green, x, z)) continue;
      const near = hyp(x - mid[0], z - mid[1]) < 5;
      add(
        `g${i}_${j}`,
        'green',
        Surface.green,
        x,
        z,
        5,
        near ? 'the middle of the green' : `the ${words(x, z)} of the green`,
      );
    }

  const bunkers = h.bunkers.map((poly) => {
    const c = centroid(poly);
    let area = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++)
      area += (poly[j][0] - poly[i][0]) * (poly[j][1] + poly[i][1]);
    const byGreen = edgeDistance(h.green, ...c) < 25;
    add(
      `b${Math.round(c[0] / 4)}_${Math.round(c[1] / 4)}`,
      'sand',
      Surface.sand,
      c[0],
      c[1],
      Math.sqrt(Math.abs(area) / 2 / Math.PI),
      byGreen ? `the bunker ${beside(words(...c))} the green` : 'a fairway bunker',
    );
    return poly;
  });
  const inBunker = (x, z) => bunkers.some((p) => inside(p, x, z));

  for (let r = 0; r + 1 < RINGS.length; r++)
    for (let s = 0; s < 8; s++) {
      const pts = [];
      for (let a = -20; a <= 20; a += 10) {
        const [dx, dz] = along(s * 45 + a);
        // Walk out from the middle to the edge, then to the ring.
        let edge = 0;
        while (edge < 80 && inside(h.green, mid[0] + dx * edge, mid[1] + dz * edge)) edge += 0.5;
        for (const f of [0.2, 0.5, 0.8]) {
          const d = edge + RINGS[r] + (RINGS[r + 1] - RINGS[r]) * f;
          pts.push([mid[0] + dx * d, mid[1] + dz * d]);
        }
      }
      const q = survey(
        R,
        pts.filter(([x, z]) => !inBunker(x, z)),
      );
      const best = q.most((c) => !hot(c) && c !== Surface.sand);
      if (!best || best[1].length < 4) continue;
      const [x, z] = centroid(best[1]);
      if (hot(R.surface(x, z)) || slopeAt(R, x, z) > HOLDS) continue;
      const kind = mown(best[0]) ? 'fringe' : best[0] === Surface.forest ? 'trees' : 'rough';
      add(
        `r${r}_${s * 45}`,
        kind,
        best[0],
        x,
        z,
        (RINGS[r + 1] - RINGS[r]) * 0.55 + r,
        `${['just ', '', '', 'well '][r]}${beside(words(x, z))} the green`,
      );
    }

  const longest = lines.reduce((a, b) =>
    b.length && hyp(b[0][0] - mid[0], b[0][1] - mid[1]) > hyp(a[0][0] - mid[0], a[0][1] - mid[1]) ? b : a,
  );
  const reach = hole.n / 2 - 20;
  const lo = Math.ceil(-reach / CELL);
  for (let i = lo; i <= -lo; i++)
    for (let j = lo; j <= -lo; j++) {
      const cx = i * CELL;
      const cz = j * CELL;
      const off = Math.min(...lines.map((l) => toPolyline(cx, cz, l)));
      if (off > 160) continue;
      if (inside(h.green, cx, cz) || edgeDistance(h.green, cx, cz) < RINGS.at(-1) + 6) continue;
      if (tees.some(([, t]) => hyp(t.at[0] - cx, t.at[1] - cz) < 13)) continue;
      const pts = [];
      for (let a = -8; a <= 8; a += 4) for (let b = -8; b <= 8; b += 4) pts.push([cx + a, cz + b]);
      const q = survey(R, pts);
      const fairway = q.share((s) => s === Surface.fairway);
      if (fairway < 0.3 && off > CORRIDOR) continue;
      if (q.share(hot) > 0.55) continue;
      const best =
        fairway >= 0.3 ? q.most((s) => s === Surface.fairway) : q.most((s) => !hot(s) && s !== Surface.sand);
      if (!best || best[1].length < 5) continue;
      const [x, z] = centroid(best[1]);
      if (hot(R.surface(x, z)) || slopeAt(R, x, z) > HOLDS) continue;
      const kind = best[0] === Surface.fairway ? 'fairway' : best[0] === Surface.forest ? 'trees' : 'rough';
      // Left or right of the line of play, seen from the tee.
      let side = '';
      let near = Infinity;
      for (let k = 1; k < longest.length; k++) {
        const a = longest[k - 1];
        const b = longest[k];
        const d = toSegment(x, z, a, b);
        if (d >= near) continue;
        near = d;
        const c = (b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]);
        side = d < 7 ? 'middle' : c > 0 ? 'right' : 'left';
      }
      const what =
        kind === 'trees'
          ? 'the trees'
          : best[0] === Surface.sage
            ? 'the sagebrush'
            : best[0] === Surface.meadow
              ? 'the meadow'
              : 'the rough';
      const name =
        kind === 'fairway'
          ? side === 'middle'
            ? 'the middle of the fairway'
            : `the ${side} side of the fairway`
          : side === 'middle'
            ? `${what} on the direct line`
            : `${what} on the ${side}`;
      add(`f${i}_${j}`, kind, best[0], x, z, 11, name);
    }
  zones.push({
    id: 'cup',
    kind: 'cup',
    surface: Surface.green,
    x: pin[0],
    z: pin[1],
    y: round1(R.ground(pin[0], pin[1])),
    r: 1,
    pin: 0,
    name: 'the hole',
  });

  const near = [];
  for (let a = 0; a < zones.length; a++)
    for (let b = a + 1; b < zones.length; b++) {
      if (zones[a].kind === 'cup' || zones[b].kind === 'cup') continue;
      if (hyp(zones[a].x - zones[b].x, zones[a].z - zones[b].z) < (zones[a].r + zones[b].r) * 1.35)
        near.push([a, b]);
    }
  return { zones, near, R, lines, mid, pin };
}

const ROLL = {
  fairway: 1,
  tee: 1,
  green: 0.55,
  fringe: 0.7,
  firstCut: 0.6,
  rough: 0.35,
  meadow: 0.5,
  sage: 0.3,
  forest: 0.4,
  sand: 0,
  gravel: 1.1,
  paved: 1.6,
  boardwalk: 1.3,
  rock: 1.3,
  scree: 0.4,
};
const ROLL_BY_ID = Object.fromEntries(Object.entries(ROLL).map(([k, v]) => [Surface[k], v]));
const LIE_BY_ID = Object.fromEntries(Object.entries(LIE).map(([k, v]) => [Surface[k], v]));

const zoneIndex = (zones, x, z) => {
  let best = 0;
  let d = Infinity;
  for (let i = 0; i < zones.length; i++) {
    const q = zones[i];
    if (q.kind === 'cup') continue;
    const e = ((q.x - x) ** 2 + (q.z - z) ** 2) / (q.r * q.r);
    if (e < d) {
      d = e;
      best = i;
    }
  }
  return best;
};

const LEVEL = {
  surface: Surface.fairway,
  quality: 'clean',
  up: 0,
  side: 0,
  speed: 1,
  launch: 0,
  spin: 1,
  error: 1,
  blocked: false,
  label: '',
};

/** What each full club does here on level ground, from the game's own simulation: carry, run on fairway and green, apex. */
export function clubTable(elevation, tempC = 18) {
  const air = airFor(elevation, tempC);
  const lie = LEVEL;
  const on = (surface) => ({
    surfaceAt: () => surface,
    ground: { sample: () => [elevation, 0, 0], max: elevation, size: 1200 },
  });
  const env = { air, wind: () => [0, 0, 0], obstacles: [], stimp: 10, wet: 0.4 };
  return CLUBS.map((c) => {
    if (c.id === 'pt') return { carry: 0, run: 0, runGreen: 0, apex: 0, land: 0 };
    const plan = { club: c.id, type: 'full', aimDeg: 0, power: 1, shape: 0, height: 0 };
    const hit = (s) => play(on(s), null, env, [0, elevation, 400], launchFor(plan, lie, perfect(plan)));
    const f = hit(Surface.fairway);
    const g = hit(Surface.green);
    return {
      carry: f.carry,
      run: f.total - f.carry,
      runGreen: g.total - g.carry,
      apex: f.apex,
      land: f.landDeg,
    };
  });
}

/**
 * The shortest club that gets there from this ground, and its full numbers. `flown`: a trial of each that should; `first`:
 * where to begin.
 */
function clubFor(dist, drop, surface, table, flown = null, first = CLUBS.length - 2) {
  const lie = LIE_BY_ID[surface];
  let pick = null;
  for (let k = first; k >= 0; k--) {
    const { id } = CLUBS[k];
    if (!canHit(id, surface)) continue;
    const t = table[k];
    const carry = t.carry * lie.carry;
    const fall = fallGain(drop, t.land);
    pick = { k, carry, fall, run: t.run, runGreen: t.runGreen, total: carry + fall + t.run, apex: t.apex };
    if (flown && pick.total >= dist * 0.96) {
      const shot = flown(id);
      // One ball may race on down a slope: no more run than on the level is counted on.
      const run = Math.min(t.run, Math.max(0, shot.total - shot.carry));
      const runGreen = Math.min(run, t.runGreen);
      pick = { ...pick, fall: shot.carry - carry, run, runGreen, total: shot.carry + run };
    }
    if (pick.total >= dist * 0.985) break;
  }
  return pick;
}

/** The winds that a high tee is tried in: half the usual one, so that no day is far from the book, and the usual one itself. */
function windsOf(hole) {
  const { from, min, max } = hole.json.wind;
  const usual = makeWind({ from, speed: (min + max) / 2 });
  const half = makeWind({ from, speed: (min + max) / 4 });
  return { half: half.steady.over(hole), steady: usual.steady.over(hole), gusts: usual.over(hole) };
}

/**
 * The stroke from a high tee to a place, flown: the club for it with its full numbers, or null if none gets there or it
 * comes to nothing in the usual wind.
 */
function fromTee(hole, winds, from, to, dist, table) {
  const { y } = hole.json.tees[from.id.slice(from.id.indexOf('tee-') + 4)];
  const ball = [from.x, y + RADIUS, from.z];
  const lie = { ...LEVEL, surface: Surface.tee };
  const env = { air: airFor(y, 18), wind: winds.steady, obstacles: [], stimp: 10, wet: 0.4 };
  const fly = (plan, wind, seed = 1) =>
    play(hole, hole, { ...env, wind }, ball, launchFor(plan, lie, perfect(plan)), { seed });
  const aimDeg = heading([from.x, from.z], [to.x, to.z]);
  const drop = y - hole.ground.height(to.x, to.z);
  const full = (club) => fly({ club, type: 'full', aimDeg, power: 1, shape: 0, height: 0 }, winds.half);
  let c, plan;
  for (let first; ; first = c.k - 1) {
    c = clubFor(dist, drop, from.surface, table, full, first);
    if (!c || c.total < dist * (1 - 2 * ASTRAY)) return null;
    plan = planTo(hole, env, ball, [to.x, to.z], lie, CLUBS[c.k].id);
    const { end, endSurface, carry, total } = fly(plan, winds.steady);
    const miss = hyp(end[0] - to.x, end[2] - to.z) / dist;
    if (
      hot(endSurface) ||
      miss > ASTRAY * (endSurface === Surface.fairway && to.surface === endSurface ? 2 : 1)
    )
      continue;
    c.flight = { carry, run: Math.min(c.run, Math.max(0, total - carry)) };
    break;
  }
  let hopeless;
  c.hopeless = () => {
    if (hopeless !== undefined) return hopeless;
    const r = rng(hash(`${hole.json.id}/${from.id}/${to.id}/flown`));
    let lost = 0;
    for (let i = 1; i <= TRIES; i++) {
      const bad = r() < SKILL.bad ? SKILL.badFactor : 1;
      const aim = plan.aimDeg + gauss(r) * SKILL.angle * bad;
      const power = plan.power * (1 - Math.abs(gauss(r)) * SKILL.long * bad);
      const { endSurface: on } = fly(
        { ...plan, aimDeg: aim, power },
        (px, py, pz, t) => winds.gusts(px, py, pz, t + i * 9),
        i,
      );
      if (hot(on)) lost++;
    }
    return (hopeless = lost * 2 >= TRIES);
  };
  return c;
}

/** Strokes between zones: sample the shot, find out where it ends, value that by iteration, keep the useful ones. */
export function deriveStrokes(hole, d, closers) {
  const h = hole.json;
  const { zones, R } = d;
  const table = clubTable(Math.min(...Object.values(h.tees).map((t) => t.y)));
  const pinAt = zones.at(-1);
  const cup = zones.length - 1;
  // Nobody climbs down a canyon for a ball.
  const gone = (x, z) => hot(R.surface(x, z)) || R.ground(x, z) < (h.canyon?.below ?? -Infinity);
  const V = zones.map((z) => (z.kind === 'cup' ? 0 : worth(z.surface, z.pin)));
  const base = V.slice();
  const cand = zones.map(() => []);
  // Asked once for each place: the closers do not change the answer.
  d.book ??= new Map();
  const book = (from, to, drop, dist) => {
    if (from.kind !== 'tee' || drop < HIGH) return clubFor(dist, drop, from.surface, table);
    const key = `${from.id}/${to.id}`;
    if (!d.book.has(key)) {
      d.winds ??= windsOf(hole);
      d.book.set(key, fromTee(hole, d.winds, from, to, dist, table));
    }
    return d.book.get(key);
  };

  for (let a = 0; a < cup; a++) {
    const from = zones[a];
    if (from.kind === 'green') {
      cand[a].push({
        to: cup,
        club: CLUBS.length - 1,
        carry: Math.round(from.pin),
        out: [[cup, 1, V[a] - 1]],
        risk: 0,
        by: 0,
        fixed: V[a],
      });
      continue;
    }
    const y0 = R.ground(from.x, from.z);
    const lie = LIE_BY_ID[from.surface];
    for (let b = 0; b < cup; b++) {
      const to = zones[b];
      if (a === b || to.kind === 'sand' || to.kind === 'tee') continue;
      const dist = hyp(to.x - from.x, to.z - from.z);
      if (dist < 6) continue;
      // Forward, or sideways out of trouble.
      const gain = from.pin - to.pin;
      if (gain < (from.kind === 'trees' ? -30 : Math.min(8, dist * 0.35))) continue;
      if (to.kind === 'trees' && from.kind !== 'trees') continue;
      if (to.kind === 'rough' && dist > 40 && gain < dist * 0.8 && from.kind !== 'trees') continue;
      const c = book(from, to, y0 - R.ground(to.x, to.z), dist);
      if (!c || (!c.flight && c.total < dist * 0.96)) continue;
      const az = heading([from.x, from.z], [to.x, to.z]);
      const share = Math.min(1, Math.max(0.05, (dist - c.fall) / (c.total - c.fall)));
      const { carry, run } = c.flight ?? {
        carry: Math.max(4, c.carry * share + c.fall),
        run: c.run * share,
      };
      const apex = c.apex * Math.max(0.12, share ** 1.4);
      const r = rng(hash(`${h.id}/${from.id}/${to.id}`));
      const out = new Map();
      let trouble = 0;
      for (let s = 0; s < SAMPLES; s++) {
        const bad = r() < SKILL.bad ? SKILL.badFactor : 1;
        const soft = 0.55 + 0.45 * share;
        const dir = along(az + gauss(r) * SKILL.angle * lie.spread * bad * soft);
        const f = 1 - Math.abs(gauss(r)) * SKILL.long * lie.spread * bad + 0.02;
        let fly = carry * f;
        // Climb out through the trees or over them.
        for (let q = 6; q < fly; q += 4) {
          const t = q / fly;
          const x = from.x + dir[0] * q;
          const z = from.z + dir[1] * q;
          const top = R.canopy(x, z);
          if (!top) continue;
          const y1 = R.ground(from.x + dir[0] * fly, from.z + dir[1] * fly);
          const y = y0 + (y1 - y0) * t + 4 * apex * t * (1 - t);
          const above = y - R.ground(x, z);
          if (above < top && above > top * 0.12 && r() < 0.36) {
            fly = q + 4 + r() * 10;
            break;
          }
        }
        let x = from.x + dir[0] * fly;
        let z = from.z + dir[1] * fly;
        let sf = R.surface(x, z);
        if (!hot(sf) && sf !== Surface.sand) {
          // Walk the run in metres so a ball can still reach sand or water.
          let left =
            (sf === Surface.green ? Math.max(0, c.runGreen) * share + 1 : run) * (ROLL_BY_ID[sf] ?? 0.4);
          while (left > 0) {
            const gx = (R.ground(x + 2, z) - R.ground(x - 2, z)) / 4;
            const gz = (R.ground(x, z + 2) - R.ground(x, z - 2)) / 4;
            x += dir[0] - gx * 2;
            z += dir[1] - gz * 2;
            left -= 1 + (dir[0] * gx + dir[1] * gz) * 4;
            sf = R.surface(x, z);
            if (hot(sf) || sf === Surface.sand) break;
          }
          // On a steep slope it does not stay, wherever it came from.
          for (let k = 0; k < 150 && !hot(sf) && sf !== Surface.sand && R.inMap(x, z); k++) {
            const gx = (R.ground(x + 2, z) - R.ground(x - 2, z)) / 4;
            const gz = (R.ground(x, z + 2) - R.ground(x, z - 2)) / 4;
            const g = hyp(gx, gz);
            if (g < HOLDS) break;
            x -= gx / g;
            z -= gz / g;
            sf = R.surface(x, z);
          }
        }
        let penalty = 0;
        if (!R.inMap(x, z)) {
          penalty = 1;
          x = from.x;
          z = from.z;
          sf = from.surface;
        } else if (gone(x, z)) {
          penalty = 1;
          // Back along the line to ground that can be played from.
          let k = 0;
          while (k++ < 120 && gone(x, z)) {
            x -= dir[0] * 2;
            z -= dir[1] * 2;
          }
          sf = R.surface(x, z);
        }
        const j = zoneIndex(zones, x, z);
        const fix = worth(sf, hyp(x - pinAt.x, z - pinAt.z)) - base[j] + penalty;
        const e = out.get(j) ?? [j, 0, 0];
        e[1] += 1 / SAMPLES;
        e[2] += fix / SAMPLES;
        out.set(j, e);
        if (
          penalty ||
          sf === Surface.sand ||
          ((sf === Surface.forest || sf === Surface.sage) && from.kind !== 'trees')
        )
          trouble += 1 / SAMPLES;
      }
      if (trouble > DOUBT && c.hopeless?.()) continue;
      let by = 0;
      closers.forEach((q, bit) => {
        if (q.closes(from, to, apex, dist, R)) by |= 1 << bit;
      });
      cand[a].push({
        to: b,
        club: c.k,
        carry: Math.round(carry),
        out: [...out.values()],
        risk: trouble,
        by,
        share,
      });
    }
  }

  const cost = (e) =>
    e.fixed !== undefined ? e.fixed : e.out.reduce((s, [j, p, fix]) => s + p * V[j] + fix, 1);
  for (let sweep = 0; sweep < 25; sweep++) {
    let change = 0;
    for (let a = 0; a < cup; a++) {
      if (!cand[a].length) continue;
      const v = Math.min(...cand[a].map(cost));
      change = Math.max(change, Math.abs(v - V[a]));
      V[a] = v;
    }
    if (change < 0.002) break;
  }
  const from = (a) => zones[a].kind;
  for (let a = 0; a < cup; a++) {
    for (const e of cand[a]) {
      // Where two plans cost the same, a caddie names the one that aims at short grass.
      const to = zones[e.to];
      e.q = cost(e) + (to.kind === 'rough' && from(a) !== 'trees' ? 0.12 : 0);
      e.w = Math.max(0.05, e.q - V[e.to]);
    }
    cand[a].sort((p, q) => p.q - q.q);
  }

  // Steps to the hole with nothing closed, with one thing closed, and with any two: herds do meet, and geysers overlap.
  const singles = [0, ...closers.map((_, i) => 1 << i)];
  const pairs = closers.flatMap((_, i) => closers.slice(0, i).map((_, k) => (1 << i) | (1 << k)));
  const cases = [...singles, ...pairs];
  const steps = cases.map((closed) => {
    const n = new Array(zones.length).fill(Infinity);
    n[cup] = 0;
    for (let k = 1, more = true; more && k < 40; k++) {
      more = false;
      for (let a = 0; a < cup; a++)
        if (n[a] === Infinity && cand[a].some((e) => !(e.by & closed) && n[e.to] === k - 1)) {
          n[a] = k;
          more = true;
        }
    }
    return n;
  });
  const kept = cand.map((es, a) => {
    if (a === cup || !es.length) return [];
    const best = es[0].q;
    const keep = new Set(es.slice(0, zones[a].kind === 'tee' ? 7 : 5));
    const usable = es.filter((e) => e.q < best + 0.9);
    const far = usable.reduce((p, e) => (zones[e.to].pin < zones[p.to].pin - 1 ? e : p), es[0]);
    const safe = usable
      .filter((e) => e.q < best + 0.6)
      .reduce((p, e) => (e.risk < p.risk - 0.01 ? e : p), es[0]);
    keep.add(far).add(safe);
    // The furthest is often a gamble: off a tee, also the furthest that is worth it.
    if (zones[a].kind === 'tee')
      keep.add(
        es
          .filter((e) => e.q < best + 0.35)
          .reduce((p, e) => (zones[e.to].pin < zones[p.to].pin - 1 ? e : p), es[0]),
      );
    // Whatever closes, a way round stays in the graph.
    cases.forEach((closed, i) => {
      const n = steps[i];
      if (n[a] === Infinity) return;
      // And from a tee the best of what is left, not just the shortest.
      if (zones[a].kind === 'tee' && i < singles.length)
        keep.add(es.find((e) => !(e.by & closed) && n[e.to] < Infinity) ?? es[0]);
      if (![...keep].some((e) => !(e.by & closed) && n[e.to] < n[a]))
        keep.add(es.find((e) => !(e.by & closed) && n[e.to] < n[a]));
    });
    return [...keep].sort((p, q) => p.q - q.q);
  });
  const stuck = steps
    .slice(0, singles.length)
    .map((n, i) => ({
      closed: i ? closers[i - 1].id : null,
      zones: zones.filter((_, a) => a !== cup && n[a] === Infinity).map((z) => z.id),
    }))
    .filter((s) => s.zones.length);
  // Pairs that leave a tee without a way: the closing things may still overlap for a minute or two, so this is only reported.
  const tight = pairs
    .filter((_, i) => zones.some((z, a) => z.kind === 'tee' && steps[singles.length + i][a] === Infinity))
    .map((p) => closers.filter((_, k) => p & (1 << k)).map((c) => c.id));
  return { V, kept, cand, stuck, tight, table };
}

/**
 * Keeps the best way from every tee for things that are closed together: a stroke on it may be so much worse than
 * the rest that it was not worth keeping on an ordinary day. `days`: for each such day the ids of what is closed.
 */
export function keepWays(zones, strokes, closers, days) {
  const { cand, kept } = strokes;
  for (const ids of days) {
    const closed = closers.reduce((m, c, i) => (ids.includes(c.id) ? m | (1 << i) : m), 0);
    const left = cand.map((es) => es.filter((e) => !(e.by & closed)));
    zones.forEach((z, tee) => {
      if (z.kind !== 'tee') return;
      let a = tee;
      for (const b of route(zones, left, tee).path) {
        const e = left[a].find((q) => q.to === b);
        if (!kept[a].includes(e)) kept[a].push(e);
        a = b;
      }
    });
  }
  for (const es of kept) es.sort((p, q) => p.q - q.q);
}

/** The best line from a zone to the hole over these strokes: its cost, its risk and the zones it goes through. `shut`: places that cannot be played to. */
export function route(zones, strokes, from, shut = () => false) {
  const cup = zones.length - 1;
  const cost = new Array(zones.length).fill(Infinity);
  const risk = new Array(zones.length).fill(0);
  const via = new Array(zones.length).fill(-1);
  const done = new Set();
  cost[from] = 0;
  for (;;) {
    let a = -1;
    for (let i = 0; i < cost.length; i++) if (!done.has(i) && cost[i] < (a < 0 ? Infinity : cost[a])) a = i;
    if (a < 0 || a === cup) break;
    done.add(a);
    for (const e of strokes[a]) {
      if (e.to !== cup && shut(zones[e.to])) continue;
      if (cost[a] + e.w < cost[e.to]) {
        cost[e.to] = cost[a] + e.w;
        risk[e.to] = risk[a] + e.risk;
        via[e.to] = a;
      }
    }
  }
  const path = [];
  for (let a = cup; via[a] >= 0; a = via[a]) path.unshift(a);
  return { cost: cost[cup], risk: risk[cup], path };
}

/** Every way to begin from a tee, each with the best way on, best first. */
const ways = (zones, strokes, tee, shut) =>
  strokes[tee]
    .filter((e) => !shut?.(zones[e.to]))
    .map((e) => {
      const r = route(zones, strokes, e.to, shut);
      return { cost: e.w + r.cost, risk: e.risk + r.risk, path: [e.to, ...r.path], left: zones[e.to].pin };
    })
    .filter((l) => l.cost < Infinity)
    .sort((a, b) => a.cost - b.cost);

/** Do these begin with a really different stroke? As Park.apart. */
const apart = (zones, f, others) =>
  others.every((o) => {
    const [p, q] = [zones[f.path[0]], zones[o.path[0]]];
    return hyp(p.x - q.x, p.z - q.z) > 17 || (o.path.length !== f.path.length && f.path.length < 3);
  });

/** The sensible, the safe and the bold line among these, chosen as the game chooses them (Park.choose). */
function choose(zones, all) {
  const smart = all[0];
  if (!smart) return [];
  const calm = all
    .filter((l) => l.cost <= smart.cost + 0.45)
    .reduce((p, l) => (l.risk < p.risk - 0.04 ? l : p), smart);
  const bold = all
    .filter((l) => l.cost <= smart.cost + 0.6)
    .reduce((p, l) => (l.left < p.left - 12 ? l : p), smart);
  const out = [smart];
  for (const l of [calm, bold]) if (l !== smart && apart(zones, l, out)) out.push(l);
  return out;
}
const places = (zones, l) => l.path.map((i) => zones[i]).filter((z) => z.kind !== 'cup');

/** The lines a player is shown from a tee on an ordinary day: the places each goes through. */
export const usualLines = (zones, strokes, tee) =>
  choose(zones, ways(zones, strokes, tee)).map((l) => places(zones, l));

/**
 * An eruption closes a stroke that would fly through the column or land in its spray. The steam of a
 * tall one drifts on with the wind of the hole for some three times its height: a stroke through that
 * is played blind, so it is closed as well.
 */
export const geyserCloser = (g, scale = 1, wind = null) => ({
  id: g.id,
  closes: (from, to, apex, dist, R) => {
    const [x, z] = g.at;
    if (wind && g.height >= 15) {
      const a = ((wind.from + 180) * Math.PI) / 180;
      const long = g.height * 3.2;
      const c = crossing(
        [from.x, from.z],
        [to.x, to.z],
        [x, z],
        [x + Math.sin(a) * long, z - Math.cos(a) * long],
      );
      if (c && 4 * apex * c[0] * (1 - c[0]) > 4) return true;
    }
    const spray = Math.max(9, g.height * 0.45) * scale;
    if (hyp(to.x - x, to.z - z) < spray) return true;
    if (toSegment(x, z, [from.x, from.z], [to.x, to.z]) > Math.max(6, g.height * 0.22) * scale) return false;
    const t = Math.min(
      1,
      Math.max(0, ((x - from.x) * (to.x - from.x) + (z - from.z) * (to.z - from.z)) / (dist * dist)),
    );
    const y0 = R.ground(from.x, from.z);
    const y = y0 + (R.ground(to.x, to.z) - y0) * t + 4 * apex * t * (1 - t);
    return y - R.ground(x, z) < g.height * 1.1;
  },
});
/** Where two straight pieces cross, as shares of each; null when they do not. */
function crossing(a, b, c, d) {
  const [rx, rz, sx, sz] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]];
  const k = rx * sz - rz * sx;
  if (Math.abs(k) < 1e-9) return null;
  const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / k;
  const u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / k;
  return t > 0 && t < 1 && u > 0 && u < 1 ? [t, u] : null;
}

/** A herd closes every place that is too near it to play to. */
export const herdCloser = (id, at, radius, keep) => ({
  id,
  closes: (_from, to) => hyp(to.x - at[0], to.z - at[1]) < radius + keep,
});

/** Places on a hole where a herd can stand: the designer's first (`herds`, as in hole.json), then open ground spread along the hole, clear of tees and green. */
export function deriveGrounds(hole, d, herds, keepOut) {
  const { R, lines, mid } = d;
  const h = hole.json;
  const out = [];
  const name = (x, z) => {
    const s = R.surface(x, z);
    const q = zoneIndex(d.zones, x, z);
    const zone = d.zones[q];
    if (hyp(zone.x - x, zone.z - z) < 25 && zone.kind !== 'tee') return zone.name;
    const land =
      s === Surface.fairway || s === Surface.firstCut
        ? 'the fairway'
        : s === Surface.sage
          ? 'the sagebrush'
          : s === Surface.forest
            ? 'the edge of the trees'
            : s === Surface.sinter
              ? 'the warm ground'
              : 'the meadow';
    return `${land} ${COMPASS[Math.round(heading(mid, [x, z]) / 45) % 8]} of the green`;
  };
  for (const w of herds)
    out.push({
      at: w.at,
      radius: Math.max(8, Math.min(30, w.radius)),
      species: w.species,
      name: name(...w.at),
    });
  const radius = GROUND_RADIUS;
  const open = (s) =>
    s === Surface.meadow ||
    s === Surface.sage ||
    s === Surface.rough ||
    s === Surface.fairway ||
    s === Surface.firstCut;
  /** Room for a herd: open ground, about level, and clear of tees and green by more than the distance people keep. */
  const fits = (x, z) => {
    if (!open(R.surface(x, z)) || R.canopy(x, z)) return false;
    if (edgeDistance(h.green, x, z) < radius + KEEP_BISON + 14 || inside(h.green, x, z)) return false;
    if (Object.values(h.tees).some((t) => hyp(t.at[0] - x, t.at[1] - z) < radius + KEEP_BISON + 12))
      return false;
    let ok = 0;
    for (let a = 0; a < 360; a += 45) {
      const [dx, dz] = along(a);
      if (
        open(R.surface(x + dx * 12, z + dz * 12)) &&
        Math.abs(R.ground(x + dx * 12, z + dz * 12) - R.ground(x, z)) < 2.4
      )
        ok++;
    }
    return ok >= 7;
  };
  const spots = [];
  for (let x = -hole.n / 2 + 60; x < hole.n / 2 - 60; x += 20)
    for (let z = -hole.n / 2 + 60; z < hole.n / 2 - 60; z += 20) {
      const off = Math.min(...lines.map((l) => toPolyline(x, z, l)));
      if (off > 170 || !fits(x, z)) continue;
      spots.push({ x, z, off });
    }
  // Farthest-point order, starting beside the line of play, so that a herd that moves really moves.
  spots.sort((a, b) => Math.abs(a.off - 30) - Math.abs(b.off - 30) || a.x - b.x || a.z - b.z);
  while (out.length < Math.max(MAX_GROUNDS, herds.length + 3) && spots.length) {
    const next = out.length ? spots.reduce((p, q) => (gap(q) > gap(p) + 1 ? q : p)) : spots[0];
    if (out.length && gap(next) < 50) break;
    if (!keepOut || keepOut([next.x, next.z], radius))
      out.push({ at: [next.x, next.z], radius, species: null, name: name(next.x, next.z) });
    spots.splice(spots.indexOf(next), 1);
  }
  function gap(q) {
    return Math.min(...out.map((o) => hyp(o.at[0] - q.x, o.at[1] - q.z))) - q.off * 0.35;
  }
  return Object.assign(out, { fits, name });
}

const near = (g) => (z) => hyp(z.x - g.at[0], z.z - g.at[1]) < g.radius + KEEP_BISON;
/** A herd this near to the way is part of the picture, metres. */
const BESIDE = 60;
/** How far a ground is from the way that these lines take from the usual tee. */
const away = (zones, lines) => {
  const legs = lines.flatMap((l) => [zones[usualTee(zones)], ...l].slice(0, -1).map((a, i) => [a, l[i]]));
  return (g) =>
    Math.min(
      ...legs.map(([a, b]) => {
        const [vx, vz] = [b.x - a.x, b.z - a.z];
        const t = Math.min(
          1,
          Math.max(0, ((g.at[0] - a.x) * vx + (g.at[1] - a.z) * vz) / (vx * vx + vz * vz || 1)),
        );
        return hyp(g.at[0] - a.x - vx * t, g.at[1] - a.z - vz * t);
      }),
    );
};
const usualTee = (zones) =>
  Math.max(
    0,
    zones.findIndex((z) => z.id === `tee-${USUAL_TEE}`),
  );

/**
 * Adds grounds that are in the way of the lines a player is shown from the usual tee, where the hole has room for
 * them. Such a ground must leave a line hardly worse than the best from every tee, also with herds on all the grounds
 * beside the way: whatever the seed puts where, there is always a good way. `own`: how many come from the designer.
 */
export function addGrounds(d, strokes, grounds, own, say = () => {}) {
  const { zones } = d;
  const tees = zones.flatMap((z, i) => (z.kind === 'tee' ? [i] : []));
  const lines = usualLines(zones, strokes.kept, usualTee(zones));
  const best = new Map(tees.map((t) => [t, route(zones, strokes.cand, t).cost]));
  const extra = (shut) =>
    Math.max(...tees.map((t) => route(zones, strokes.cand, t, shut).cost - best.get(t)));
  const shuts = (g) => lines.some((l) => l.some(near(g)));

  const keep = grounds.filter((g, i) => i < own || !shuts(g) || extra(near(g)) <= GOOD);
  const gap = (g) => Math.min(...keep.map((o) => hyp(o.at[0] - g.at[0], o.at[1] - g.at[1])), Infinity);
  lines.forEach((line, k) => {
    const spots = [];
    for (const z of line) {
      if (z.kind === 'green' || z.kind === 'fringe') continue;
      for (let x = Math.ceil((z.x - 36) / 8) * 8; x <= z.x + 36; x += 8)
        for (let y = Math.ceil((z.z - 36) / 8) * 8; y <= z.z + 36; y += 8) {
          const from = hyp(x - z.x, y - z.z);
          if (from > 36 || !grounds.fits(x, y)) continue;
          const g = { at: [x, y], radius: GROUND_RADIUS, species: null, name: grounds.name(x, y), from };
          g.cost = extra(near(g));
          if (g.cost <= GOOD) spots.push(g);
        }
    }
    // The dearest first: that is where it is felt.
    spots.sort((a, b) => Math.round((b.cost - a.cost) * 10) || a.from - b.from || a.at[0] - b.at[0]);
    while (keep.filter((g) => line.some(near(g))).length < 2 - k) {
      const next = spots.find((g) => gap(g) > 38);
      if (!next) break;
      keep.push(next);
    }
  });
  // Animals ought to be seen, too: one ground at least within sight of the way, where it costs next to nothing.
  const to = away(zones, lines);
  if (!keep.some((g) => to(g) < BESIDE)) {
    const spots = [];
    const [t, end] = [zones[usualTee(zones)], lines[0].at(-1)];
    for (
      let x = Math.ceil((Math.min(t.x, end.x) - BESIDE) / 8) * 8;
      x <= Math.max(t.x, end.x) + BESIDE;
      x += 8
    )
      for (
        let y = Math.ceil((Math.min(t.z, end.z) - BESIDE) / 8) * 8;
        y <= Math.max(t.z, end.z) + BESIDE;
        y += 8
      ) {
        const g = { at: [x, y], radius: GROUND_RADIUS, species: null, name: grounds.name(x, y) };
        const far = to(g);
        if (far > BESIDE || shuts(g) || !grounds.fits(x, y)) continue;
        const cost = extra(near(g));
        if (cost < 0.15) spots.push({ g, k: cost * 100 + Math.abs(far - BESIDE / 2) });
      }
    spots.sort((a, b) => a.k - b.k || a.g.at[0] - b.g.at[0] || a.g.at[1] - b.g.at[1]);
    if (spots[0]) keep.push(spots[0].g);
    else say('no room for a herd within sight of the way');
  }
  // With everything beside the way taken as well.
  for (;;) {
    const beside = keep.filter((g) => !shuts(g));
    const bad = keep
      .filter(shuts)
      .find((g) => extra((z) => near(g)(z) || beside.some((b) => near(b)(z))) > GOOD);
    if (!bad) break;
    // The one beside the way without which it is fine has to go, or else this one.
    const guilty =
      beside.find(
        (b) =>
          keep.indexOf(b) >= own &&
          extra((z) => near(bad)(z) || beside.some((o) => o !== b && near(o)(z))) <= GOOD,
      ) ?? bad;
    if (keep.indexOf(guilty) < own) {
      say(`the herd at ${guilty.name} leaves no good line`);
      break;
    }
    keep.splice(keep.indexOf(guilty), 1);
  }
  return keep;
}

/** For each ground: does it stand on a line shown from the usual tee, does it close that line, and how far is it from these lines? The nearest is for an animal that ought to be seen. */
export function inTheWay(d, strokes, grounds) {
  const { zones } = d;
  const tee = usualTee(zones);
  const all = ways(zones, strokes.kept, tee);
  const lines = choose(zones, all);
  const to = away(
    zones,
    lines.map((l) => places(zones, l)),
  );
  const on = grounds.map((g) => lines.some((l) => places(zones, l).some(near(g))));
  const shuts = on.slice();
  // The game says that a line is closed only where none that is open begins with the same stroke. With everything beside
  // the way taken, too.
  for (let k = 0; k < grounds.length; k++) {
    if (!shuts[k]) continue;
    const there = grounds.filter((_, i) => i === k || !shuts[i]);
    const shut = (z) => there.some((g) => near(g)(z));
    const open = choose(zones, ways(zones, strokes.kept, tee, shut));
    shuts[k] = lines.some((l) => places(zones, l).some(shut) && (l === all[0] || apart(zones, l, open)));
    // One less in the way is one more beside it.
    if (!shuts[k]) k = -1;
  }
  return grounds.map((g, k) => ({ on: on[k], shuts: shuts[k], off: Math.round(to(g)) }));
}

export const kindIndex = (k) => ZONE_KINDS.indexOf(k);
