/** Three tiers. `auto` starts from a guess and the frame governor moves render scale, then tier. */
export type Tier = 'low' | 'medium' | 'high';

export interface Quality {
  tier: Tier;
  /** Upper bound of device pixel ratio. */
  maxPixelRatio: number;
  msaa: number;
  shadowMap: number;
  /** Half width of the live shadow area, metres. */
  shadowRadius: number;
  /** Pixel error scale for terrain LOD: larger = finer. */
  terrainDetail: number;
  /** Side of the detail texture layers. */
  detailSize: number;
  anisotropy: number;
  /** Trees drawn as full meshes within this many metres. */
  treeNear: number;
  treeMid: number;
  treeFar: number;
  ringTrees: number;
  grassRadius: number;
  grassCount: number;
  /** Width of the visible sky; its height is a quarter. */
  skySize: number;
  cloudSteps: number;
  cloudPasses: number;
  steamParticles: number;
  bloom: boolean;
  ambientOcclusion: boolean;
}

export const QUALITY: Record<Tier, Quality> = {
  low: { tier: 'low', maxPixelRatio: 1.5, msaa: 0, shadowMap: 1024, shadowRadius: 34, terrainDetail: 0.6, detailSize: 512, anisotropy: 2, treeNear: 22, treeMid: 90, treeFar: 700, ringTrees: 6000, grassRadius: 11, grassCount: 9000, skySize: 2048, cloudSteps: 40, cloudPasses: 2, steamParticles: 90, bloom: false, ambientOcclusion: false },
  medium: { tier: 'medium', maxPixelRatio: 2, msaa: 2, shadowMap: 2048, shadowRadius: 50, terrainDetail: 1, detailSize: 512, anisotropy: 4, treeNear: 38, treeMid: 150, treeFar: 1000, ringTrees: 16000, grassRadius: 18, grassCount: 26000, skySize: 3072, cloudSteps: 48, cloudPasses: 2, steamParticles: 180, bloom: true, ambientOcclusion: false },
  high: { tier: 'high', maxPixelRatio: 2, msaa: 4, shadowMap: 4096, shadowRadius: 75, terrainDetail: 1.6, detailSize: 1024, anisotropy: 8, treeNear: 60, treeMid: 240, treeFar: 1400, ringTrees: 40000, grassRadius: 30, grassCount: 80000, skySize: 4096, cloudSteps: 64, cloudPasses: 4, steamParticles: 320, bloom: true, ambientOcclusion: true },
};

export function guessTier(): Tier {
  const coarse = matchMedia('(pointer: coarse)').matches;
  const cores = navigator.hardwareConcurrency || 4;
  const mem = (navigator as { deviceMemory?: number }).deviceMemory ?? (coarse ? 4 : 8);
  if (coarse) return mem >= 6 && cores >= 6 ? 'medium' : 'low';
  return cores >= 8 && mem >= 8 ? 'high' : 'medium';
}
