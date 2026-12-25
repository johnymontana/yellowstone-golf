/**
 * Hole data as the pipeline writes it (tools/geo/bake.py → public/holes/<id>/).
 *
 * World frame, used everywhere: metres, x = east, y = up (true elevation above sea level),
 * z = south, origin at the centre of the hole's square. Headings are compass degrees:
 * 0 = north (−z), 90 = east (+x).
 */
import type { PlantsDef } from './plants.ts';

export type XZ = [x: number, z: number];

export type TeeId = 'gold' | 'blue' | 'white' | 'red';

export interface Tee {
  at: XZ;
  /** Elevation of the pad. */
  y: number;
  /** Compass heading of the line of play. */
  yaw: number;
  /** Length of the hole from this tee along `path`. */
  yards: number;
  /** A timber deck on posts instead of a pad of earth: width and length of its turf. */
  deck?: [number, number];
}

export interface Landmark {
  model: string;
  name: string;
  at: XZ;
  yaw?: number;
  radius: number;
  height: number;
  line?: XZ[];
}

export interface Spring {
  name: string | null;
  kind: 'hot_spring' | 'geyser';
  at: XZ;
  y: number;
  poly: XZ[] | null;
}

export interface GridCoding {
  /** elevation = base + value * scale */
  base: number;
  scale: number;
  /** Posts per side. */
  n: number;
}

export interface GeyserDef {
  /** Key of the feature in the graph (Feature.id). */
  id: string;
  name: string;
  at: XZ;
  /** Typical eruption height in metres. */
  height: number;
  /** A narrow hose from a cone, or a wide pool that throws bursts. */
  style?: 'cone' | 'fountain';
  /** Compass heading and degrees from upright of a jet that does not stand straight. The wind adds to it. */
  lean?: { az: number; deg: number };
  /** The visit is planned round it: it goes soon after the player comes to the tee, or as the ball comes to the green. */
  due?: 'tee' | 'green';
}

/** How the river of a hole looks. What is left out comes from the aerial photo and the fall of its bed. */
export interface CurrentDef {
  /** Linear albedo of deep water: 0.03, 0.085, 0.07 is a deep green river. */
  color?: [r: number, g: number, b: number];
  /** Metres per second on the surface. */
  speed?: number;
  /** 0-1: a clear shallow stream over stones and long weed. */
  weed?: number;
  /** How much of it breaks white where its bed is steep: 1 as the slope says, 0 none. */
  white?: number;
  /** Size of its waves and foam: 1 in a river, 0.5 or 0.25 in a creek. The pattern stays whole only at halves. */
  grain?: 1 | 0.5 | 0.25;
}

/** A hot pool seen from close up, see hot-pools.ts. */
export interface PoolDef {
  at: XZ;
  /** Of its water, metres. */
  radius: number;
  /** Its steam against that of other springs of its size: 1 as much, 0 none. */
  steam?: number;
}

export interface FallsDef {
  name: string;
  /** Middle of the lip and of the foot: x, z, elevation. */
  top: [x: number, z: number, y: number];
  bottom: [x: number, z: number, y: number];
  /** Width at the lip. Under 6 m the fall is drawn as single gouts and threads, see fall-path.ts. */
  width: number;
  /** `ribbon`: free fall, then down what rock it meets. `stepped`: down ledges all the way. */
  style?: 'ribbon' | 'stepped';
  /** Width at the foot, where the water has spread over rock. */
  foot?: number;
}

/** The thing people come to this hole to see: the opening view, the turn of the lens at the ball, the background of the green. */
export interface SightDef {
  name: string;
  /** Its middle, or the top of a mountain: x, z, elevation. May lie outside the square. */
  at: [x: number, z: number, y: number];
  /** Where the lens stands for the opening view; without it above the first tee. */
  from?: [x: number, z: number, y: number];
  /** What the opening view looks at, where that is not the sight itself: something near that play leaves behind. Needs `from`. */
  look?: [x: number, z: number, y: number];
  /** Seconds the opening view stays, 3 if missing. */
  hold?: number;
  /** Degrees the lens may turn from the line of play toward it at the ball, 8 if missing. */
  turn?: number;
  /** From the opening view the fly-over goes by these points before it joins the line of play, without a cut. Needs `from`. */
  way?: [x: number, z: number, y: number][];
}

