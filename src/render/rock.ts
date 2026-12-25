import * as THREE from 'three';
import type { RockDef, RockKind, XZ } from '../course/types.ts';
import { inside } from '../course/plants.ts';
import { SHEETS, type RockSheets, type Sheet } from './rock-sheets.ts';

/**
 * What the steep ground is made of. The survey knows a wall to a metre and the photograph saw it from above, so both
 * leave a cliff smooth and smeared. Inside the polygons of a hole's `rock` this file dresses it from the side, with
 * sheets of real cliff (tools/textures/rock.py), and lays sand and stones on the slopes below. Up to about 35 degrees
 * the photograph gives the colour, for it saw such ground well. The steeper it is the more the kind of rock gives it, by
 * height, along the wall and where water ran down, and the photograph only its hue.
 *
 * terrain.ts asks for ROCK_HOLE before it reads the detail of the ground, so that a wall does not pay for the grass it
 * hides, and mixes it in with ROCK_OVER at the end. A ring calls ROCK_RING at the end of its colour.
 */

/** Order of the kinds in the shader. */
export const KINDS: readonly RockKind[] = [
  'basalt',
  'rhyolite',
  'tuff',
  'calcite',
  'andesite',
  'breccia',
  'scree',
];
/** Cells a side of the map of polygons. */
export const ROCK_CELLS = 512;
/** Polygons a hole may have. */
export const ROCK_MOST = 24;
/** Polygons that may lie on one another at one place. */
const DEEP = 4;

/**
 * Which polygons lie over each cell of a square: their numbers from 1 on, the last of the list first, 0 for no more.
 * Height decides between them in the shader, where the wall is known to a hand and not to a cell.
 */
export function rockMap(
  rock: readonly RockDef[],
  size: number,
  at: Readonly<XZ> = [0, 0],
  n = ROCK_CELLS,
): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(n * n * DEEP);
  const cell = size / n;
  const west = at[0] - size / 2;
  const north = at[1] - size / 2;
  for (let r = rock.length - 1; r >= 0; r--) {
    const p = rock[r]!.poly;
    for (let j = 0; j < n; j++) {
      const z = (j + 0.5) * cell + north;
      const cuts: number[] = [];
      for (let k = 0; k < p.length; k++) {
        const [ax, az] = p[k]!;
        const [bx, bz] = p[(k + 1) % p.length]!;
        if (az <= z !== bz <= z) cuts.push(ax + ((z - az) / (bz - az)) * (bx - ax));
      }
      cuts.sort((a, b) => a - b);
      for (let k = 0; k + 1 < cuts.length; k += 2) {
        const from = Math.max(0, Math.ceil((cuts[k]! - west) / cell - 0.5));
        const to = Math.min(n - 1, Math.ceil((cuts[k + 1]! - west) / cell - 0.5) - 1);
        for (let i = from; i <= to; i++) {
          const c = (j * n + i) * DEEP;
          for (let d = 0; d < DEEP; d++)
            if (!out[c + d]) {
              out[c + d] = r + 1;
              break;
            }
        }
      }
    }
  }
  return out;
}

/** The polygon whose rock is at a place, as the shader finds it: its number in the list, or -1. */
export function rockOver(rock: readonly RockDef[], x: number, y: number, z: number): number {
  for (let r = rock.length - 1; r >= 0; r--) {
    const { poly, from = -Infinity, to = Infinity } = rock[r]!;
    if (y > from && y < to && inside(poly, x, z) > 0) return r;
  }
  return -1;
}

/** The sheets that a hole's rock is made of. */
export const sheetsFor = (rock: readonly RockDef[]): Sheet[] =>
  SHEETS.filter((s) => rock.some((r) => LOOKS[r.kind].sheet[0] === s || LOOKS[r.kind].below[0] === s));

/** Everything the shader needs to know, for a square `size` metres wide around `at`. `textures` is where new ones are noted. */
export function rockUniforms(
  rock: readonly RockDef[],
  size: number,
  sheets: RockSheets,
  textures: THREE.Texture[],
  at?: XZ,
): Record<string, THREE.IUniform> {
  if (rock.length > ROCK_MOST) console.warn(`rock: only the last ${ROCK_MOST} of ${rock.length} are drawn`);
  const list = rock.slice(-ROCK_MOST);
  const map = new THREE.DataTexture(rockMap(list, size, at), ROCK_CELLS, ROCK_CELLS, THREE.RGBAFormat);
  map.needsUpdate = true;
  textures.push(map);
  const defs = Array.from({ length: ROCK_MOST }, (_, k) => {
    const r = list[k];
    return new THREE.Vector4(
      r ? KINDS.indexOf(r.kind) : 0,
      r?.from ?? -1e5,
      r?.to ?? 1e5,
      r ? (r.strength ?? 1) : 0,
    );
  });
  const layer = (name: Sheet) => sheets.names.indexOf(name);
  return {
    uRockMap: { value: map },
    uRock: { value: defs },
    uRockLay: {
      value: Array.from({ length: ROCK_MOST }, (_, k) => {
        const l = LOOKS[list[k]?.kind ?? 'scree'];
        // A column is no bundle of small columns.
        return new THREE.Vector3(layer(l.sheet[0]), layer(l.below[0]), l.sheet[0] === 'columns' ? 0 : 1);
      }),
    },
    uRockTint: {
      value: Array.from({ length: ROCK_MOST }, (_, k) => new THREE.Vector3(...(list[k]?.tint ?? [1, 1, 1]))),
    },
    uWall: { value: sheets.walls },
  };
}

