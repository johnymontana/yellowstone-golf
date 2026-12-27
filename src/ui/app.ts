/** Ties the interface to the game: which layer shows, what opens what. */
import { outdated } from '../course/files.ts';
import type { Game } from '../game/game.ts';
import { Input } from '../game/input.ts';
import { isStill } from '../game/settings.ts';
import { dayOf, expedition, toParWords, totals } from '../game/state.ts';
import { readJson, write } from '../game/store.ts';
import type { Ref } from '../graph/types.ts';
import { noNetwork } from '../offline/shelf.ts';
import { BackGesture } from './back.ts';
import { announce, button, h, show } from './dom.ts';
import { openCredits } from './credits.ts';
import { Hud } from './hud.ts';
import { openJournal } from './journal.ts';
import { openLens } from './lens.ts';
import { openHoleMap, openParkMap } from './maps.ts';
import { openMenu } from './menu.ts';
import { comingUp, openRecap } from './recap.ts';
import { openRoad } from './road.ts';
import { Screens } from './screens.ts';
import { openCard, openHoled } from './scorecard.ts';
import { openExpedition, openSetup, quarry, type Resume, type Start } from './setup.ts';
import { openSettings } from './settings.ts';
import { openShots } from './shots.ts';
import { openSwingCard } from './swingcard.ts';
import { SwingView } from './swingview.ts';
import { Title } from './title.ts';
import { openWhy } from './why.ts';

/** No room for the caddie and the movement at once. */
const SMALL = matchMedia('(orientation: portrait) and (max-height: 700px)');

export class App {
  readonly screens: Screens;
  readonly input: Input;
  private readonly game: Game;
  private readonly title: Title;
  private readonly hud: Hud;
  private readonly swing = new SwingView();
  private readonly ruling: HTMLElement;
  private readonly veil: HTMLElement;
  private readonly gesture: BackGesture;
  private busy = false;

