/** What both maps share around the drawing: styles, buttons, scale bar, images. */
import { load, loadBy } from '../../course/files.ts';
import type { Pt } from './type.ts';

const CSS = `
.gm{position:relative;width:100%;height:100%;overflow:hidden;user-select:none;-webkit-user-select:none;font-family:'Noto Sans',system-ui,sans-serif;color:#231f20;touch-action:none;pointer-events:auto}
.gm *{box-sizing:border-box}
.gm-canvas{position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;cursor:grab;outline:none}
.gm-canvas.gm-grab{cursor:grabbing}
.gm-canvas.gm-aim{cursor:crosshair}
.gm-canvas:focus-visible{outline:none;box-shadow:none}
.gm-canvas:focus-visible~.gm-focus{opacity:1}
.gm-focus{position:absolute;inset:0;border:3px solid #006489;opacity:0;pointer-events:none;z-index:4}
.gm-marks{position:absolute;inset:0;overflow:hidden;pointer-events:none}
.gm button{font:inherit;color:inherit;margin:0;padding:0;border:0;background:none;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
.gm .gm-mark{touch-action:none}
.gm .gm-mark{position:absolute;left:-22px;top:-22px;width:44px;height:44px;border-radius:50%;display:grid;place-items:center;pointer-events:auto;will-change:transform}
.gm .gm-off{opacity:0;pointer-events:none}
.gm [hidden]{display:none!important}
.gm-mark:focus-visible{outline:none}
.gm-dot{display:grid;place-items:center;width:28px;height:28px;border-radius:50%;background:#ffd300;border:1.25px solid #1a1817;font:700 17px/1 'National Park','Noto Sans',sans-serif;color:#1a1817;box-shadow:0 1px 2px rgb(40 34 26/.4);transition:transform .16s ease-out,background-color .5s}
.gm-small .gm-dot{width:24px;height:24px;font-size:15px}
.gm-tiny .gm-dot{width:21px;height:21px;font-size:13.5px}
.gm-out .gm-dot{background:#efe7d4;color:#6d6558;border-color:#6d6558;box-shadow:none}
.gm-dot b{font-weight:inherit;transform:translateY(-.02em)}
.gm-seen .gm-dot{background:#3f6f60;color:#fff}
.gm-now .gm-dot{box-shadow:0 0 0 3px #fff,0 0 0 4.25px #1a1817,0 2px 5px rgb(40 34 26/.5)}
.gm-mark:focus-visible .gm-dot,.gm-mark:focus-visible .gm-pin{outline:3px solid #006489;outline-offset:4px}
.gm-mark:focus-visible .gm-dot{border-radius:50%}
@media (hover:hover){.gm-hole:hover .gm-dot{transform:scale(1.14)}.gm-hole:hover,.gm-entry:hover{z-index:3}}
.gm .gm-entry{left:-18px;top:-18px;width:36px;height:36px}
.gm-pin{display:block;width:14px;height:17px;border-radius:1.5px 3.5px 3.5px 1.5px;background:linear-gradient(90deg,#5d2553 3px,#8f3a7e 3px);border:1.25px solid #fff;box-shadow:0 0 0 .75px #5d2553,0 1px 2px rgb(40 34 26/.4)}
.gm-pin.gm-many{box-shadow:0 0 0 .75px #5d2553,3px -3px 0 -1.25px #8f3a7e,3px -3px 0 0 #fff,3px -3px 0 .75px #5d2553,0 1px 2px rgb(40 34 26/.4)}
.gm-clue .gm-pin{display:grid;place-items:center;width:19px;height:19px;border-radius:10px;background:#f7f0e2;color:#544b41;border:1.25px dashed #544b41;box-shadow:none;font:700 12px/1 'National Park','Noto Sans',sans-serif}
.gm-side{position:absolute;right:10px;top:10px;display:grid;border:1px solid #231f20;background:#f7f2e7;z-index:3}
.gm-side button{width:44px;height:44px;display:grid;place-items:center}
.gm-side button+button{border-top:1px solid #231f20}
.gm-side svg{display:block}
.gm-side button:disabled{color:#a39a89}
@media (hover:hover){.gm-side button:not(:disabled):hover,.gm-foot button:hover,.gm-list button:hover{background:#e9e3d1}}
.gm-side button:focus-visible,.gm-foot button:focus-visible,.gm-list button:focus-visible{outline:3px solid #006489;outline-offset:-3px}
.gm-foot{position:absolute;right:10px;bottom:10px;z-index:3;border:1px solid #231f20;background:#f7f2e7;font-size:13px;line-height:1.2}
.gm-foot button{min-height:40px;padding:0 13px;font-weight:600}
.gm-tip{position:absolute;left:0;top:0;padding:4px 9px 5px;background:#3f6f60;color:#fff;font-size:13px;line-height:1.25;white-space:nowrap;pointer-events:none;z-index:3;opacity:0;transition:opacity .12s}
.gm-tip.gm-on{opacity:1}
.gm-tip strong{display:block;font-weight:700}
.gm-list{position:absolute;z-index:5;left:0;top:0;width:264px;max-width:calc(100% - 20px);max-height:min(300px,calc(100% - 20px));overflow:auto;background:#f7f2e7;border:1px solid #231f20;box-shadow:0 3px 14px rgb(40 34 26/.28);touch-action:pan-y;overscroll-behavior:contain}
.gm-list h3{margin:0;padding:10px 13px 7px;font:700 17px/1.2 'National Park','Noto Sans',sans-serif}
.gm-list button{display:block;width:100%;min-height:44px;padding:8px 13px 9px;text-align:left;border-top:1px solid #c9c1ae;font-size:14px;line-height:1.3}
.gm-list small{display:block;font-size:12.5px;color:#5d564c}
.motion-still .gm *{transition:none!important}
`;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = '',
  text = '',
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

