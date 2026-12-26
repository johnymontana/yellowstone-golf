/** Everything over the scene while playing: the band, the numbers, the club bar, the caddie, the geyser strip. */
import type { Game } from '../game/game.ts';
import type { HudState } from '../game/view.ts';
import { toParText } from '../game/state.ts';
import { holeLength, prose } from '../game/units.ts';
import { button, h, icon, iconButton, put, show, svg } from './dom.ts';

export interface HudActions {
  menu(): void;
  map(): void;
  why(ref: NonNullable<HudState['advice']>['ref'] & object, title: string): void;
  shots(): void;
  card(): void;
}

export class Hud {
  readonly el: HTMLElement;
  private readonly refs: Record<string, HTMLElement> = {};
  private readonly arrow: SVGElement;
  private readonly game: Game;
  private noteTimer = 0;
  /** What came up while the words about the hole stood where it is said. */
  private later: Parameters<Hud['say']> | null = null;

  constructor(game: Game, act: HudActions) {
    this.game = game;
    const r = this.refs;
    const id = <T extends HTMLElement>(k: string, e: T): T => ((r[k] = e), e);
    this.arrow = svg(
      'svg',
      { viewBox: '-20 -20 40 40', width: 40, height: 40, 'aria-hidden': 'true', class: 'wind-arrow' },
      svg('circle', { r: 18.5, fill: 'none', stroke: 'currentColor', 'stroke-width': 1, opacity: 0.7 }),
      svg('path', { d: 'M0 -14L7 6L0 1.5L-7 6z', fill: 'currentColor' }),
      svg('path', { d: 'M0 2V13', stroke: 'currentColor', 'stroke-width': 2.4 }),
    );

    const band = h(
      'header',
      { class: 'band hud-band' },
      id('num', h('span', { class: 'hud-num' })),
      h('p', { class: 'hud-hole' }, id('name', h('strong')), id('par', h('span'))),
      h('p', { class: 'hud-score' }, id('stroke', h('strong')), id('topar', h('span'))),
      iconButton('menu', 'Menu', act.menu),
    );

    const geyser = id(
      'geyser',
      h(
        'div',
        { class: 'strip geyser', role: 'status' },
        h('span', { class: 'geyser-mark', 'aria-hidden': 'true' }),
        id('geyserText', h('span', { class: 'strip-text' })),
        id(
          'geyserWait',
          button('Wait', () => void game.wait('event'), 'strip-button'),
        ),
      ),
    );

    const data = id(
      'data',
      h(
        'div',
        { class: 'hud-data' },
        h(
          'div',
          { class: 'hud-dist' },
          h(
            'p',
            { class: 'big' },
            id('dist', h('span', { class: 'n' })),
            id('unit', h('span', { class: 'u' })),
          ),
          id('plays', h('p')),
          id('rise', h('p')),
          id('lie', h('p', { class: 'hud-lie' })),
          id('cost', h('p', { class: 'hud-lie' })),
          id('card', button('Last swing', act.card, 'hud-card')),
        ),
        id(
          'wind',
          h(
            'div',
            { class: 'hud-wind' },
            this.arrow,
            h('p', null, id('windN', h('strong')), id('windU', h('span'))),
            id('windW', h('p', { class: 'hud-windw' })),
          ),
        ),
      ),
    );

    const caddie = id(
      'caddie',
      h(
        'div',
        { class: 'strip caddie' },
        id('caddieText', h('p', { class: 'strip-text' })),
        h(
          'div',
          { class: 'strip-buttons' },
          id(
            'caddieDrop',
            button('Drop', () => game.drop(), 'strip-button'),
          ),
          id(
            'caddieTake',
            button('Use it', () => game.takeAdvice(), 'strip-button'),
          ),
          id(
            'caddieWhy',
            button(
              'Why?',
              () => {
                const a = game.hud.advice;
                if (a?.ref) act.why(a.ref, 'Why this club');
              },
              'strip-button',
            ),
          ),
        ),
      ),
    );

    const bar = id(
      'bar',
      h(
        'div',
        { class: 'clubbar' },
        h(
          'button',
          { type: 'button', class: 'bar-map', onclick: act.map, 'aria-label': 'Hole map' },
          icon('map', 26),
          h('span', null, 'Map'),
        ),
        h(
          'div',
          { class: 'bar-club' },
          iconButton('left', 'Longer club', () => game.stepClub(-1)),
          h(
            'p',
            { class: 'bar-name', 'aria-live': 'polite' },
            id('club', h('strong')),
            id('reach', h('span')),
          ),
          iconButton('right', 'Shorter club', () => game.stepClub(1)),
        ),
        id(
          'shot',
          h(
            'button',
            { type: 'button', class: 'bar-shot', onclick: act.shots, 'aria-haspopup': 'dialog' },
            id('type', h('strong')),
            id('shape', h('span')),
          ),
        ),
      ),
    );

    const result = id(
      'result',
      h(
        'div',
        { class: 'hud-result' },
        id('resultBig', h('p', { class: 'big' })),
        id('resultSmall', h('p')),
        id('resultCard', button('Your swing', act.card, 'hud-card')),
      ),
    );
    const say = id('say', h('div', { class: 'strip say', role: 'status', hidden: true }));
    const skip = id(
      'skip',
      button('Skip', () => game.skip(), 'plain-button hud-skip'),
    );
    const intro = id(
      'intro',
      h(
        'div',
        { class: 'hud-intro' },
        id('sight', h('p', { class: 'hud-sight' })),
        id('introNum', h('p', { class: 'intro-num' })),
        h(
          'div',
          null,
          id('introName', h('h2')),
          id('introPlace', h('p', { class: 'intro-place' })),
          id('introText', h('p', { class: 'intro-text' })),
        ),
      ),
    );
    const free = id(
      'free',
      h(
        'div',
        { class: 'hud-free' },
        h('p', null, 'Drag to look round, pinch or scroll to move closer'),
        button('Back to the ball', () => game.freeLook(false), 'strip-button'),
      ),
    );

    this.el = h(
      'div',
      { class: 'hud', id: 'hud' },
      band,
      geyser,
      data,
      intro,
      result,
      say,
      free,
      h('div', { class: 'hud-foot' }, caddie, bar),
      skip,
    );
  }