const glsl = (c: readonly number[]) => `vec3(${c.map((v) => v.toFixed(3)).join(', ')})`;

interface Look {
  /** Two colours that change with height, two that change along the wall, and what runs down it. All linear albedo. */
  tones: readonly [Tone, Tone, Tone, Tone];
  stain: Tone;
  /** How much of the wall the stain takes, 0-1. */
  stained: number;
  /** How plainly it shows on the slopes below. */
  runs?: number;
  /** Colour of what lies below: broken stone, or crust. */
  fan: Tone;
  /** 1 - cosine of the slope from which on, and by which fully, rock looks out of its own debris. */
  bare: readonly [number, number];
  /** The same for the debris itself, before grass and litter take over. */
  loose: readonly [number, number];
  /** Metres from one height colour to the next. */
  beds: number;
  /** How much of the hue the photograph has a say in on a wall. */
  photo: number;
  /** Sheet of the wall, metres a tile, how far it stands out. */
  sheet: readonly [Sheet, number, number];
  /** The same for what lies below it. */
  below: readonly [Sheet, number, number];
}
type Tone = readonly [number, number, number];

/** Taken from photographs of each wall in the park, sunlit side. */
export const LOOKS: Record<RockKind, Look> = {
  // The Narrows, Overhanging Cliff: brown-grey, pale where dust lies.
  basalt: {
    tones: [
      [0.175, 0.14, 0.108],
      [0.125, 0.106, 0.092],
      [0.205, 0.152, 0.104],
      [0.15, 0.132, 0.118],
    ],
    stain: [0.062, 0.054, 0.05],
    stained: 0.35,
    fan: [0.21, 0.17, 0.13],
    bare: [0.42, 0.58],
    loose: [0.12, 0.24],
    beds: 9,
    photo: 0.25,
    sheet: ['columns', 18, 1],
    below: ['scree', 14, 0.8],
  },
  // The Grand Canyon: cream and yellow, pink and rust where iron was, brown by the river.
  rhyolite: {
    tones: [
      [0.54, 0.42, 0.235],
      [0.53, 0.365, 0.15],
      [0.47, 0.29, 0.19],
      [0.5, 0.44, 0.34],
    ],
    stain: [0.33, 0.145, 0.068],
    stained: 0.5,
    fan: [0.5, 0.39, 0.225],
    bare: [0.24, 0.38],
    loose: [0.07, 0.16],
    beds: 26,
    photo: 0.42,
    sheet: ['rhyolite', 40, 1],
    below: ['scree', 17, 0.6],
  },
  // Golden Gate, Fairy Falls, the hoodoos of The Narrows: tan and grey-brown, dark varnish, orange lichen.
  tuff: {
    tones: [
      [0.33, 0.265, 0.18],
      [0.25, 0.205, 0.15],
      [0.36, 0.27, 0.155],
      [0.28, 0.25, 0.205],
    ],
    stain: [0.085, 0.074, 0.066],
    stained: 0.45,
    fan: [0.33, 0.28, 0.205],
    bare: [0.26, 0.4],
    loose: [0.06, 0.15],
    beds: 14,
    photo: 0.45,
    sheet: ['joints', 36, 1],
    below: ['scree', 14, 0.8],
  },
  // Calcite Springs: white and cream, sulphur yellow, orange and rust where water runs. Not whiter than paper in shade,
  // or the sun burns it out.
  calcite: {
    tones: [
      [0.5, 0.48, 0.43],
      [0.5, 0.42, 0.22],
      [0.5, 0.41, 0.12],
      [0.33, 0.325, 0.31],
    ],
    stain: [0.4, 0.2, 0.08],
    stained: 0.72,
    runs: 0.6,
    fan: [0.5, 0.47, 0.41],
    bare: [0.34, 0.52],
    loose: [0.02, 0.07],
    beds: 17,
    photo: 0.6,
    sheet: ['calcite', 14, 1],
    below: ['calcite', 15, 0.9],
  },
  // The Thunderer, Barronette: dark flows of the Absarokas with paler rubble on every ledge.
  andesite: {
    tones: [
      [0.15, 0.122, 0.098],
      [0.118, 0.105, 0.098],
      [0.17, 0.125, 0.092],
      [0.135, 0.128, 0.108],
    ],
    stain: [0.06, 0.054, 0.052],
    stained: 0.4,
    fan: [0.195, 0.168, 0.138],
    bare: [0.2, 0.34],
    loose: [0.07, 0.17],
    beds: 40,
    photo: 0.5,
    sheet: ['ledges', 90, 1],
    below: ['scree', 16, 0.8],
  },
  // Tower Fall and the walls of The Narrows between the flows: rubble of the Absaroka volcanoes set in ash, grey-brown.
  breccia: {
    tones: [
      [0.27, 0.225, 0.172],
      [0.215, 0.187, 0.155],
      [0.31, 0.24, 0.16],
      [0.235, 0.215, 0.185],
    ],
    stain: [0.115, 0.1, 0.09],
    stained: 0.35,
    fan: [0.29, 0.24, 0.175],
    bare: [0.25, 0.4],
    loose: [0.07, 0.16],
    beds: 11,
    photo: 0.4,
    sheet: ['breccia', 32, 1],
    below: ['scree', 14, 0.8],
  },
  // A bare slope and no wall: sand, stones and what has rolled down.
  scree: {
    tones: [
      [0.34, 0.29, 0.215],
      [0.28, 0.24, 0.18],
      [0.36, 0.29, 0.19],
      [0.31, 0.28, 0.23],
    ],
    stain: [0.16, 0.135, 0.11],
    stained: 0.25,
    fan: [0.34, 0.29, 0.215],
    bare: [0.36, 0.52],
    loose: [0.05, 0.13],
    beds: 12,
    photo: 0.6,
    sheet: ['breccia', 26, 0.9],
    below: ['scree', 13, 0.9],
  },
};

