/**
 * The game's two maps, after the National Park Service maps of Tom Patterson:
 * the park map (choose a hole, see where you have been) and the yardage-book plate of one hole.
 * Both fill the element they are given, own their gestures and keyboard, and know nothing of three.js.
 */
export { loadMapFonts } from './fonts.ts';
export { createParkMap } from './park.ts';
export type { ParkHole, ParkMap, ParkMapOptions } from './park.ts';
export { createHoleMap } from './hole.ts';
export type { Closure, HoleMap, HoleMapOptions, Units } from './hole.ts';