  constructor(root: HTMLElement, canvas: HTMLCanvasElement, game: Game) {
    this.game = game;
    const start: Start = (setup, condition) => {
      this.screens.clear();
      void this.go(() => game.begin(setup, condition));
    };
    const carry: Resume = (r) => {
      this.screens.clear();
      void this.go(() => game.resume(r));
    };
    this.title = new Title(game, {
      resume: () => {
        const r = game.saved();
        if (r) void this.go(() => game.resume(r));
      },
      loop: () => openSetup(this.screens, game, 'loop', start, carry),
      hole: () => openSetup(this.screens, game, 'hole', start, carry),
      expedition: () => openExpedition(this.screens, game, start, carry),
      map: () => this.parkMap(),
      journal: () => this.journal(),
      settings: () => this.settings(),
      credits: () => openCredits(this.screens),
    });
    this.hud = new Hud(game, {
      menu: () => this.menu(),
      map: () => this.holeMap(),
      why: (ref, title) => this.why(ref, title),
      shots: () => (game.hud.putting ? game.freeLook(true) : openShots(this.screens, game)),
      card: () => openSwingCard(this.screens, game),
    });
    this.ruling = h('div', { class: 'ruling', role: 'alert', hidden: true });
    this.veil = h(
      'div',
      { class: 'veil', hidden: true },
      h('p', { role: 'status' }),
      h('span', { class: 'veil-bar' }),
    );
    const layers = h('div', { class: 'layers' }, this.swing.el, this.hud.el, this.ruling, this.title.el);
    root.append(layers, this.veil);
    this.screens = new Screens(root, [layers]);
    let was = false;
    this.screens.onChange = (open, covered) => {
      if (open !== was) game.ears.play('ui-page', null, 0.7);
      was = open;
      game.paused = open;
      game.covered = covered;
      this.input.enabled = !open;
      this.compose();
      this.gesture.sync();
    };
    // Back does what Escape does, and nothing at all where the player owes an answer.
    this.gesture = new BackGesture({
      can: () => this.screens.isOpen || game.round !== null || game.stage === 'loading',
      back: () => (this.screens.isOpen ? this.screens.dismiss() : void this.key('escape')),
    });
    addEventListener('resize', () => this.compose());
    // Safari counts the end of a tap, not its start.
    for (const e of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'])
      addEventListener(e, () => game.ears.wake(), { capture: true });
    this.input = new Input(canvas, game, this.swing);
    this.input.onKey = (k) => this.key(k);
    this.large();
    const bar = this.hud.el.querySelector('.hud-foot')!.lastElementChild!;
    game.listen((e) => {
      switch (e.type) {
        case 'hud':
          this.hud.render();
          layers.classList.toggle('is-away', game.hud.away);
          // The movement alone for the first stroke. After that the caddie speaks too, and on a small phone in its place.
          this.swing.teach(
            game.hud.teach && game.stage === 'aim' && !game.free && (game.hud.stroke === 1 || !SMALL.matches),
            game.hud.ballAt,
            bar,
          );
          break;
        case 'stage':
          this.stage(e.stage);
          break;
        case 'load':
          this.load(e.note, e.fraction);
          break;
        case 'fail':
          this.fail(e.message);
          break;
        case 'strike':
          this.swing.end(e.words);
          break;
        case 'ruling':
          this.rule(e.ruling);
          break;
        case 'found': {
          const found = e.entries.filter((x) => x.state === 'found');
          // A tab that does not keep the journal has not written it down; there the way back is worth more.
          if (found.length && !this.elsewhere)
            this.hud.say(`In your journal: ${found.map((x) => x.name).join(', ')}`, 5200, {
              label: 'Read',
              run: () => this.journal(found[0]!.id),
            });
          break;
        }
        case 'say':
          this.hud.say(
            e.text,
            5600,
            e.ref && game.graph.ready ? { label: 'Why?', run: () => this.why(e.ref!, 'Why') } : undefined,
          );
          break;
        case 'holed':
          this.hud.hush();
          this.ruling.hidden = true;
          openHoled(this.screens, game, e.score, e.card, e.last, e.best, {
            next: () => {
              this.screens.clear();
              if (e.last || game.round!.setup.mode === 'hole') void this.go(() => game.next());
              else
                openRoad(this.screens, game, (hole) => {
                  this.screens.clear();
                  void this.go(() => game.next(hole));
                });
            },
            again: () => {
              this.screens.clear();
              void this.go(() => game.again());
            },
            leave: () => {
              this.screens.clear();
              game.leave();
            },
          });
          break;
        case 'finished':
          void this.finished(e.round, e.recap);
          break;
        case 'slow':
          this.hud.say('The picture is heavy for this device.', 9000, {
            label: 'Make it lighter',
            run: () => {
              game.change({ quality: e.tier });
              write('boot', 'ok');
              location.reload();
            },
          });
          break;
        case 'graph':
          if (game.stage === 'title') this.title.render();
          this.noRoom();
          break;
        case 'tab':
          this.elsewhere = e.away;
          if (e.away) this.away();
          else this.hud.hush();
          break;
      }
    });
  }

  /** Two tabs are open. Said once there is a strip to say it in. */
  private away(): void {
    if (!this.elsewhere || this.game.stage === 'title' || this.game.stage === 'loading') return;
    this.hud.say('This game is open in another tab. Strokes here are not remembered.', 12_000, {
      label: 'Play here',
      run: () => void this.game.bringHere(),
    });
  }
  private elsewhere = false;

  /** The device is full. That comes out at the end of a hole, under the card: said once, before a stroke, when nothing else is being said. */
  private noRoom(): void {
    clearTimeout(this.roomTimer);
    if (!this.game.graph.full || this.game.stage !== 'aim' || this.toldFull) return;
    this.roomTimer = setTimeout(() => {
      if (this.hud.saying) return this.noRoom();
      if (this.game.stage !== 'aim') return;
      this.toldFull = true;
      this.hud.say(
        'This device has no room left. What you do from now on is remembered for this visit only.',
        9000,
      );
    }, 1500);
  }
  private roomTimer: ReturnType<typeof setTimeout> | undefined;
  private toldFull = false;

  /** Run something that loads, once at a time. */
  private async go(f: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await f();
      // A part of the program is missing, such as the maps or the sound.
      if (outdated())
        this.hud.say('A newer version of the game has come out, and this page lacks parts of it.', 12_000, {
          label: 'Load again',
          run: () => location.reload(),
        });
    } catch (e) {
      console.error(e);
      if (outdated())
        this.fail(
          'A newer version of the game has come out since this page was opened. It has to be loaded again. What you have played is kept.',
        );
      else
        this.fail(
          noNetwork()
            ? 'There is no network, and this hole is not on this device. Holes you have played are, and Settings can fetch the others while there is a network.'
            : 'This hole could not be loaded. Check the connection and try again.',
          f,
        );
    } finally {
      this.busy = false;
    }
  }

