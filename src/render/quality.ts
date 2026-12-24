/** Three tiers. `auto` starts from a guess. The frame governor moves the render scale; when that is not enough it offers a lower tier. */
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
  /** Fallen blocks below the rock of a hole. */
  talus: number;
  /** Width of the visible sky; its height is a quarter. */
  skySize: number;
  cloudSteps: number;
  cloudPasses: number;
  steamParticles: number;
  bloom: boolean;
}

export const QUALITY: Record<Tier, Quality> = {
  low: {
    tier: 'low',
    maxPixelRatio: 1.5,
    msaa: 0,
    shadowMap: 1024,
    shadowRadius: 34,
    terrainDetail: 0.6,
    detailSize: 512,
    anisotropy: 2,
    treeNear: 22,
    treeMid: 90,
    treeFar: 700,
    ringTrees: 6000,
    grassRadius: 11,
    grassCount: 9000,
    talus: 220,
    skySize: 2048,
    cloudSteps: 40,
    cloudPasses: 2,
    steamParticles: 90,
    bloom: false,
  },
  medium: {
    tier: 'medium',
    maxPixelRatio: 2,
    msaa: 2,
    shadowMap: 2048,
    shadowRadius: 50,
    terrainDetail: 1,
    detailSize: 512,
    anisotropy: 4,
    treeNear: 38,
    treeMid: 125,
    treeFar: 1000,
    ringTrees: 16000,
    grassRadius: 18,
    grassCount: 26000,
    talus: 900,
    skySize: 3072,
    cloudSteps: 48,
    cloudPasses: 2,
    steamParticles: 180,
    bloom: true,
  },
  high: {
    tier: 'high',
    maxPixelRatio: 2,
    msaa: 4,
    shadowMap: 4096,
    shadowRadius: 75,
    terrainDetail: 1.6,
    detailSize: 1024,
    anisotropy: 8,
    treeNear: 60,
    treeMid: 240,
    treeFar: 1400,
    ringTrees: 40000,
    grassRadius: 30,
    grassCount: 80000,
    talus: 1400,
    skySize: 4096,
    cloudSteps: 64,
    cloudPasses: 4,
    steamParticles: 320,
    bloom: true,
  },
};

export interface Device {
  /** The finger is the main pointer. */
  touch: boolean;
  cores: number;
  /** Gigabytes, where the browser says so. */
  memory?: number | undefined;
  /** Screen in CSS pixels, and device pixels to one of them. */
  screen: [number, number];
  ratio: number;
  /** Name of the graphics unit as the browser gives it; many hide it. */
  gpu: string;
}

/** Drawn by the processor. */
const NONE = /SwiftShader|llvmpipe|softpipe|Basic Render/i;
/**
 * Graphics cards and chips that hold the high picture. The rest is built into the processor and shares its memory,
 * is too small, or hides its name. The RX Vega 8 to 11 are built in, and so is every Arc without a letter and three digits.
 */
const STRONG =
  /\bApple M\d|\b(RTX|Quadro RTX|Titan)\b|\bGTX (9[6-9]0|10[6-9]0|16[56]0)|\bRadeon(\(TM\)| \(TM\))? (RX (\d{4}|[4-5][789]0|Vega (56|64))|VII\b|Pro (5[3-9]|6[6-9]|W)\d\d)|\bArc(\(TM\))? [AB][5-9]\d0/i;

export function tierFor(d: Device): Tier {
  const { touch, cores, memory, gpu } = d;
  if (NONE.test(gpu)) return 'low';
  if (!touch) return STRONG.test(gpu) && cores >= 6 && (memory ?? 8) >= 8 ? 'high' : 'medium';
  if (memory !== undefined) return memory >= 6 && cores >= 6 ? 'medium' : 'low';
  // Safari tells neither memory nor cores truly. The screen gives the age away: these sizes came with four gigabytes or more.
  const [short, long] = [Math.min(...d.screen), Math.max(...d.screen)];
  const large =
    (d.ratio >= 2.5 && short >= 390 && long >= 840) || (d.ratio >= 2 && short >= 820 && long >= 1180);
  return large && (/^Apple/.test(gpu) || cores >= 8) ? 'medium' : 'low';
}

/** Asks a small context of its own, because the tier has to be known before the world makes one. */
function gpuName(): string {
  try {
    const gl = document.createElement('canvas').getContext('webgl2', { powerPreference: 'high-performance' });
    if (!gl) return '';
    const hidden = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(gl.getParameter(hidden ? hidden.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return name;
  } catch {
    return '';
  }
}

export const guessTier = (): Tier =>
  tierFor({
    touch: matchMedia('(pointer: coarse)').matches,
    cores: navigator.hardwareConcurrency || 4,
    memory: (navigator as { deviceMemory?: number }).deviceMemory,
    screen: [screen.width, screen.height],
    ratio: devicePixelRatio || 1,
    gpu: gpuName(),
  });