let sheet: CSSStyleSheet | null = null;

/** The element all of a map lives in. */
export function frame(host: HTMLElement): HTMLDivElement {
  if (!sheet) {
    // Not a <style> element: the public site's content security policy lets no inline styles in (vercel.json).
    sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    document.adoptedStyleSheets.push(sheet);
  }
  const root = el('div', 'gm');
  root.append(el('div', 'gm-focus'));
  host.append(root);
  return root;
}

const ICONS = {
  in: 'M10 4v12M4 10h12',
  out: 'M4 10h12',
  whole: 'M4 8V4h4M12 4h4v4M16 12v4h-4M8 16H4v-4',
};

/** A labelled icon button. */
export function tool(icon: keyof typeof ICONS, label: string, act: () => void): HTMLButtonElement {
  const b = el('button');
  b.type = 'button';
  b.title = label;
  b.setAttribute('aria-label', label);
  b.innerHTML = `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="${ICONS[icon]}"/></svg>`;
  b.addEventListener('click', act);
  return b;
}

/** What the pointer rests on. Marks are built afresh as the map zooms, and one that was taken away never reports that the pointer left. */
export class Hover<T> {
  on: T | null = null;
  private readonly left: () => void;

  constructor(left: () => void) {
    this.left = left;
  }

  enter(m: T): void {
    this.on = m;
  }

  leave(m: T): void {
    if (this.on === m) this.gone();
  }

  /** Only these are still there. */
  keep(marks: readonly T[]): void {
    if (this.on !== null && !marks.includes(this.on)) this.gone();
  }

  private gone(): void {
    this.on = null;
    this.left();
  }
}

/** Load a picture, decoded and ready. Null when it is not there. */
export async function picture(path: string): Promise<HTMLImageElement | null> {
  try {
    return await loadBy(path, async (url) => {
      const i = new Image();
      i.decoding = 'async';
      i.src = url;
      await i.decode();
      return i;
    });
  } catch {
    return null;
  }
}

export const json = <T>(path: string): Promise<T> => load(path, (r) => r.json() as Promise<T>);

/** Largest of 1, 2, 5, 10, 20 ... that is no more than `v`. */
export function round125(v: number): number {
  const p = 10 ** Math.floor(Math.log10(v));
  const m = v / p;
  return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * p;
}

interface Unit {
  name: string;
  /** Metres. */
  size: number;
}

/**
 * Scale bar in the manner of the park maps: one line, one unit above it and another below, each with its own
 * round lengths, and the north arrow at its end. `perPx` is metres to a CSS pixel. Returns the size it takes.
 */
