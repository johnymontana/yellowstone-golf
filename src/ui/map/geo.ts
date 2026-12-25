/** Sheet of the park map: Web Mercator, so longitude and latitude reach a pixel in one line. */
import type { Pt } from './type.ts';

export interface SheetFrame {
  /** Mercator metres of the upper left corner. */
  x0: number;
  y0: number;
  /** Mercator metres to a sheet pixel. */
  px: number;
  size: number;
  /** Metres on the ground to a Mercator metre, in the middle of the park. */
  ground: number;
}

const R = 6378137;

export function toSheet(f: SheetFrame, lon: number, lat: number): Pt {
  const a = Math.PI / 180;
  return [(R * lon * a - f.x0) / f.px, (f.y0 - R * Math.log(Math.tan(Math.PI / 4 + (lat * a) / 2))) / f.px];
}
