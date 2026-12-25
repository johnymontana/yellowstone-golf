/** Small helpers over the DOM. No framework: a screen is a function that returns an element. */
type Child = Node | string | number | null | undefined | false | Child[];
type Props = Record<string, unknown>;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props | null,
  ...kids: Child[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'class') e.className = v as string;
    else if (k in e && !k.startsWith('aria') && typeof v !== 'string') (e as unknown as Props)[k] = v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  add(e, kids);
  return e;
}

function add(e: Element, kids: Child[]): void {
  for (const k of kids) {
    if (Array.isArray(k)) add(e, k);
    else if (k instanceof Node) e.append(k);
    else if (k !== null && k !== undefined && k !== false) e.append(String(k));
  }
}

const NS = 'http://www.w3.org/2000/svg';
export function svg(tag: string, props: Props = {}, ...kids: (Node | string)[]): SVGElement {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(props)) if (v !== null && v !== undefined) e.setAttribute(k, String(v));
  e.append(...kids);
  return e;
}

const PATHS = {
  menu: 'M4 7h16M4 12h16M4 17h16',
  close: 'M6 6l12 12M18 6L6 18',
  left: 'M14.5 5l-7 7 7 7',
  right: 'M9.5 5l7 7-7 7',
  down: 'M5 9.5l7 7 7-7',
  map: 'M4 6.5l5-2 6 2.5 5-2v12.5l-5 2-6-2.5-5 2zM9 4.5V17M15 7v12.5',
  back: 'M20 12H5M11 5.5L4.5 12l6.5 6.5',
} as const;
export type IconName = keyof typeof PATHS;

export const icon = (name: IconName, size = 24): SVGElement =>
  svg(
    'svg',
    {
      viewBox: '0 0 24 24',
      width: size,
      height: size,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 1.8,
      'stroke-linecap': 'square',
      'stroke-linejoin': 'miter',
      'aria-hidden': 'true',
      class: 'icon',
    },
    svg('path', { d: PATHS[name] }),
  );

export const iconButton = (
  name: IconName,
  label: string,
  onclick: (e: Event) => void,
  cls = '',
): HTMLButtonElement =>
  h(
    'button',
    { type: 'button', class: `icon-button ${cls}`, 'aria-label': label, title: label, onclick },
    icon(name),
  );
export const button = (
  label: Child,
  onclick: (e: Event) => void,
  cls = 'button',
  props: Props = {},
): HTMLButtonElement => h('button', { type: 'button', class: cls, onclick, ...props }, label);

/** Set text only when it changed, so nothing is laid out for no reason. */
export function put(e: HTMLElement, s: string): void {
  if (e.textContent !== s) e.textContent = s;
}
export function show(e: HTMLElement, on: boolean): void {
  if (e.hidden === on) e.hidden = !on;
}

let n = 0;
export const uid = (p = 'u'): string => `${p}${++n}`;

/** A choice of a few, as plain words in a row: radio buttons underneath, so keys and screen readers work. */
export function choice<T extends string | number>(
  label: string,
  options: readonly { value: T; label: string; note?: string }[],
  value: T,
  onPick: (v: T) => void,
  cls = '',
): HTMLFieldSetElement {
  const name = uid('c');
  const note = h('p', { class: 'choice-note', id: `${name}n` });
  const say = (v: T) => {
    const t = options.find((o) => o.value === v)?.note ?? '';
    put(note, t);
    show(note, t !== '');
  };
  say(value);
  return h(
    'fieldset',
    { class: `choice ${cls}`, 'aria-describedby': note.id },
    h('legend', null, label),
    h(
      'div',
      { class: 'choice-row' },
      options.map((o) =>
        h(
          'label',
          null,
          h('input', {
            type: 'radio',
            name,
            value: String(o.value),
            checked: o.value === value,
            onchange: () => {
              say(o.value);
              onPick(o.value);
            },
          }),
          h('span', null, o.label),
        ),
      ),
    ),
    note,
  );
}

export const toggle = (
  label: string,
  note: string,
  on: boolean,
  set: (v: boolean) => void,
): HTMLLabelElement =>
  h(
    'label',
    { class: 'toggle' },
    h('span', { class: 'toggle-text' }, h('span', null, label), note && h('small', null, note)),
    h('input', {
      type: 'checkbox',
      role: 'switch',
      checked: on,
      onchange: (e: Event) => set((e.target as HTMLInputElement).checked),
    }),
    h('span', { class: 'toggle-mark', 'aria-hidden': 'true' }),
  );

/** Say something to a screen reader. */
export function announce(s: string): void {
  const e = document.getElementById('live');
  if (e) e.textContent = s;
}