  render(): void {
    const s = this.game.hud;
    const u = this.game.settings.units;
    const r = this.refs;
    const play = s.stage !== 'title' && s.stage !== 'loading';
    show(this.el, play && s.hole !== null);
    if (!s.hole || !play) return;
    const aim = s.stage === 'aim';
    const swing = s.stage === 'swing';
    this.el.dataset.stage = s.stage;
    this.el.classList.toggle('is-putting', s.putting);
    if (this.later && s.stage !== 'intro') this.say(...this.later);

    put(r.num!, String(s.hole.number));
    put(r.name!, s.hole.name);
    put(r.par!, `Par\u00a0${s.hole.par}, ${holeLength(s.yards, u)}`);
    put(
      r.stroke!,
      s.stage === 'holed' ? `${s.stroke} ${s.stroke === 1 ? 'stroke' : 'strokes'}` : `Shot ${s.stroke}`,
    );
    const round = this.game.round;
    const over = s.stage === 'holed' && round?.index === round!.setup.holes.length - 1;
    put(r.topar!, s.toPar === null ? '' : `${toParText(s.toPar)}${over ? '' : ' so far'}`);

    show(r.geyser!, s.geyser !== null && (aim || s.stage === 'rest') && !s.free);
    if (s.geyser) {
      put(r.geyserText!, s.geyser.text);
      r.geyser!.dataset.state = s.geyser.state;
      show(r.geyserWait!, s.geyser.wait !== null && aim);
      put(r.geyserWait!, s.geyser.wait ?? '');
    }

    show(r.data!, (aim || swing) && !s.free);
    put(r.dist!, s.toPin.n);
    put(r.unit!, s.toPin.unit);
    put(r.plays!, s.playsLike ? `Plays ${s.playsLike.n}` : '');
    show(r.plays!, s.playsLike !== null);
    put(r.rise!, s.rise);
    show(r.rise!, s.rise !== '');
    put(r.lie!, s.lie);
    put(r.cost!, s.lieCost);
    show(r.cost!, s.lieCost !== '');
    show(r.card!, aim && s.card && !s.teach);
    show(r.wind!, !s.putting);
    this.arrow.style.transform = `rotate(${Math.round(s.wind.turn)}deg)`;
    this.arrow.classList.toggle('is-calm', s.wind.calm);
    put(r.windN!, s.wind.calm ? 'Calm' : s.wind.n);
    put(r.windU!, s.wind.calm ? '' : ` ${s.wind.unit}`);
    put(r.windW!, s.wind.calm ? '' : s.wind.words);

    show(r.caddie!, aim && (s.advice !== null || s.blocked) && !s.free && !(s.teach && s.stroke === 1));
    show(r.caddieDrop!, s.blocked);
    if (s.blocked) {
      put(
        r.caddieText!,
        'There is no swing on this line. Turn the aim until it clears, or drop for one stroke.',
      );
      show(r.caddieWhy!, false);
      show(r.caddieTake!, false);
    } else if (s.advice) {
      put(r.caddieText!, s.advice.line);
      show(r.caddieWhy!, s.advice.ref !== null);
      const p = this.game.planner;
      const astray =
        p !== null && Math.hypot(p.target[0] - p.idea.target[0], p.target[1] - p.idea.target[1]) > 10;
      show(
        r.caddieTake!,
        !s.putting && (s.advice.club !== s.club.id || s.advice.type !== s.type.id || astray),
      );
    }
    show(r.bar!, aim && !s.free);
    put(r.club!, s.club.name);
    put(r.reach!, s.club.reach);
    put(r.type!, s.putting ? 'Read' : s.type.label);
    put(
      r.shape!,
      s.shape === 0 && s.height === 0
        ? s.putting
          ? 'Walk round'
          : 'Shape'
        : [
            ['Full draw', 'Draw', '', 'Fade', 'Full fade'][
              (this.game.settings.lefty ? -s.shape : s.shape) + 2
            ],
            ['Low', '', 'High'][s.height + 1],
          ]
            .filter(Boolean)
            .join(', '),
    );

    show(r.intro!, s.stage === 'intro');
    if (s.stage === 'intro') {
      put(r.introNum!, String(s.hole.number));
      put(r.introName!, s.hole.name);
      put(r.introPlace!, `${s.hole.place}. Par\u00a0${s.hole.par}, ${holeLength(s.yards, u, true)}`);
      put(r.introText!, prose(s.hole.blurb, u));
      // A caption that only says again what stands below it would be one too many.
      const said = [s.hole.name, s.hole.place].some((t) => t.includes(s.sight ?? ''));
      const caption = said ? '' : s.sight!;
      put(r.sight!, caption);
      show(r.sight!, caption !== '');
    }
    show(r.skip!, s.stage === 'intro' || s.stage === 'flight');
    show(r.free!, s.free && aim);
    show(r.result!, s.result !== null && (s.stage === 'flight' || s.stage === 'rest'));
    if (s.result) {
      put(r.resultBig!, s.result.big);
      put(r.resultSmall!, s.result.small);
      show(r.resultCard!, s.stage === 'rest' && s.card);
    }
  }

  /** Middle of the picture between the band and the words about the hole, 0 (top) to 1. */
  get middle(): number {
    const intro = this.refs.intro!;
    return intro.hidden ? 0.5 : (this.el.firstElementChild!.clientHeight + intro.offsetTop) / 2 / innerHeight;
  }

  /** A line that stays for a few seconds. While the hole is introduced it waits, or it would lie across the words. */
  say(text: string, ms = 5200, action?: { label: string; run: () => void }): void {
    this.later = this.game.stage === 'intro' ? [text, ms, action] : null;
    if (this.later) return;
    const e = this.refs.say!;
    e.replaceChildren(
      h('p', { class: 'strip-text' }, text),
      ...(action ? [button(action.label, action.run, 'strip-button')] : []),
    );
    show(e, true);
    clearTimeout(this.noteTimer);
    this.noteTimer = window.setTimeout(() => show(e, false), ms);
  }

  get saying(): boolean {
    return !this.refs.say!.hidden;
  }

  hush(): void {
    this.later = null;
    show(this.refs.say!, false);
  }
}