const row = (name: string, type: string, f: (l: Look) => string) =>
  `const ${type} ${name}[${KINDS.length}] = ${type}[](${KINDS.map((k) => f(LOOKS[k])).join(', ')});\n`;
const num = (v: number) => v.toFixed(4);

export const ROCK_HEAD = /* glsl */ `
#ifndef HOLE
/** Conifers of a slope seen from across the valley, a cell each: cones, the lower before the upper, dark between them. */
float crowns(vec2 q) {
  float i = floor(q.x), x = abs(q.x - i - 0.5) * 2.0;
  float y = q.y + hash12(vec2(i, 3.7)) * 9.0, j = floor(y), r = hash12(vec2(i, j));
  y = (y - j) * (0.8 + 0.4 * r);
  return mix(0.42, 0.78 + 0.5 * r + 0.25 * y, smoothstep(0.2, -0.2, x - 1.05 + y));
}
#endif
#ifdef ROCK
uniform sampler2D uRockMap;
uniform vec4 uRock[${ROCK_MOST}]; // kind, from, to, strength
uniform vec3 uRockLay[${ROCK_MOST}]; // sheet of the wall, sheet of what lies below, 1 where the first is laid on itself in small
uniform vec3 uRockTint[${ROCK_MOST}];
uniform sampler2DArray uWall; // see RockSheets
${row('ROCK_A', 'vec3', (l) => glsl(l.tones[0]))}${row('ROCK_B', 'vec3', (l) => glsl(l.tones[1]))}${row('ROCK_C', 'vec3', (l) => glsl(l.tones[2]))}${row('ROCK_D', 'vec3', (l) => glsl(l.tones[3]))}${row('ROCK_STAIN', 'vec4', (l) => `vec4(${glsl(l.stain)}, ${num(l.stained)})`)}${row('ROCK_FAN', 'vec4', (l) => `vec4(${glsl(l.fan)}, ${num(l.photo)})`)}${row('ROCK_EDGE', 'vec4', (l) => `vec4(${[...l.bare, ...l.loose].map(num).join(', ')})`)}${row('ROCK_SHEET', 'vec4', (l) => `vec4(${[l.sheet[1], l.sheet[2], l.below[1], l.below[2]].map(num).join(', ')})`)}${row('ROCK_BEDS', 'vec2', (l) => `vec2(${num(l.beds)}, ${num(l.runs ?? 0.12)})`)}
/** The polygon this place belongs to: number, or -1. The edge between two is ragged, by \`ragged\` metres. \`gap\`: metres below the next. */
int rockAt(vec3 p, float ragged, out float gap) {
  gap = 1e3;
  float n = vnoise(p.xz / ragged * 0.7), m = vnoise(p.zx / ragged * 0.9 + 31.0);
  vec2 at = (p.xz + (vec2(n, m) - 0.5) * 1.6 * ragged - uAt) / uField.y + 0.5;
  if (at != clamp(at, 0.0, 1.0)) return -1;
  vec4 id = floor(texelFetch(uRockMap, ivec2(at * ${ROCK_CELLS}.0), 0) * 255.0 + 0.5);
  // Flows end in steps, a few columns each.
  float y = p.y + (floor(n * 5.0) - 2.0) * 0.8 + (m - 0.5) * 3.0;
  for (int k = 0; k < ${DEEP}; k++) {
    int i = int(id[k]) - 1;
    if (i < 0) return -1;
    if (y > uRock[i].y && y < uRock[i].z) return i;
    if (y <= uRock[i].y) gap = min(gap, uRock[i].y - y);
  }
  return -1;
}
/** One sheet from the front. RGB: colour around 1, A: height; \`n\`: slope along it and up it. */
vec4 sheet(float layer, vec2 q, vec2 qx, vec2 qy, out vec2 n) {
  // The files are stored top row first.
  const vec2 up = vec2(1.0, -1.0);
  vec3 uv = vec3(q * up, layer);
  n = textureGrad(uWall, vec3(uv.xy, layer + float(textureSize(uWall, 0).z / 2)), qx * up, qy * up).rg * 2.0 - 1.0;
  n /= sqrt(max(1.0 - dot(n, n), 0.06));
  vec4 c = textureGrad(uWall, uv, qx * up, qy * up);
  return vec4(c.rgb * 2.0, c.a);
}
/** Metres along the wall and up it. Debris leans: there it is metres up the slope. */
vec2 onWall(vec3 p, vec2 t, float steep) {
  return vec2(dot(p.xz, t), mix(-1.2 * dot(p.xz, vec2(t.y, -t.x)), p.y, steep));
}
struct Stone { vec3 color; vec3 normal; float share; float lit; };
/**
 * What the wall is made of at \`p\`. \`flat_\`: normal of the ground; \`broad\`: the same over some metres;
 * \`hollow\`: below 0 on a rib, above 0 in a gully; \`photo\`: the photograph here, \`low\`: around here; \`green\`: how much grows here; \`grow\`: sheets are laid this much larger.
 */
Stone stoneAt(vec3 p, vec3 px, vec3 py, vec3 flat_, vec2 broad, float hollow, vec3 photo, vec3 low, float green, int id, float gap, float grow, float dist) {
  Stone s = Stone(vec3(0.0), vec3(0.0), 0.0, 1.0);
  int kind = int(uRock[id].x);
  bool blocky = kind == ${KINDS.indexOf('tuff')};
  vec4 edge = ROCK_EDGE[kind], what = ROCK_SHEET[kind];
  float tilt = 1.0 - flat_.y;
  if (tilt < edge.z * 0.7) return s;
  // Lumps some metres across, on the wall as on the slope: they fray every border below.
  float lump = vnoise(vec2(p.x + p.z * 0.6, p.y * 0.8 + p.z * 0.5) * 0.31 / grow);
  float bare = smoothstep(edge.x, edge.y, tilt + (lump - 0.5) * 0.14);
  // The face looks one of eight ways.
  float turn = atan(broad.y, broad.x) / 0.7853982 + 0.5 + (lump - 0.5) * 0.24, k = floor(turn), f = turn - k;
  float a = k * 0.7853982 + 1.5707963;
  vec2 ta = vec2(cos(a), sin(a)), face = vec2(ta.y, -ta.x);
  // The light in the sheets comes from the right: turned round where the sun of the hole comes from the left.
  float turned = dot(uSunDir.xz, ta) < 0.0 ? -1.0 : 1.0;
  vec4 c = vec4(1.0, 1.0, 1.0, 0.5); vec2 n = vec2(0.0), q = vec2(0.0), qx = q, qy = q;
  float w = 0.0, rise = 0.0;
  vec4 tuft = vec4(0.0);
  // No bed is as thick as the next.
  float bend = (vnoise(vec2(dot(p.xz, ta) * 0.013, p.y * 0.03) / grow) - 0.5) * 9.0 * grow;
  if (bare > 0.02) {
    vec2 one = vec2(turned, 1.0) / (what.x * grow);
    q = (onWall(p, ta, 1.0) + vec2(0.0, bend)) * one; qx = onWall(px, ta, 1.0) * one; qy = onWall(py, ta, 1.0) * one;
    // Tuff cools into blocks. Laid level and square the joints read as brickwork: here they wander, and rows break off.
    float along = dot(p.xz, ta);
    if (blocky) q += (vec2(vnoise(vec2(along, p.y) * 0.045 / grow), vnoise(vec2(along + 37.0, p.y) * 0.05 / grow)) - 0.5) * vec2(3.0, 5.0) * grow * one;
#ifdef RELIEF
    // What stands out hides what lies behind it. From a blurred relief: a sharp one would tear the picture into swirls.
    float wide = float(textureSize(uWall, 0).x), level = log2(max(length(qx), length(qy)) * wide), deep = 1.4 * grow * what.y;
    if (dist < 160.0 * grow) {
      vec3 v = normalize(cameraPosition - p);
      float high = textureLod(uWall, vec3(q * vec2(1.0, -1.0), uRockLay[id].x), max(log2(wide * deep * 0.3 / (what.x * grow)), level)).a;
      q += (high - 0.6) * deep * vec2(dot(v.xz, ta), v.y) / max(dot(v.xz, face), 0.6) * 0.7 * smoothstep(160.0 * grow, 80.0 * grow, dist) * one;
    }
#endif
    c = sheet(uRockLay[id].x, q, qx, qy, n);
    if (blocky) {
      // From afar one sees bays and buttresses, not every joint.
      float far = 0.45 * smoothstep(60.0, 220.0, dist);
      c.rgb = mix(c.rgb, textureGrad(uWall, vec3(q * vec2(1.0, -1.0), uRockLay[id].x), qx * 9.0, qy * 9.0).rgb * 2.0, far);
      n *= 1.0 - far;
    }
#ifdef RELIEF
    // And keeps the sun from it.
    float sunny = dot(uSunDir.xz, face);
    if (sunny > 0.03 && level < 3.0) {
      vec2 slide = vec2(dot(uSunDir.xz, ta), uSunDir.y) / max(sunny, 0.25) * deep * one;
      float open_ = 1.0;
      for (int k = 1; k <= RELIEF; k++) {
        float d = (1.0 - c.a) * float(k) / float(RELIEF + 1);
        float h = textureLod(uWall, vec3((q + slide * d) * vec2(1.0, -1.0), uRockLay[id].x), max(level, 0.0)).a;
        open_ = min(open_, 1.0 - smoothstep(0.02, 0.16, h - c.a - d));
      }
      s.lit = mix(1.0, open_, smoothstep(3.0, 2.0, level));
    }
#endif
    n.x *= turned;
    // Two faces meet in an edge: where the stones of one stand higher, there it goes on.
    float meet = 0.5 - abs(f - 0.5);
    if (meet < 0.07) {
      float b = (f > 0.5 ? k + 1.0 : k - 1.0) * 0.7853982 + 1.5707963;
      vec2 tb = vec2(cos(b), sin(b)), m;
      vec2 two = vec2(dot(uSunDir.xz, tb) < 0.0 ? -1.0 : 1.0, 1.0) / (what.x * grow);
      vec4 d = sheet(uRockLay[id].x, (onWall(p, tb, 1.0) + vec2(5.3, bend)) * two, onWall(px, tb, 1.0) * two, onWall(py, tb, 1.0) * two, m);
      float mine = smoothstep(-0.05, 0.05, meet * 1.6 + 0.35 * (c.a - d.a));
      c = mix(d, c, mine); n = mix(m, n, mine); s.lit = mix(1.0, s.lit, mine);
    }
    // The same sheet again, much larger: no two bays of a wall are alike.
    // Of blocks only the broad light and dark of it: its joints, so large, would draw a grid of their own.
    vec3 big = blocky
      ? textureLod(uWall, vec3(q * vec2(0.231, -0.231) + 0.37, uRockLay[id].x), max(log2(float(textureSize(uWall, 0).x)) - 4.5, 0.0)).rgb * 2.0
      : textureGrad(uWall, vec3(q * vec2(0.231, -0.231) + 0.37, uRockLay[id].x), qx * 0.12, qy * 0.12).rgb * 2.0;
    c.rgb *= mix(vec3(1.0), big, blocky ? 1.0 : 0.55);
    // And smaller, for its stones from a stone's throw.
    float close = smoothstep(95.0, 30.0, dist) * uRockLay[id].z;
    if (close > 0.0) {
      vec2 m; vec4 d = sheet(uRockLay[id].x, q * 4.3 + 0.21, qx * 4.3, qy * 4.3, m);
      c.rgb *= mix(vec3(1.0), d.rgb, close * 0.6);
      n += vec2(m.x * turned, m.y) * close * 0.55;
    }
    rise = what.y; w = 1.0;
  }
  if (bare < 0.98) {
    vec2 one = vec2(turned, 1.0) / (what.z * grow), m;
    vec2 e = onWall(p, ta, 0.0) * one, ex = onWall(px, ta, 0.0) * one, ey = onWall(py, ta, 0.0) * one;
    vec4 d = sheet(uRockLay[id].y, e, ex, ey, m);
    m.x *= turned;
    d.rgb *= mix(vec3(1.0), textureGrad(uWall, vec3(e * vec2(0.37, -0.37) + 0.6, uRockLay[id].y), ex * 0.2, ey * 0.2).rgb * 2.0, 0.6);
    float close = smoothstep(50.0, 14.0, dist);
    if (close > 0.0) {
      vec2 g; vec4 t = sheet(uRockLay[id].y, e * 3.7 + 0.13, ex * 3.7, ey * 3.7, g);
      d.rgb *= mix(vec3(1.0), t.rgb, close * 0.7);
      m += vec2(g.x * turned, g.y) * close * 0.6;
    }
    // Runnels, where rain runs fast.
    float run = abs(vnoise(vec2(dot(p.xz, ta) * 0.55, dot(p.xz, face) * 0.05) / grow) - 0.5) * 2.0;
    d.rgb *= 1.0 - 0.3 * smoothstep(0.3, 0.0, run) * smoothstep(0.1, 0.22, tilt);
#ifdef RELIEF
    // Sage and dry grass hold on here and there: at most one tuft to a square, whole within it. None on hot ground.
    float side = 2.4 * grow, meter = max(length(ex), length(ey)) * what.z * grow;
    if (kind != ${KINDS.indexOf('calcite')} && meter < 1.2) {
      vec2 at = onWall(p, ta, 0.0) / side, cell = floor(at);
      float h = hash12(cell + k * 19.0), g = hash12(cell.yx + 7.7 + k * 5.0), big = (0.2 + 0.32 * h * h) * grow;
      vec2 o = (at - cell - 0.5 - (vec2(g, fract(h * 37.0)) - 0.5) * 0.5) * side / big;
      float soft = clamp(meter / big, 0.2, 1.0);
      float here = step(fract(g * 53.0), 0.32 + 0.5 * green + 0.5 * (lump - 0.5)) * smoothstep(0.36, 0.26, tilt) * smoothstep(1.2, 0.5, meter);
      // Its shade lies below it.
      d.rgb *= 1.0 - 0.5 * here * smoothstep(1.0 + soft, 1.0 - soft, length(o + vec2(0.35 * turned, 0.6)));
      tuft = vec4(mix(vec3(0.115, 0.115, 0.066), vec3(0.3, 0.235, 0.125), smoothstep(0.3, 0.8, g)), here * smoothstep(1.0 + soft, 1.0 - soft, length(o) + (d.a - 0.5) * 1.2));
      m = mix(m, o * 1.1, tuft.a);
    }
#endif
    // Rock looks out of its debris, stone by stone.
    w = bare < 0.02 ? 0.0 : smoothstep(-0.12, 0.12, bare - 0.5 + 0.7 * (c.a - 0.5) - 0.3 * (d.a - 0.5));
    // It lies in the shade of the rock above it.
    d.rgb *= 1.0 - 0.45 * smoothstep(0.35, 0.0, abs(w - 0.25)) * step(0.02, bare);
    c = mix(d, c, w); n = mix(m, n, w); rise = mix(what.w, what.y, w); s.lit = mix(1.0, s.lit, w);
    q = mix(e, q, step(0.5, w)); qx = mix(ex, qx, step(0.5, w)); qy = mix(ey, qy, step(0.5, w));
  }
#ifdef HOLE
  // The grain of the stone, for whoever stands close.
  float near = exp(-dist / 26.0);
  if (near > 0.06) {
    // Stones are made of stones: its own sheet once more, a metre wide. A small column would look like a comb.
    vec2 g; vec4 t = sheet(w > 0.5 && uRockLay[id].z > 0.5 ? uRockLay[id].x : uRockLay[id].y, q * 17.0 + 0.4, qx * 17.0, qy * 17.0, g);
    c.rgb *= mix(vec3(1.0), t.rgb, (near - 0.06) * 0.85);
    n += vec2(g.x * turned, g.y) * (near - 0.06) * 0.7;
  }
#endif
  s.normal = (vec3(ta.x, 0.0, ta.y) * n.x + mix(vec3(-face.x, 0.6, -face.y), vec3(0.0, 1.0, 0.0), w) * n.y) * rise;

  // Colour: by height, along the wall, and what the rain has carried down.
  float along = dot(p.xz, ta);
  float place = vnoise(vec2(along * 0.034, p.y * 0.02) + 3.0) * 0.7 + lump * 0.3;
  float bed = vnoise(vec2(dot(p.xz, vec2(0.7)) * 0.012, p.y / ROCK_BEDS[kind].x + 0.8 * place) + float(kind) * 7.0);
  float streak = vnoise(vec2(along * 0.62, p.y * 0.03) / grow) * 0.75 + 0.25 * lump;
  vec3 tone = mix(mix(ROCK_A[kind], ROCK_B[kind], smoothstep(0.3, 0.7, bed)), mix(ROCK_C[kind], ROCK_D[kind], smoothstep(0.35, 0.65, bed)), smoothstep(0.35, 0.65, place));
  vec4 stain = ROCK_STAIN[kind];
  // Rust and dust are washed into the gullies.
  float stained = smoothstep(1.0 - stain.a * 0.75, 1.12 - stain.a * 0.45, streak + (place - 0.5) * 0.7 + (0.5 - c.a) * 0.3 + clamp(hollow, -0.5, 0.8) * 0.35);
  tone = mix(ROCK_FAN[kind].rgb * (0.9 + 0.2 * place), tone, mix(0.3, 1.0, w));
  tone *= uRockTint[id];
  // The photograph knows the real yellow from the real white, but not in the shade it was taken in.
  const vec3 Y = vec3(0.2126, 0.7152, 0.0722);
  float lum = dot(low, Y), mine = dot(tone, Y);
  // Air and haze between the ground and the aeroplane have taken a third of its colour.
  vec3 hue = max(mix(vec3(1.0), low / max(lum, 0.02) * vec3(1.03, 1.0, 0.9), 1.5), 0.05);
  // Shade on it is blue, moss green. The stone is neither.
  hue = min(hue, vec3(9.0, 0.97, 0.91) * hue.r);
  float sees = smoothstep(0.03, 0.12, lum);
  vec3 wall = mix(tone, hue * mine * clamp(pow(lum / 0.33, 0.45), 0.55, 1.18), clamp(ROCK_FAN[kind].a * sees, 0.0, 0.9));
  // Ground that leans as little as a slope of sand it saw as it is, stones and all.
  float lit = dot(photo, Y);
  vec3 ground = max(mix(vec3(lit), photo, 1.25) * vec3(1.06, 0.995, 0.88), 0.0);
  // Where the sun stood straight above it is burnt out.
  ground /= 1.0 + 1.1 * max(lit - 0.3, 0.0);
  // Its green is moss and sulphur in the shade; stone and sand are neither.
  ground.g = min(ground.g, ground.r * 0.955);
  ground = mix(ground, tone * (lit / max(mine, 0.02)), 0.4);
  tone = mix(ground, wall, max(smoothstep(0.17, 0.36, tilt), 1.0 - sees) * mix(0.75, 1.0, w));
  tone = mix(tone, stain.rgb * uRockTint[id], stained * mix(ROCK_BEDS[kind].y, 0.8, w));
  // Below a lava flow the softer bed has worn back: shade, then damp and dust.
  s.color = tone * c.rgb * mix(0.2, 1.0, smoothstep(0.0, 2.6, gap)) * mix(0.75, 1.0, smoothstep(1.0, 8.0, gap)) * clamp(1.0 - 0.45 * hollow, 0.5, 1.15);
  s.color = mix(s.color, tuft.rgb * (0.75 + 0.5 * c.a), tuft.a * (1.0 - w));
  float loose = smoothstep(edge.z, edge.w, tilt + (lump - 0.5) * 0.06 + (c.a - 0.5) * 0.05);
  // Grass and moss lose their hold where it is steep.
  green *= smoothstep(0.3, 0.13, tilt + (0.5 - lump) * 0.16);
  s.share = max(w * step(0.02, bare), loose * (1.0 - green)) * uRock[id].w;
  return s;
}
#endif
`;