  private stage(s: Game['stage']): void {
    show(this.title.el, s === 'title');
    show(this.veil, s === 'loading');
    if (s === 'title') {
      document.getElementById('first')?.remove();
      this.title.loading(null);
      this.title.render();
      this.hud.hush();
    }
    if (s !== 'loading') this.hud.render();
    this.compose();
    if (s === 'aim') {
      const c = this.game.hud;
      if (c.hole)
        announce(
          `Hole ${c.hole.number}, shot ${c.stroke}. ${c.toPin.n} ${c.toPin.unit} to the pin. ${c.lie}.`,
        );
    }
    if (s === 'flight') this.ruling.hidden = true;
    // Until the player decides, it is said again before every stroke.
    if (s === 'intro' || s === 'aim') this.away();
    this.noRoom();
    // The card is up: there is nothing to choose from the menu.
    const menu = this.hud.el.querySelector<HTMLElement>('.hud-band .icon-button');
    if (menu) show(menu, s !== 'holed');
    this.gesture.sync();
  }

  /** Tell the camera which part of the picture the paper leaves free. */
  private compose(): void {
    const rig = this.game.rig;
    if (!rig) return;
    const sheet = document.querySelector<HTMLElement>('.sheet-holed');
    if (this.game.stage === 'title') rig.middle = this.title.middle;
    else if (this.game.stage === 'intro') rig.middle = this.hud.middle;
    else if (sheet && sheet.offsetWidth >= innerWidth - 2)
      rig.middle = Math.max(0.22, sheet.offsetTop / 2 / innerHeight + 0.03);
    else rig.middle = 0.5;
    // A sheet at the side leaves the other side free.
    const side = sheet && sheet.offsetWidth < innerWidth - 2 ? sheet.getBoundingClientRect() : null;
    rig.across = side
      ? side.left + side.width / 2 > innerWidth / 2
        ? side.left / 2 / innerWidth
        : (innerWidth + side.right) / 2 / innerWidth
      : this.game.stage === 'title'
        ? this.title.across
        : 0.5;
  }

  private load(note: string, fraction: number): void {
    const first = document.querySelector<HTMLElement>('#first .first-note');
    for (const e of [first, this.veil.querySelector<HTMLElement>('p')]) {
      if (!e) continue;
      e.textContent = note;
    }
    document.documentElement.style.setProperty('--load', String(fraction));
  }

  /** `again`: what failed, to be tried once more. Without it nothing has ever started, and only loading the page anew helps. */
  fail(message: string, again?: () => Promise<void>): void {
    document.getElementById('first')?.remove();
    this.veil.hidden = true;
    const run = (f: () => Promise<void>) => () => {
      this.screens.clear();
      void this.go(f);
    };
    this.screens.open({ title: 'Something went wrong', fixed: true, cls: 'sheet-slip' }, () => ({
      el: h(
        'div',
        { class: 'page' },
        h('p', { class: 'reading' }, message),
        h(
          'div',
          { class: 'actions' },
          button('Try again', again ? run(again) : () => location.reload()),
          again
            ? button(
                'Back to the start',
                run(() => this.game.home()),
                'button button-plain',
              )
            : null,
        ),
      ),
    }));
  }

