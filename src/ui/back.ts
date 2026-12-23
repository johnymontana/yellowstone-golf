/**
 * The Back gesture closes what is open instead of leaving the page. Two entries of our own lie on top of the browser's
 * history while there is something to close, never more; on the title they are taken off again, so that Back leaves as
 * usual. Two, because a browser may skip an entry that was added without a touch: a second Back right after the first
 * still finds one.
 */
export interface BackActions {
  /** Is there anything that Back should stop at? */
  can(): boolean;
  back(): void;
}

const DEEP = 2;
const MARK = 'grandLoop';
type Page = Pick<Window, 'history' | 'addEventListener'>;

export class BackGesture {
  /** How many of our entries lie behind the present one, itself included. */
  private at = 0;
  /** Length of the history after our last entry. When it differs, somebody else has added to it: a page around our frame. */
  private length = 0;
  /** Our own way back is under way. */
  private moving = false;
  private off = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly act: BackActions;
  private readonly page: Page;

  constructor(act: BackActions, page: Page = window) {
    this.act = act;
    this.page = page;
    const s = this.state();
    // After a reload our entries are still there.
    this.at = s.at;
    this.length = s.length;
    page.addEventListener('popstate', () => this.moved());
    // Only an entry added with a touch or a key is sure to be stopped at.
    for (const e of ['pointerup', 'keyup']) page.addEventListener(e, () => this.sync());
  }

  private state(): { at: number; length: number } {
    try {
      const s = (this.page.history.state as Record<string, unknown> | null)?.[MARK] as
        { at?: unknown; length?: unknown } | undefined;
      return { at: Number(s?.at) || 0, length: Number(s?.length) || 0 };
    } catch {
      return { at: 0, length: 0 };
    }
  }

  /** Something opened or closed. */
  sync(): void {
    if (this.off || this.moving) return;
    clearTimeout(this.timer);
    const can = this.act.can();
    if (can) this.put();
    // One sheet often follows another: wait whether something opens.
    else if (this.at > 0) this.timer = setTimeout(() => this.take(), 250);
  }

  private put(): void {
    try {
      while (this.at < DEEP) {
        const at = this.at + 1;
        this.page.history.pushState(
          {
            ...(this.page.history.state as object | null),
            [MARK]: { at, length: Math.min(50, this.page.history.length + 1) },
          },
          '',
        );
        this.at = at;
        this.length = this.page.history.length;
      }
    } catch {
      // Refused in some frames. Back then does what it always did.
      this.off = true;
    }
  }

  private take(): void {
    if (this.off || this.moving || this.at === 0 || this.act.can()) return;
    try {
      // In a frame the history is shared with the page around it: never step back over an entry of theirs.
      if (this.page.history.length !== this.length || this.length >= 50) return;
      this.moving = true;
      this.page.history.go(-this.at);
      // Refused without a word: leave the entries where they are.
      this.timer = setTimeout(() => {
        if (this.moving) this.off = true;
        this.moving = false;
      }, 1500);
    } catch {
      this.off = true;
      this.moving = false;
    }
  }

  private moved(): void {
    const was = this.at;
    this.at = this.state().at;
    if (this.moving) {
      this.moving = false;
      this.sync();
      return;
    }
    if (this.at < was && this.act.can()) this.act.back();
    // No new entry from here: that waits for the next touch. But on the title the rest is taken off.
    if (!this.act.can()) this.sync();
  }
}
