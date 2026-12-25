/** Self-hosted type (public/fonts): Noto Sans for the maps, National Park for numbers and titles, Source Serif 4 for reading. */
import { fileUrl } from '../../course/files.ts';

let done: Promise<void> | null = null;

/** Adds the @font-face rules once and resolves when the map faces can be drawn on a canvas. */
export function loadMapFonts(): Promise<void> {
  return (done ??= (async () => {
    const href = fileUrl('fonts/fonts.css').href;
    if (![...document.styleSheets].some((s) => s.href === href)) {
      const l = document.createElement('link');
      l.rel = 'stylesheet';
      l.href = href;
      await new Promise((r) => {
        l.onload = l.onerror = r;
        document.head.append(l);
      });
    }
    // A canvas does not wait for fonts, so ask for each face it will use.
    const faces = [
      '400 12px "Noto Sans"',
      '800 12px "Noto Sans"',
      'italic 400 12px "Noto Sans"',
      'italic 700 12px "Noto Sans"',
      '700 12px "National Park"',
    ];
    await Promise.all(faces.map((f) => document.fonts.load(f).catch(() => [])));
  })());
}