/** In HOLE_COLOR, once it is known what is mown. Turf, sand, water and wood keep their ground. */
export const ROCK_HOLE = /* glsl */ `
  Stone_ stone = Stone_(vec3(0.0), 0.0, 1.0);
  vec3 stoneC = vec3(0.0);
#ifdef ROCK
  {
    // Round a green on the brink the rough ends where the wall begins. The bank of a bunker is no wall.
    float brink = 0.0;
    if (rough > 0.0 && groundN.y < 0.83) {
      vec2 far = textureLod(uNormals, fuv, 4.5).rg;
      brink = smoothstep(0.17, 0.3, 1.0 - groundN.y) * smoothstep(0.13, 0.22, 1.0 - sqrt(max(1.0 - dot(far, far), 0.0)));
    }
    float keep = 1.0 - max(max(mown, sandM), max(rough * (1.0 - brink), waterM));
    if (keep > 0.0 && groundN.y < 0.985) {
      float gap;
      int id = rockAt(wp, 5.0, gap);
      if (id >= 0) {
        vec3 low = textureLod(uPhoto, vec2(fuv.x, 1.0 - fuv.y), 3.5).rgb;
        low = pow(low, vec3(uGrade.z)) * uGrade.x;
        // Small ribs have faces of their own.
        vec2 broad = textureLod(uNormals, fuv, 3.5).rg + 0.6 * textureLod(uNormals, fuv, 1.0).rg;
        float hollow = 0.0;
#ifdef RELIEF
        // What the survey knows of ribs and gullies: the hollows lie in shade, the ribs in the light.
        vec2 e = vec2(2.5 / uField.y, 0.0);
        hollow = textureLod(uNormals, fuv - e.xy, 1.0).r - textureLod(uNormals, fuv + e.xy, 1.0).r + textureLod(uNormals, fuv - e.yx, 1.0).g - textureLod(uNormals, fuv + e.yx, 1.0).g;
#endif
        Stone s = stoneAt(wp, wx, wy, groundN, broad, hollow, photo, low, clamp(cov.g + cov.r * 1.4, 0.0, 1.0), id, gap, 1.0, dist);
        stoneC = s.color;
        s.share *= keep;
        stone = Stone_(s.normal * s.share, s.share, mix(1.0, s.lit, s.share));
      }
    }
  }
#endif
`;

