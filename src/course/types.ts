/**
 * Hole data as the pipeline writes it (tools/geo/bake.py → public/holes/<id>/).
 *
 * World frame, used everywhere: metres, x = east, y = up (true elevation above sea level),
 * z = south, origin at the centre of the hole's square. Headings are compass degrees:
 * 0 = north (−z), 90 = east (+x).
 */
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
}

export interface FallsDef {
  name: string;
  /** Middle of the lip and of the foot: x, z, elevation. */
  top: [x: number, z: number, y: number];
  bottom: [x: number, z: number, y: number];
  width: number;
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
  bunkers: XZ[][];
  /** Colour of the bunker sand: pale quartz, black obsidian or ochre rhyolite. */
  sand?: 'pale' | 'black' | 'ochre';
  trees: number;
  springs: Spring[];
  geysers?: GeyserDef[];
  falls?: FallsDef[];
  /** Steam sources that are not springs on the map. */
  steam?: { at: XZ; radius: number; rate: number }[];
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
  sources: Record<string, string[]>;
}