export function scaleBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  room: number,
  perPx: number,
  up: Unit,
  down: Unit,
  north: number,
  ink: string,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = ctx.fillStyle = ink;
  ctx.lineWidth = 1;
  ctx.font = '400 12px "Noto Sans", sans-serif';
  const row = (u: Unit, dir: number): number => {
    const whole = round125((room * perPx) / u.size);
    const steps = [0, whole / 2, whole];
    const px = (v: number) => (v * u.size) / perPx;
    ctx.beginPath();
    for (const v of steps) {
      ctx.moveTo(Math.round(px(v)) + 0.5, 0);
      ctx.lineTo(Math.round(px(v)) + 0.5, dir * (v === steps[1] ? 4 : 6));
    }
    ctx.stroke();
    ctx.textBaseline = dir < 0 ? 'alphabetic' : 'top';
    const ty = dir < 0 ? -9 : 9;
    ctx.textAlign = 'center';
    ctx.fillText('0', 0, ty);
    ctx.textAlign = 'left';
    const t = `${whole}`;
    ctx.fillText(`${t} ${u.name}`, px(whole) - ctx.measureText(t).width / 2, ty);
    return px(whole);
  };
  const w = Math.max(row(up, -1), row(down, 1));
  ctx.beginPath();
  ctx.moveTo(0, 0.5);
  ctx.lineTo(w + 0.5, 0.5);
  ctx.stroke();
  ctx.restore();
  northArrow(ctx, x + room + 70, y, north, ink);
}

/** An arrow in a ring with its N outside, turned with the map. */
export function northArrow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  turn: number,
  ink: string,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = ctx.fillStyle = ink;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.save();
  ctx.rotate(turn);
  ctx.beginPath();
  ctx.moveTo(0, -7.5);
  ctx.lineTo(4.2, 5.5);
  ctx.lineTo(0, 2.6);
  ctx.lineTo(-4.2, 5.5);
  ctx.fill();
  ctx.restore();
  ctx.font = '700 12px "Noto Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('N', Math.sin(turn) * 17, -Math.cos(turn) * 17 + 0.5);
  ctx.restore();
}

export function trace(ctx: CanvasRenderingContext2D | Path2D, p: readonly Pt[]): void {
  p.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
}

/** A list of choices over the map. Returns a function that closes it. */
export function chooser(
  root: HTMLElement,
  at: Pt,
  title: string,
  items: { text: string; note?: string; act: () => void }[],
  back: HTMLElement | null,
  closed: () => void,
): () => void {
  const box = el('div', 'gm-list');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', title);
  box.append(el('h3', '', title));
  let open = true;
  const close = (refocus = false) => {
    if (!open) return;
    open = false;
    box.remove();
    root.removeEventListener('pointerdown', outside, true);
    if (refocus) back?.focus({ preventScroll: true });
    closed();
  };
  const outside = (e: Event) => {
    if (!box.contains(e.target as Node)) close();
  };
  for (const i of items) {
    const b = el('button', '', i.text);
    b.type = 'button';
    if (i.note) b.append(el('small', '', i.note));
    b.addEventListener('click', () => {
      close(true);
      i.act();
    });
    box.append(b);
  }
  box.addEventListener('keydown', (e) => {
    const all = [...box.querySelectorAll('button')];
    const j = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') close(true);
    else if (e.key === 'ArrowDown') all[(j + 1) % all.length]?.focus();
    else if (e.key === 'ArrowUp') all[(j + all.length - 1) % all.length]?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  box.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
  root.append(box);
  const w = root.clientWidth;
  const h = root.clientHeight;
  const x = at[0] + 20 + box.offsetWidth > w - 10 ? Math.max(10, at[0] - 20 - box.offsetWidth) : at[0] + 20;
  box.style.transform = `translate(${Math.round(Math.min(x, w - box.offsetWidth - 10))}px,${Math.round(Math.min(Math.max(10, at[1] - 30), h - box.offsetHeight - 10))}px)`;
  root.addEventListener('pointerdown', outside, true);
  box.querySelector('button')?.focus({ preventScroll: true });
  return () => close();
}
