/**
 * The graph lens: what the game remembers, drawn as it is stored, and a box to ask it questions.
 * Drawn like a map: paper, thin black leaders, names in the map's own type.
 */
import type { Game } from '../game/game.ts';
import type { GraphSlice, Ref } from '../graph/types.ts';
import { isStill } from '../game/settings.ts';
import { rng } from '../game/random.ts';
import { button, h, put } from './dom.ts';
import type { Screens } from './screens.ts';

interface Node {
  id: string;
  label: string;
  name: string;
  props: Record<string, unknown>;
  x: number;
  y: number;
  vx: number;
  vy: number;
  deg: number;
  w: number;
}
interface Edge {
  a: Node;
  b: Node;
  type: string;
}

const HOT = /spring|geyser|terrace|mudpot|fumarole|microbe/i;
const words = (t: string) => t.toLowerCase().replace(/_/g, ' ');

/** Force layout in plain arrays: a few dozen nodes at most. */
class Web {
  nodes: Node[] = [];
  edges: Edge[] = [];
  heat = 0;
  /** Below 1 the web grows wide, above 1 tall. */
  wide = 0.7;
  centre: string | null = null;

  set(s: GraphSlice, centre: string | null): void {
    const old = new Map(this.nodes.map((n) => [n.id, n]));
    const r = rng(7);
    // A hole has a dozen patches of "the trees on the right": one dot stands for them all.
    const stand = new Map<string, string>();
    const first = new Map<string, string>();
    const many = new Map<string, number>();
    for (const n of s.nodes) {
      const k = n.id === centre ? n.id : `${n.label}|${n.name}`;
      const f = first.get(k) ?? n.id;
      first.set(k, f);
      stand.set(n.id, f);
      many.set(f, (many.get(f) ?? 0) + 1);
    }
    const deg = new Map<string, number>();
    const links = new Map<string, [string, string, string]>();
    for (const e of s.edges) {
      const p = stand.get(e.from);
      const q = stand.get(e.to);
      if (!p || !q || p === q || links.has(`${p}|${e.type}|${q}`)) continue;
      links.set(`${p}|${e.type}|${q}`, [p, q, e.type]);
      deg.set(p, (deg.get(p) ?? 0) + 1);
      deg.set(q, (deg.get(q) ?? 0) + 1);
    }
    const kept = s.nodes
      .filter((n) => stand.get(n.id) === n.id)
      .sort(
        (p, q) =>
          Number(q.id === centre) - Number(p.id === centre) ||
          Number(p.label === 'Zone') - Number(q.label === 'Zone') ||
          (deg.get(q.id) ?? 0) - (deg.get(p.id) ?? 0),
      )
      .slice(0, 34);
    this.nodes = kept.map((n, i) => {
      const o = old.get(n.id);
      const a = i * 2.4;
      const count = many.get(n.id)!;
      return {
        ...n,
        name: `${(n.name || n.label).replace(/^./, (c) => c.toUpperCase())}${count > 1 ? ` (${count})` : ''}`,
        x: o?.x ?? Math.cos(a) * (30 + i * 6) + r(),
        y: o?.y ?? Math.sin(a) * (30 + i * 6),
        vx: 0,
        vy: 0,
        deg: deg.get(n.id) ?? 0,
        w: 0,
      };
    });
    const by = new Map(this.nodes.map((n) => [n.id, n]));
    this.edges = [...links.values()].flatMap(([p, q, type]) =>
      by.has(p) && by.has(q) ? [{ a: by.get(p)!, b: by.get(q)!, type }] : [],
    );
    this.centre = centre && by.has(centre) ? centre : (this.nodes[0]?.id ?? null);
    this.heat = 1;
    // Most of the settling happens unseen; the rest is worth watching.
    for (let i = 0; i < 90; i++) this.step();
  }

