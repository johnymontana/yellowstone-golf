/** Credits, gathered from what each part of the game recorded about its sources. */
import { h } from './dom.ts';
import type { Screens } from './screens.ts';

interface Credit {
  what: string;
  author: string;
  license: string;
  url: string;
}

const files = import.meta.glob<Credit[]>('../content/credits/*.json', { import: 'default' });
const TITLES: Record<string, string> = { shell: 'Game and interface', map: 'Maps and type', cartography: 'Maps and type', holes: 'Land', geo: 'Land', terrain: 'Ground', forest: 'Trees and plants', grass: 'Grass', golfer: 'Golfer', course: 'On the course', wildlife: 'Animals', sound: 'Sound', audio: 'Sound', graph: 'Facts in the journal', content: 'Facts in the journal', steam: 'Water and steam', effects: 'Water and steam', physics: 'Ball flight' };

export const NOTICE = 'A work of fiction. Golf is not allowed in Yellowstone, and leaving the boardwalk in a thermal area is dangerous and illegal. This game is not affiliated with the National Park Service.';

const safe = (u: string) => (/^https?:\/\//.test(u) ? u : '');

export function openCredits(screens: Screens): void {
  screens.open({ title: 'Credits' }, () => {
    const list = h('div', { class: 'credits' });
    void (async () => {
      const groups = new Map<string, Credit[]>();
      for (const [path, load] of Object.entries(files)) {
        const key = path.split('/').pop()!.replace('.json', '');
        const title = TITLES[key] ?? key.replace(/^./, (c) => c.toUpperCase());
        const items = await load().catch(() => []);
        if (Array.isArray(items) && items.length) groups.set(title, [...(groups.get(title) ?? []), ...items]);
      }
      for (const [title, items] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
        list.append(h('section', null, h('h3', null, title), h('ul', null, items.map((c) => h('li', null, safe(c.url) ? h('a', { href: safe(c.url), target: '_blank', rel: 'noopener noreferrer' }, c.what) : c.what, h('span', { class: 'quiet' }, `${c.author}. ${c.license}`))))));
      }
    })();
    return {
      el: h('div', { class: 'page' },
        h('p', { class: 'reading' }, NOTICE),
        h('p', { class: 'reading' }, 'The course is imagined. The ground is not: every hole stands on lidar measurements of the real place, with its real trees, water and skyline.'),
        list),
    };
  });
}
