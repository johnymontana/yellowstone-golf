/** The stack of paper sheets over the scene: one on top, focus kept inside it, Escape goes back. */
import { h, iconButton, uid } from './dom.ts';

export interface Screen {
  el: HTMLElement;
  /** Called when the sheet leaves for good. */
  close?(): void;
  /** Called once it is in the document, and again when a sheet above it goes. */
  shown?(): void;
}

export interface SheetOptions {
  title: string;
  /** Right end of the black band. */
  side?: string;
  cls?: string;
  /** Covers the whole scene, which then stops drawing. */
  full?: boolean;
  /** Sheets the player has to answer have no close button. */
  fixed?: boolean;
}

interface Open {
  root: HTMLElement;
  screen: Screen;
  options: SheetOptions;
  back: Element | null;
}

export class Screens {
  /** `covered`: nothing of the scene can be seen. `open`: some sheet is up. */
  onChange: (open: boolean, covered: boolean) => void = () => {};
  private readonly stack: Open[] = [];
  private readonly host: HTMLElement;
  private readonly under: HTMLElement[];

  constructor(host: HTMLElement, under: HTMLElement[]) {
    this.host = host;
    this.under = under;
    document.addEventListener(
      'keydown',
      (e) => {
        const top = this.top;
        if (!top) return;
        if (e.key === 'Escape' && !top.options.fixed) {
          e.preventDefault();
          e.stopPropagation();
          this.dismiss();
        } else if (e.key === 'Tab') this.trap(e, top.root);
      },
      true,
    );
    // A phone that is turned: the sheet may leave a part of the scene free now, or cover all of it.
    addEventListener('resize', () => this.stack.length && this.changed());
  }

  private get top(): Open | undefined {
    return this.stack[this.stack.length - 1];
  }

  get isOpen(): boolean {
    return this.stack.length > 0;
  }

  open(options: SheetOptions, make: (sheet: { back: () => void }) => Screen): void {
    const id = uid('t');
    const screen = make({ back: () => this.back() });
    const head = h(
      'header',
      { class: 'band' },
      h('h2', { id, tabindex: '-1' }, options.title),
      options.side ? h('p', { class: 'band-side' }, options.side) : null,
      options.fixed ? null : iconButton('close', 'Close', () => this.back(), 'band-close'),
    );
    const root = h(
      'section',
      {
        class: `sheet ${options.full ? 'sheet-full' : ''} ${options.cls ?? ''}`,
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': id,
      },
      head,
      screen.el,
    );
    const below = this.top;
    if (below) below.root.inert = true;
    for (const u of this.under) u.inert = true;
    this.stack.push({ root, screen, options, back: document.activeElement });
    this.host.append(root);
    screen.shown?.();
    root.querySelector<HTMLElement>('[autofocus]')?.focus({ preventScroll: true });
    if (!root.contains(document.activeElement))
      root.querySelector<HTMLElement>('h2')!.focus({ preventScroll: true });
    this.changed();
  }

  back(): void {
    const o = this.stack.pop();
    if (!o) return;
    o.screen.close?.();
    o.root.remove();
    const below = this.top;
    if (below) {
      below.root.inert = false;
      below.screen.shown?.();
    } else for (const u of this.under) u.inert = false;
    if (o.back instanceof HTMLElement && o.back.isConnected) o.back.focus({ preventScroll: true });
    this.changed();
  }

  /** Escape or Back: the sheet on top goes, unless it waits for an answer. */
  dismiss(): void {
    if (this.top && !this.top.options.fixed) this.back();
  }

  clear(): void {
    while (this.stack.length) this.back();
  }

  private changed(): void {
    this.onChange(
      this.stack.length > 0,
      this.stack.some(
        (s) =>
          s.options.full || (s.root.clientWidth >= innerWidth - 2 && s.root.clientHeight >= innerHeight - 2),
      ),
    );
  }

  private trap(e: KeyboardEvent, root: HTMLElement): void {
    const all = [
      ...root.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex="0"]',
      ),
    ].filter((x) => x.offsetParent !== null);
    if (!all.length) return;
    const first = all[0]!;
    const last = all[all.length - 1]!;
    const here = document.activeElement;
    if (e.shiftKey ? here === first || !root.contains(here) || here?.tagName === 'H2' : here === last) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    }
  }
}