  private rule(r: { title: string; text: string; strokes: number }): void {
    this.ruling.replaceChildren(h('strong', null, r.title), h('p', null, r.text));
    this.ruling.dataset.kind = (r as { kind?: string }).kind ?? '';
    show(this.ruling, true);
    clearTimeout(this.ruleTimer);
    this.ruleTimer = window.setTimeout(() => show(this.ruling, false), 6500);
  }
  private ruleTimer = 0;

  private async finished(
    round: NonNullable<Game['round']>,
    recap: Parameters<typeof openRecap>[3],
  ): Promise<void> {
    const { setup } = round;
    let quest: string | null = null;
    let next: string | null = null;
    if (setup.mode === 'expedition') {
      // It counts for the day it was set, whenever it is finished.
      const day = setup.day ?? dayOf(new Date());
      next = comingUp(setup.day, this.game.cards);
      const q = await quarry(this.game, {
        ...expedition(day, this.game.cards),
        holes: setup.holes,
        seed: setup.seed,
      });
      if (q) quest = `${q.name}. ${q.found ? 'Found.' : 'Not found yet.'}`;
      const all = readJson<Record<string, string>>('expeditions', {});
      const t = totals(round.scores);
      all[day] ??= `${t.strokes}, ${toParWords(t.toPar)}, ${setup.tee} tees, ${setup.difficulty}`;
      write('expeditions', JSON.stringify(Object.fromEntries(Object.entries(all).slice(-40))));
    }
    openRecap(
      this.screens,
      this.game,
      round,
      recap,
      { quest, next },
      {
        why: (ref, title) => this.why(ref, title),
        journal: () => this.journal(),
        home: () => {
          this.screens.clear();
          this.game.leave();
        },
        again: () => {
          this.screens.clear();
          void this.go(() => this.game.begin({ ...setup, seed: (setup.seed + 1) >>> 0 }, round.condition));
        },
      },
    );
  }

  private why(ref: Ref, title: string): void {
    openWhy(this.screens, this.game, ref, title, (r) => this.lens(r));
  }

  lens(ref: Ref | null): void {
    openLens(this.screens, this.game, ref);
  }

  journal(id?: string): void {
    openJournal(this.screens, this.game, (r) => this.lens(r), id);
  }

  private settings(): void {
    openSettings(this.screens, this.game, () => this.large());
  }

  private parkMap(): void {
    openParkMap(
      this.screens,
      this.game,
      () => {},
      (id) => this.journal(id),
    );
  }

  private holeMap(): void {
    if (this.game.stage === 'aim') openHoleMap(this.screens, this.game, (ref, title) => this.why(ref, title));
  }

  private menu(): void {
    openMenu(this.screens, this.game, {
      card: () => openCard(this.screens, this.game),
      map: () => this.parkMap(),
      journal: () => this.journal(),
      settings: () => this.settings(),
      credits: () => openCredits(this.screens),
      leave: () => this.game.leave(),
    });
  }

  private large(): void {
    document.documentElement.classList.toggle('large', this.game.settings.large);
    document.documentElement.classList.toggle('lefty', this.game.settings.lefty);
    document.documentElement.classList.toggle('motion-still', isStill(this.game.settings));
  }

  private key(k: string): boolean {
    // A hole on its way cannot be left, and there is nothing yet to look at.
    if (this.game.stage === 'loading') return false;
    const play = this.game.round !== null;
    if (k === 'm') {
      if (this.game.stage === 'aim') this.holeMap();
      else this.parkMap();
    } else if (k === 'j') this.journal();
    else if (k === '`') this.lens(null);
    else if (k === 'c' && play) openCard(this.screens, this.game);
    else if (k === 'escape' && play && this.game.stage !== 'holed') {
      if (this.game.free) this.game.freeLook(false);
      else if (!this.game.endReplay()) this.menu();
    } else return false;
    return true;
  }
}
