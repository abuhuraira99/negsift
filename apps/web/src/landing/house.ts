import { facade, glow } from '../lib/lights.ts';

/** The building on the first screen. The lit windows are the wasteful searches of the Amazon report below it. */
const LOST: readonly (readonly [search: string, clicks: number, weekly: number])[] = [
  ['dog bed emoji', 260, 32.31],
  ['toddler bed with dog theme', 167, 21.55],
  ['dog bed rental', 137, 19.64],
  ['bolster puppy bed under 50', 93, 13.38],
  ['climbing harness for dogs costume', 126, 12.62],
  ['hospital bed for dogs near me', 71, 11.33],
  ['tactical no pull harness', 92, 8.78],
  ['harness racing results', 73, 7.1],
  ['sales leads for groomers', 69, 5.37],
  ['padded dog harness for big dogs', 45, 3.93],
];
const COLUMNS = 9;
const COUNT = 63;
/** Where the lit ones are, spread so the building looks lived in. */
const PLACES = [31, 12, 47, 20, 5, 42, 57, 24, 15, 52];

const NS = 'http://www.w3.org/2000/svg';
const make = (tag: string, set: Record<string, string | number>): SVGElement => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(set)) el.setAttribute(k, String(v));
  return el;
};

const house = document.getElementById('house');
const button = document.getElementById('switch') as HTMLButtonElement | null;
const text = document.getElementById('sign-text');
const name = document.getElementById('sign-search');
if (house && button && text && name) {
  const f = facade(COUNT, COLUMNS);
  house.setAttribute('viewBox', `0 0 ${f.width} ${f.height}`);
  house.append(
    make('path', { d: f.wall, fill: 'var(--red)' }),
    make('rect', { ...f.chimney, rx: 9, fill: 'var(--brick)' }),
  );
  const off = new Set<number>();
  let here = 0;
  const windows = new Map<number, SVGElement>();
  for (let i = 0; i < COUNT; i++) {
    const { x, y } = f.at(i);
    const lost = PLACES.indexOf(i);
    const el = make('path', { d: f.window(x, y), class: lost < 0 ? 'win' : 'win win--lost' });
    if (lost >= 0) {
      windows.set(lost, el);
      el.addEventListener('click', () => {
        here = lost;
        if (!off.has(lost)) flip();
        else draw();
      });
    }
    house.append(el);
  }
  house.append(make('path', { d: f.door, fill: 'var(--brick)' }));

  const money = (n: number): string => `$${n.toFixed(2)}`;
  const draw = (): void => {
    windows.forEach((el, i) => {
      el.style.fill = off.has(i) ? 'var(--off)' : glow(LOST[i]?.[2] ?? 0, 32.31, true);
      el.classList.toggle('is-here', i === here);
    });
    const saved = [...off].reduce((n, i) => n + (LOST[i]?.[2] ?? 0), 0);
    const search = LOST[here];
    if (!search) return;
    if (off.size === LOST.length) {
      name.textContent = 'All of them are off';
      text.textContent = `They cost ${money(saved)} a week and sold nothing.`;
      button.textContent = 'Turn them on again';
      return;
    }
    name.textContent = `"${search[0]}"`;
    text.textContent = off.has(here)
      ? `Off. ${money(saved)} a week no longer goes there.`
      : `${search[1]} clicks, nobody bought, ${money(search[2])} a week`;
    button.textContent = off.has(here) ? 'Show the next one' : 'Switch it off';
  };
  const flip = (): void => {
    off.add(here);
    draw();
  };
  button.addEventListener('click', () => {
    if (off.size === LOST.length) {
      off.clear();
      here = 0;
      draw();
    } else if (off.has(here)) {
      here = LOST.findIndex((_, i) => !off.has(i));
      draw();
    } else flip();
  });
  draw();
}
