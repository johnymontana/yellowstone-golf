/**
 * Roofs of the two big houses beside the Inn, read from the laser survey (tools/geo): each a gable over a rectangle in
 * the axes of the footprint, counted from its lowest u and v; heights are metres above the ground at the house. A roof
 * that leans on a higher wall is a low gable that runs on under it.
 */
import type { Block } from './course-lodges.ts';

export interface Roof extends Block {
  eave: number;
  ridge: number;
  /** Direction of the ridge. */
  along: 'u' | 'v';
  /** The gable end filled with glass, at the lower or the higher end of the ridge. */
  glass?: 'low' | 'high';
  /** Sheets of grey membrane instead of shingle. */
  flat?: true;
}

const roof = (
  along: 'u' | 'v',
  [u0, u1, v0, v1]: readonly [number, number, number, number],
  eave: number,
  ridge: number,
  more: Pick<Roof, 'glass' | 'flat'> = {},
): Roof => ({ along, u0, u1, v0, v1, eave, ridge, ...more });

const flat = (r: readonly [number, number, number, number], y: number) =>
  roof('u', r, y - 0.2, y, { flat: true });

export interface House {
  name: RegExp;
  roofs: Roof[];
  chimneys: boolean;
}

export const HOUSES: readonly House[] = [
  {
    name: /old faithful visitor/i,
    chimneys: false,
    roofs: [
      roof('u', [16.4, 58.6, 5, 38.8], 2.6, 16.9),
      roof('u', [27.6, 47.8, 17.6, 26.4], 15.8, 19.3),
      roof('v', [31, 44.6, -0.4, 18], 6.8, 14, { glass: 'low' }),
      roof('v', [31, 45, 24, 45], 5.4, 12.6, { glass: 'high' }),
      roof('u', [5.8, 17, 8.2, 33.6], 2.7, 14),
      roof('u', [58, 71.4, 6.2, 32.4], 2.6, 14.2),
      roof('u', [1.4, 6.4, 9, 27], 3, 10.4),
      roof('u', [71, 77, 6.6, 26], 3, 10.6),
    ],
  },
  {
    name: /old faithful lodge/i,
    chimneys: true,
    roofs: [
      roof('v', [64.6, 85.4, 46, 90.4], 9.7, 15),
      roof('v', [1, 23.8, 0.8, 70], 4.3, 10.9),
      roof('v', [58.4, 91.4, 47, 89.4], 4.2, 9.9),
      roof('u', [12, 70, 66, 90], 3.5, 8.9),
      roof('u', [2, 28.8, 51.2, 69.6], 4.8, 10.8),
      roof('v', [1.6, 24, 68, 90.4], 3.4, 8.9),
      roof('v', [6.4, 24, 88, 96.6], 3.9, 7.9),
      roof('v', [64.8, 85.4, 88, 94.4], 6.4, 11.2),
      roof('v', [64.8, 85.4, 92, 99.6], 3.4, 6.8),
      roof('v', [67.6, 82, 40.6, 48], 3.4, 7.4),
      roof('u', [47.4, 62, 50, 57.6], 3.6, 5.9),
      flat([23, 42, 10.8, 49.4], 6.1),
      flat([33, 56.8, 10.8, 25.2], 4.7),
      flat([33, 51.4, 36.4, 49.2], 3.8),
    ],
  },
];