/** At the end of HOLE_COLOR. */
export const ROCK_OVER = /* glsl */ `
  diffuseColor.rgb = mix(diffuseColor.rgb, stoneC, stone.share);
`;

/**
 * In a ring, before the rock. A photograph from above has no trees on it, only their tops, and on a slope across the
 * valley it smears even those. Where it is dark and green, rows of crowns stand on the slope: as fine as they are over
 * there, and gone where one would be smaller than a pixel. `ringAt` is the place, `wood` how much forest it is.
 */
export const RING_WOOD = /* glsl */ `
  vec3 ringAt = cameraPosition + vRay;
  float wood = smoothstep(0.9, 1.05, photo.g / max(photo.r, 1e-3)) * smoothstep(0.17, 0.07, photo.g) * step(length(vXZ), 16000.0);
  {
    vec2 b = textureLod(uNormals, fuv, 1.0).rg;
    float turn = floor(atan(b.y, b.x) / 0.7853982 + 0.5) * 0.7853982;
    vec2 q = vec2(dot(ringAt.xz, vec2(-sin(turn), cos(turn))), ringAt.y), px = fwidth(q);
    float lean = smoothstep(0.015, 0.06, 1.0 - groundN.y);
    float seen = smoothstep(4.4, 1.6, max(px.x, px.y * 0.7)) * lean * wood;
    if (seen > 0.0) {
      float c = crowns(q / vec2(6.2, 9.5));
#ifndef LEAN
      c = max(c, 0.92 * crowns(q / vec2(7.4, 11.0) + 0.47));
#endif
      diffuseColor.rgb *= mix(1.0, c * 1.12, seen);
    }
    // Beyond that, stands: some older and darker than the next. And on open ground runnels, down the slope.
    float far = smoothstep(26.0, 9.0, max(px.x, px.y));
    float stand = vnoise(q / vec2(23.0, 31.0)) * 0.6 + vnoise(q / vec2(9.0, 14.0) + 5.0) * 0.4 - 0.5;
    float runnel = vnoise(q / vec2(13.0, 90.0)) * 0.6 + vnoise(q / vec2(6.0, 24.0) + 3.0) * 0.4 - 0.5;
    diffuseColor.rgb *= 1.0 + far * lean * mix(0.5 * runnel, 0.7 * stand, wood);
  }
`;