  /** Zoom and shift that show everything, with room for the names. */
  fit(w: number, hh: number): { zoom: number; ox: number; oy: number } {
    const xs = this.nodes.map((n) => n.x);
    const ys = this.nodes.map((n) => n.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const zoom = Math.min(1.5, (w - 120) / Math.max(80, x1 - x0), (hh - 120) / Math.max(80, y1 - y0));
    return { zoom, ox: (-(x0 + x1) / 2) * zoom, oy: (-(y0 + y1) / 2) * zoom - 22 };
  }

  step(): void {
    const k = this.heat;
    const N = this.nodes;
    for (let i = 0; i < N.length; i++) {
      const a = N[i]!;
      for (let j = i + 1; j < N.length; j++) {
        const b = N[j]!;
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        // Names are wide: push harder sideways.
        const d2 = Math.max(140, dx * dx * this.wide + (dy * dy) / this.wide);
        if (dx === 0 && dy === 0) dx = dy = 1;
        const f = (15000 / d2) * k;
        const d = Math.sqrt(d2);
        a.vx += (dx / d) * f;
        a.vy += (dy / d) * f;
        b.vx -= (dx / d) * f;
        b.vy -= (dy / d) * f;
      }
      const pull = a.id === this.centre ? 0.12 : 0.012;
      a.vx -= a.x * pull * k;
      a.vy -= a.y * pull * k;
    }
    for (const e of this.edges) {
      const dx = e.b.x - e.a.x;
      const dy = e.b.y - e.a.y;
      const d = Math.hypot(dx, dy) || 1;
      const f = ((d - 120) / d) * 0.05 * k;
      e.a.vx += dx * f;
      e.a.vy += dy * f;
      e.b.vx -= dx * f;
      e.b.vy -= dy * f;
    }
    for (const n of N) {
      n.vx *= 0.8;
      n.vy *= 0.8;
      n.x += Math.max(-14, Math.min(14, n.vx));
      n.y += Math.max(-14, Math.min(14, n.vy));
    }
    this.heat *= 0.988;
  }
}

const EXAMPLES: [string, string][] = [
  [
    'Which vents are linked?',
    "MATCH (a:Feature)-[r]->(b:Feature)\nWHERE a.kind = 'geyser'\nRETURN a.name AS from, type(r) AS link, b.name AS to\nLIMIT 25",
  ],
  [
    'My longest shots',
    'MATCH (s:Shot)\nRETURN s.club AS club, round(s.carry / 0.9144) AS yards\nORDER BY s.carry DESC LIMIT 10',
  ],
  [
    'What led to what?',
    'MATCH (a)-[:CAUSED_BY]->(b)\nRETURN labels(a)[0] AS what, labels(b)[0] AS because\nLIMIT 25',
  ],
  [
    'Everything, counted',
    'MATCH (n)\nRETURN labels(n)[0] AS kind, count(*) AS how_many\nORDER BY how_many DESC',
  ],
];

const show = (v: unknown): string =>
  v === null || v === undefined
    ? ''
    : typeof v === 'number'
      ? String(Math.round(v * 1000) / 1000)
      : typeof v === 'object'
        ? JSON.stringify(v)
        : String(v);

export function openLens(screens: Screens, game: Game, start: Ref | null): void {
  screens.open({ title: 'Look underneath', side: 'The graph', full: true, cls: 'sheet-lens' }, () => {
    const web = new Web();
    const canvas = h('canvas', {
      class: 'web',
      role: 'img',
      'aria-label': 'Links around what you are looking at',
      tabindex: '0',
    });
    const about = h('div', { class: 'web-about', role: 'status' }, 'Drag to move. Tap a name to follow it.');
    const g = canvas.getContext('2d')!;
    let raf = 0;
    let ox = 0;
    let oy = 0;
    let zoom = 1;
    let open = true;
    /** The player has taken hold: no more fitting. */
    let moved = false;
    const still = isStill(game.settings);

    const draw = () => {
      const w = canvas.clientWidth;
      const hh = canvas.clientHeight;
      const dpr = Math.min(3, devicePixelRatio || 1);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hh * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(hh * dpr);
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, hh);
      const X = (n: Node) => w / 2 + ox + n.x * zoom;
      const Y = (n: Node) => hh / 2 + oy + n.y * zoom;
      g.lineWidth = 0.75;
      g.strokeStyle = '#8d8574';
      g.fillStyle = '#5d564c';
      g.font = 'italic 11px "Noto Sans", sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const names: [number, number, number, number, string][] = [];
      for (const e of web.edges) {
        const ax = X(e.a),
          ay = Y(e.a),
          bx = X(e.b),
          by = Y(e.b);
        g.beginPath();
        g.moveTo(ax, ay);
        g.lineTo(bx, by);
        g.stroke();
        const a = Math.atan2(by - ay, bx - ax);
        const d = Math.hypot(bx - ax, by - ay);
        // Arrowhead just short of the dot.
        g.beginPath();
        g.moveTo(bx - Math.cos(a) * 9, by - Math.sin(a) * 9);
        g.lineTo(bx - Math.cos(a - 0.32) * 16, by - Math.sin(a - 0.32) * 16);
        g.lineTo(bx - Math.cos(a + 0.32) * 16, by - Math.sin(a + 0.32) * 16);
        g.fill();
        if (d > 84) names.push([(ax + bx) / 2, (ay + by) / 2, a, d, words(e.type)]);
      }
      const taken: [number, number, number, number][] = [];
      for (const n of web.nodes) {
        const x = X(n),
          y = Y(n);
        const main = n.id === web.centre;
        const hot = HOT.test(`${n.label} ${show(n.props.kind)}`);
        g.beginPath();
        g.arc(x, y, main ? 7 : 4.5, 0, 7);
        g.fillStyle = hot ? '#b3559f' : main ? '#231f20' : '#f5f0e4';
        g.fill();
        g.lineWidth = 1.4;
        g.strokeStyle = hot ? '#8f3a7e' : '#231f20';
        g.stroke();
        taken.push([x - 5, y - 5, x + 5, y + 5]);
      }
      // Names in order of importance; one that would sit on another waits until there is room.
      for (const n of web.nodes) {
        const x = X(n),
          y = Y(n);
        const main = n.id === web.centre;
        const wild = n.label === 'Feature' || n.label === 'Entry';
        g.font = `${wild ? 'italic ' : ''}${main ? 700 : 600} ${main ? 15 : 12}px "Noto Sans", sans-serif`;
        const label = n.name.length > 30 ? `${n.name.slice(0, 28).trimEnd()}\u2026` : n.name;
        n.w = g.measureText(label).width;
        const tall = main ? 15 : 12;
        const side = n.w / 2 + (main ? 13 : 10);
        const spot = [
          [x, y + tall + 4],
          [x, y - tall - 2],
          [x + side, y],
          [x - side, y],
        ].find(([p, t]) => {
          const b = [p! - n.w / 2 - 3, t! - tall / 2 - 1, p! + n.w / 2 + 3, t! + tall / 2 + 1] as [
            number,
            number,
            number,
            number,
          ];
          if (
            b[0] < 2 ||
            b[2] > w - 2 ||
            taken.some((q) => q[0] < b[2] && q[2] > b[0] && q[1] < b[3] && q[3] > b[1])
          )
            return false;
          taken.push(b);
          return true;
        });
        if (spot === undefined) continue;
        g.strokeStyle = 'rgba(245,240,228,.92)';
        g.lineWidth = 4;
        g.lineJoin = 'round';
        g.strokeText(label, spot[0]!, spot[1]!);
        g.fillStyle = HOT.test(`${n.label} ${show(n.props.kind)}`) ? '#8f3a7e' : '#231f20';
        g.fillText(label, spot[0]!, spot[1]!);
      }
      g.font = 'italic 11px "Noto Sans", sans-serif';
      g.fillStyle = '#5d564c';
      for (const [x, y, a, d, t] of names) {
        const half = Math.min(g.measureText(t).width, d - 24) / 2;
        const bx = Math.abs(Math.cos(a)) * half + 6;
        const by = Math.abs(Math.sin(a)) * half + 6;
        if (taken.some((q) => q[0] < x + bx && q[2] > x - bx && q[1] < y + by && q[3] > y - by)) continue;
        taken.push([x - bx, y - by, x + bx, y + by]);
        g.save();
        g.translate(x, y);
        g.rotate(Math.abs(a) > Math.PI / 2 ? a + Math.PI : a);
        g.fillText(t, 0, -7, d - 24);
        g.restore();
      }
    };
    const loop = () => {
      if (!open) return;
      if (web.heat > 0.02) {
        web.step();
        if (!moved) ({ zoom, ox, oy } = web.fit(canvas.clientWidth, canvas.clientHeight));
        draw();
      }
      raf = requestAnimationFrame(loop);
    };

    const list = h('ul', { class: 'hidden-text' });
    const around = (ref: Ref) =>
      game.graph
        .neighbourhood(ref, ref.label === 'Hole' ? 1 : 2)
        .catch(() => ({ nodes: [], edges: [] }) as GraphSlice);
    /** What has nothing linked to it is no way in: then the last stroke, or else the hole. */
    const go = async (first: Ref) => {
      let ref = first;
      let s = await around(ref);
      for (const other of [
        game.lastShotRef,
        game.hole && ({ label: 'Hole', id: game.hole.json.id } as const),
      ]) {
        if (!open) return;
        if (s.nodes.length > 1 || !other) continue;
        ref = other;
        s = await around(ref);
      }
      if (!open) return;
      if (!s.nodes.length) {
        put(
          about,
          game.graph.ready
            ? 'Nothing is linked to this yet.'
            : game.graphState === 'failed'
              ? 'The graph could not be loaded.'
              : 'The graph is still loading. Try again in a moment.',
        );
        return;
      }
      const c = s.nodes.find((n) => n.id === ref.id || String(n.props.id) === ref.id) ?? s.nodes[0]!;
      web.wide = canvas.clientWidth > canvas.clientHeight * 1.2 ? 0.55 : 0.9;
      web.set(s, c.id);
      moved = false;
      if (still) for (let i = 0; i < 260; i++) web.step();
      ({ zoom, ox, oy } = web.fit(canvas.clientWidth, canvas.clientHeight));
      draw();
      tell(c.id);
      list.replaceChildren(
        ...web.edges.map((e) => h('li', null, `${e.a.name} ${words(e.type)} ${e.b.name}`)),
      );
    };
    const tell = (id: string) => {
      const n = web.nodes.find((x) => x.id === id);
      if (!n) return;
      const facts = Object.entries(n.props)
        .filter(
          ([k, v]) =>
            !/^(id|name|seq|at|round|x|z|ex|ez|lat|lon|mapped)$/.test(k) &&
            v !== null &&
            v !== '' &&
            typeof v !== 'object',
        )
        .slice(0, 5);
      about.replaceChildren(
        h('strong', null, n.name),
        h(
          'span',
          null,
          [
            words(n.label),
            ...facts.map(([k, v]) => `${words(k.replace(/([A-Z])/g, ' $1'))} ${show(v).slice(0, 60)}`),
          ].join(', '),
        ),
      );
    };

    // One finger drags, a tap follows a node, wheel and pinch zoom.
    let from: { x: number; y: number; ox: number; oy: number } | null = null;
    const fingers = new Map<number, [number, number]>();
    const gap = () => {
      const [p, q] = [...fingers.values()];
      return p && q ? Math.hypot(p[0] - q[0], p[1] - q[1]) : 0;
    };
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      fingers.set(e.pointerId, [e.clientX, e.clientY]);
      from = fingers.size > 1 ? null : { x: e.clientX, y: e.clientY, ox, oy };
    });
    canvas.addEventListener('pointercancel', (e) => fingers.delete(e.pointerId));
    canvas.addEventListener('pointermove', (e) => {
      if (!fingers.has(e.pointerId)) return;
      const was = gap();
      fingers.set(e.pointerId, [e.clientX, e.clientY]);
      if (was) {
        moved = true;
        zoom = Math.min(3, Math.max(0.3, (zoom * gap()) / was));
        draw();
      }
      if (!from) return;
      moved = true;
      ox = from.ox + e.clientX - from.x;
      oy = from.oy + e.clientY - from.y;
      draw();
    });
    canvas.addEventListener('pointerup', (e) => {
      fingers.delete(e.pointerId);
      const f = from;
      from = null;
      if (!f || Math.hypot(e.clientX - f.x, e.clientY - f.y) > 8) return;
      const r = canvas.getBoundingClientRect();
      const mx = (e.clientX - r.left - r.width / 2 - ox) / zoom;
      const my = (e.clientY - r.top - r.height / 2 - oy) / zoom;
      let best: Node | null = null;
      let d = 34 / zoom;
      for (const n of web.nodes) {
        const q = Math.min(
          Math.hypot(n.x - mx, n.y - my),
          Math.abs(n.y + 15 / zoom - my) < 11 / zoom && Math.abs(n.x - mx) < n.w / 2 / zoom ? 2 : Infinity,
        );
        if (q < d) {
          d = q;
          best = n;
        }
      }
      if (best) void go({ label: best.label as Ref['label'], id: String(best.props.id ?? best.id) });
    });
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        moved = true;
        zoom = Math.min(3, Math.max(0.3, zoom * Math.exp(-e.deltaY * 0.0012)));
        draw();
      },
      { passive: false },
    );

    const box = h('textarea', {
      rows: 4,
      spellcheck: false,
      autocapitalize: 'off',
      autocomplete: 'off',
      'aria-label': 'Cypher query',
    });
    box.value = EXAMPLES[0]![1];
    const out = h('div', { class: 'rows', 'aria-live': 'polite' });
    const run = async () => {
      put(out, 'Asking');
      const r = await game.graph
        .cypher(box.value)
        .catch((e: unknown) => ({ columns: [], rows: [], error: String(e), ms: 0 }));
      if (r.error) {
        out.replaceChildren(h('p', { class: 'error' }, r.error));
        return;
      }
      out.replaceChildren(
        h(
          'p',
          { class: 'quiet' },
          `${r.rows.length} ${r.rows.length === 1 ? 'row' : 'rows'} in ${r.ms.toFixed(1)} ms, on this device`,
        ),
        r.rows.length
          ? h(
              'table',
              null,
              h(
                'thead',
                null,
                h(
                  'tr',
                  null,
                  r.columns.map((c) => h('th', { scope: 'col' }, c)),
                ),
              ),
              h(
                'tbody',
                null,
                r.rows.slice(0, 60).map((row) =>
                  h(
                    'tr',
                    null,
                    r.columns.map((c) => h('td', null, show(row[c]))),
                  ),
                ),
              ),
            )
          : '',
      );
    };
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void run();
    });
    const resize = new ResizeObserver(draw);
    return {
      el: h(
        'div',
        { class: 'page lens' },
        h('div', { class: 'web-box' }, canvas, about, list),
        h(
          'div',
          { class: 'ask' },
          h(
            'p',
            { class: 'reading' },
            'The game keeps what happens as a graph: things, and named links between them. Ask it anything. Questions can only read.',
          ),
          h(
            'div',
            { class: 'examples' },
            EXAMPLES.map(([t, q]) =>
              button(
                t,
                () => {
                  box.value = q;
                  void run();
                },
                'text-button',
              ),
            ),
          ),
          box,
          h(
            'div',
            { class: 'actions' },
            button('Ask', () => void run(), 'button'),
          ),
          out,
        ),
      ),
      shown: () => {
        resize.observe(canvas);
        if (!web.nodes.length)
          void go(start ?? game.lastShotRef ?? { label: 'Hole', id: game.hole?.json.id ?? '' });
        raf ||= requestAnimationFrame(loop);
      },
      close: () => {
        open = false;
        cancelAnimationFrame(raf);
        resize.disconnect();
      },
    };
  });
}
