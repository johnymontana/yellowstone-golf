/** Surface ids. 0-11 come from surface.bin (keep in step with SURFACE in tools/geo/bake.py). */
export const Surface = {
  meadow: 0,
  sage: 1,
  forest: 2,
  sinter: 3,
  mat: 4,
  rock: 5,
  water: 6,
  paved: 7,
  gravel: 8,
  boardwalk: 9,
  hotwater: 10,
  scree: 11,
  tee: 20,
  green: 21,
  fringe: 22,
  fairway: 23,
  firstCut: 24,
  rough: 25,
  sand: 26,
} as const;
export type SurfaceName = keyof typeof Surface;
export type SurfaceId = (typeof Surface)[SurfaceName];

const NAMES = Object.fromEntries(Object.entries(Surface).map(([k, v]) => [v, k])) as Record<
  SurfaceId,
  SurfaceName
>;
export const surfaceName = (id: SurfaceId): SurfaceName => NAMES[id];

/** What a player calls it. */
export const SURFACE_LABEL: Record<SurfaceName, string> = {
  meadow: 'Meadow grass',
  sage: 'Sagebrush',
  forest: 'Forest floor',
  sinter: 'Thermal ground',
  mat: 'Bacterial mat',
  rock: 'Rock',
  water: 'Water',
  paved: 'Pavement',
  gravel: 'Gravel',
  boardwalk: 'Boardwalk',
  hotwater: 'Hot spring',
  scree: 'Scree',
  tee: 'Tee',
  green: 'Green',
  fringe: 'Fringe',
  fairway: 'Fairway',
  firstCut: 'First cut',
  rough: 'Rough',
  sand: 'Sand',
};

/** Thermal ground is out of play: the ball is never fetched from it and nobody walks on it. */
export const isThermal = (s: SurfaceId) =>
  s === Surface.sinter || s === Surface.mat || s === Surface.hotwater;
export const isWater = (s: SurfaceId) => s === Surface.water || s === Surface.hotwater;