/** At the end of RING_COLOR. */
export const ROCK_RING = /* glsl */ `
  Stone_ stone = Stone_(vec3(0.0), 0.0, 1.0);
#ifdef ROCK
  vec3 ax_ = dFdx(ringAt), ay_ = dFdy(ringAt);
  if (groundN.y < 0.96) {
    float gap;
    int id = rockAt(ringAt, 24.0, gap);
    if (id >= 0) {
      vec2 broad = textureLod(uNormals, fuv, 2.0).rg;
      vec3 low = textureLod(uPhoto, vec2(fuv.x, 1.0 - fuv.y), 2.0).rgb;
      low = pow(low, vec3(uGrade.z)) * uGrade.x;
      Stone s = stoneAt(ringAt, ax_, ay_, groundN, broad, 0.0, photo, low, max(wood, smoothstep(1.0, 1.15, photo.g / max(photo.r, 1e-3))), id, gap, 1.7, length(vRay));
      s.share *= 1.0 - wood * 0.85;
      diffuseColor.rgb = mix(diffuseColor.rgb, s.color, s.share);
      stone = Stone_(s.normal * s.share, s.share, mix(1.0, s.lit, s.share));
    }
  }
#endif
`;

/** After ROCK_RING: old snow. It lies where the wind drops it and the sun does not reach: high up, turned north, in the hollows. */
export const SNOW_RING = /* glsl */ `
#ifdef SNOW
  {
    float y = ringAt.y, s = uField.y / 512.0;
    vec2 e = vec2(clamp(s, 7.0, 40.0) / uField.y, 0.0);
    float lod = log2(max(e.x * uField.x * 0.7, 1.0));
    float hollow = textureLod(uNormals, fuv - e.xy, lod).r - textureLod(uNormals, fuv + e.xy, lod).r + textureLod(uNormals, fuv - e.yx, lod).g - textureLod(uNormals, fuv + e.yx, lod).g;
    vec2 b = textureLod(uNormals, fuv, lod + 1.0).rg;
    float patchy = fbm(vec2(dot(vXZ, vec2(0.8, 0.6)), y * 1.7) / 46.0) - 0.5;
    // In the lee of a ledge it keeps to the ledge, in thin lines.
    float shelf = smoothstep(0.62, 0.86, groundN.y);
    float score = 0.42 * clamp(hollow * 1.6, -0.6, 1.0) + 0.34 * clamp(-b.y * 1.7, -1.0, 1.0) + 0.3 * clamp((y - 2700.0) / 420.0, -1.4, 1.0) + 0.5 * patchy + 0.16 * shelf - 0.5 * smoothstep(0.66, 0.42, groundN.y);
    float lies = smoothstep(0.0, 0.12, score - mix(0.62, -0.5, uSnow)) * step(0.001, uSnow);
    // Not under trees, and grey with dust by September.
    lies *= 1.0 - smoothstep(1.0, 1.2, photo.g / max(photo.r, 1e-3)) * smoothstep(0.2, 0.08, photo.g);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.74, 0.76, 0.79) * (0.88 + 0.2 * patchy), lies);
    stone.normal *= 1.0 - 0.75 * lies;
  }
#endif
`;

/** Declared even without rock, so that what follows in terrain.ts can count on it. */
export const ROCK_TYPE = 'struct Stone_ { vec3 normal; float share; float lit; };\n';
