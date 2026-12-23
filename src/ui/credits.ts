/** Credits, gathered from what each part of the game recorded about its sources. */
import { part } from '../course/files.ts';
import { button, h, put, show } from './dom.ts';
import type { Screens } from './screens.ts';

interface Credit {
  what: string;
  author: string;
  license: string;
  url: string;
}

const files = import.meta.glob<Credit[]>('../content/credits/*.json', { import: 'default' });
const TITLES: Record<string, string> = {
  shell: 'Game and interface',
  geo: 'Land',
  maps: 'Maps and type',
  flora: 'Trees and plants',
  golfer: 'Golfer',
  course: 'On the course',
  wildlife: 'Animals',
  thermal: 'Sound',
  graph: 'Facts in the journal',
  physics: 'Ball flight',
};

export const NOTICE =
  'A work of fiction. Golf is not allowed in Yellowstone. Leaving the boardwalk in a thermal area is dangerous and illegal, and so is throwing or hitting anything into a hot spring or a canyon: it does lasting harm. This game is not affiliated with or endorsed by the National Park Service or any Tribe.';

const out = (href: string, text: string) =>
  h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
const safe = (u: string) => (/^https?:\/\//.test(u) ? u : '');

export function openCredits(screens: Screens): void {
  screens.open({ title: 'Credits' }, () => {
    const list = h('div', { class: 'credits' });
    void (async () => {
      const groups = new Map<string, Credit[]>();
      for (const [path, load] of Object.entries(files)) {
        const key = path.split('/').pop()!.replace('.json', '');
        const title = TITLES[key] ?? key.replace(/^./, (c) => c.toUpperCase());
        const items = await part(load).catch(() => []);
        if (Array.isArray(items) && items.length) groups.set(title, [...(groups.get(title) ?? []), ...items]);
      }
      for (const [title, items] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
        list.append(
          h(
            'section',
            null,
            h('h3', null, title),
            h(
              'ul',
              null,
              items.map((c) =>
                h(
                  'li',
                  null,
                  safe(c.url) ? out(safe(c.url), c.what) : c.what,
                  h('span', { class: 'quiet' }, `${c.author}. ${c.license}`),
                ),
              ),
            ),
          ),
        );
      }
    })();
    // Shown here and not in a new tab: a page inside another page may not be allowed to open one.
    const text = h('pre', { class: 'licences', hidden: true, tabindex: 0, 'aria-label': 'Licences' });
    const terms = async () => {
      if (!text.hidden) return show(text, false);
      put(
        text,
        await fetch('./licenses.txt')
          .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`${r.status}`))))
          .catch(() => 'The licences could not be fetched. Try again in a moment.'),
      );
      show(text, true);
      text.scrollIntoView({ block: 'start' });
    };
    return {
      el: h(
        'div',
        { class: 'page' },
        h('p', { class: 'reading' }, NOTICE),
        h(
          'p',
          { class: 'reading' },
          'The course is imagined. The ground is not: every hole stands on lidar measurements of the real place, with its real trees, water and skyline.',
        ),
        h(
          'p',
          { class: 'reading' },
          'The human history of the Yellowstone region goes back more than 11,000 years, and today there are 27 associated Tribes who have ancestral and modern connections to the park. ',
          out(
            'https://www.nps.gov/yell/learn/historyculture/associatedtribes.htm',
            'Associated Tribes, National Park Service',
          ),
        ),
        list,
        h(
          'p',
          { class: 'reading credits-terms' },
          'The game is built with three.js, meshoptimizer and Relate. ',
          button('Their licences', () => void terms(), 'text-button'),
        ),
        text,
      ),
    };
  });
}