export type RockKind = 'basalt' | 'rhyolite' | 'tuff' | 'calcite' | 'andesite' | 'breccia' | 'scree';

/** What steep ground is made of, in the square and in the near ring. Later entries lie over earlier ones. */
export interface RockDef {
  poly: XZ[];
  kind: RockKind;
  /** Only between these elevations. */
  from?: number;
  to?: number;
  /** 0-1: how much of the photograph the rock covers. */
  strength?: number;
  /** Multiplies the colours of the kind: red, green, blue. */
  tint?: [number, number, number];
}

export interface WildlifeDef {
  species: string;
  at: XZ;
  /** The herd grazes within this radius. */
  radius: number;
  count: number;
}

export interface HoleJson {
  id: string;
  number: number;
  name: string;
  /** Real place name shown under the hole's name. */
  place: string;
  par: number;
  /** One or two sentences: how the hole plays. */
  blurb: string;
  lon: number;
  lat: number;
  /** UTM 12N (EPSG:26912) coordinates of the origin. */
  e0: number;
  n0: number;
  /** Side of the square, metres. */
  size: number;
  height: GridCoding;
  rings: Record<'ring4' | 'ring32' | 'ring128', GridCoding & { size: number }>;
  light: { date: string; time: string; mood?: string };
  sun: { azimuth: number; altitude: number };
  /** Prevailing wind: direction it blows FROM (compass) and typical range in m/s. */
  wind: { from: number; min: number; max: number };
  tees: Partial<Record<TeeId, Tee>>;
  /** Hole positions: x, z, elevation. */
  pins: [x: number, z: number, y: number][];
  /** Line of play after the tee: landing areas, then the middle of the green. */
  path: XZ[];
  green: XZ[];
  /** A gorge beside play: nobody climbs after a ball that lies `below` this elevation. `drop`: where play goes on then. */
  canyon?: { below: number; drop?: XZ };
  bunkers: XZ[][];
  /** Turf runs out into the wild ground in tongues and bays, not along a line. */
  ragged?: boolean;
  /** Its roads are laid by tools/geo/pave.py, in a grey of their own that nothing cures to straw. */
  asphalt?: boolean;
  /** Colour of the bunker sand: pale quartz, black obsidian or ochre rhyolite. */
  sand?: 'pale' | 'black' | 'ochre';
  trees: number;
  springs: Spring[];
  geysers?: GeyserDef[];
  falls?: FallsDef[];
  sight?: SightDef;
  /** Striped posts to aim at where a landing area is not seen from the tee. */
  posts?: XZ[];
  current?: CurrentDef;
  pools?: PoolDef[];
  /** Small waves break along the shore of the lake. */
  surf?: boolean;
  rock?: RockDef[];
  /** Old snow in the shaded gullies of the mountains around, 0-1. */
  snow?: number;
  /** A square of finer survey for a mountain close by: sector.bin, sectorlight.bin, sector.webp. */
  sector?: GridCoding & { size: number; at: XZ };
  /** Steam sources that are not springs on the map. */
  steam?: { at: XZ; radius: number; rate: number }[];
  plants?: PlantsDef;
  /** Groves of aspen that tools/geo/woods.py planted. */
  aspens?: { poly: XZ[]; share: number }[];
  wildlife?: WildlifeDef[];
  boardwalks: XZ[][];
  /** Boardwalks wider than two metres, `half` of it to each side of the line, and long seats without a back. */
  platforms?: { line: XZ[]; half: number; rail?: boolean }[];
  benches?: XZ[][];
  roads: { kind: string; pts: XZ[]; bridge: boolean; width?: number }[];
  streams: { kind: string; name: string | null; pts: XZ[] }[];
  buildings: { name: string | null; poly: XZ[]; height?: number }[];
  /** Cones, pillars and a viaduct with a model of their own; a ball bounces off them. `line`: the road a viaduct carries. */
  landmarks?: Landmark[];
  /** Loose rocks in a creek or along a river: x, z and metres across. A ball passes them by: they lie in the water. */
  boulders?: [number, number, number][];
  sources: Record<string, string[]>;
}
