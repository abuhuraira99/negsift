import type { AnalysisResult, Suggestion } from '@negsift/engine';
import { facade, glow } from '../lib/lights.ts';

/** The product on the front page: a report goes through the same reader and the same analysis as in the app. */

const result = document.getElementById('result') as HTMLElement;
const own = document.getElementById('own') as HTMLInputElement;
const buttons = [...document.querySelectorAll<HTMLButtonElement>('[data-file]')];

const NAMES: Record<Suggestion['kind'], string> = {
  block: 'Switch off',
  block_phrase: 'Switch off every search with this word',
  compete: 'Keep in one campaign only',
  bid: 'Change the bid',
  promote: 'Give it its own keyword',
};
const LOST: ReadonlySet<string> = new Set(['block', 'block_phrase', 'compete']);
/** Used until the client sets their own. */
const TARGET = 0.3;
const MARGIN = 0.4;
/** Larger files belong in the app, which reads them in the background. */
const MOST = 25_000_000;

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  ...inside: (Node | string)[]
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...inside);
  return node;
};
const say = (text: string): void => result.replaceChildren(el('p', 'run__wait', text));

let turn = 0;
async function run(file: File): Promise<void> {
  const mine = ++turn;
  if (file.size > MOST) {
    say('This file is large. Open the whole tool and drop it there. It reads up to 250 MB.');
    return;
  }
  say(`Reading ${file.name}`);
  try {
    const [engine, formats] = await Promise.all([
      import('@negsift/engine'),
      import('@negsift/formats'),
    ]);
    const start = performance.now();
    const found = await formats.inspect(file, file.name);
    const format = found.candidates[0]?.format;
    if (!format || found.missing.length > 0) {
      say("The columns of this report aren't clear. The whole tool lets you point them out.");
      return;
    }
    const currency = found.currency ?? 'USD';
    const { facts, summary } = await formats.readAll(file, {
      format,
      mapping: found.mapping,
      headerRow: found.headerRow,
      sheet: found.sheet,
      currency,
      account: 'account',
      decimalMark: found.decimalMark ?? '.',
      dateOrder: found.dateOrder ?? format.dateOrder,
      range: found.range,
    });
    const analysis = engine.analyse(facts, {
      ...engine.DEFAULT_SETTINGS,
      goal: { kind: 'acos', target: TARGET },
      margin: MARGIN,
    });
    if (mine !== turn) return;
    show(
      analysis,
      `${facts.length.toLocaleString('en-US')} lines`,
      `${engine.PLATFORM_NAMES[format.platform]}, ${engine.formatDay(summary.from ?? '', false)} to ${engine.formatDay(summary.to ?? '')}`,
      Math.max(1, Math.round(performance.now() - start)),
      (micros) => engine.formatMoney(engine.money(Math.round(micros / 10_000) * 10_000, currency)),
    );
  } catch (error) {
    if (mine !== turn) return;
    say(
      error instanceof Error && error.name === 'ImportError'
        ? error.message
        : 'This file could not be read. A search term report as CSV or Excel works.',
    );
  }
}

function show(
  analysis: AnalysisResult,
  lines: string,
  about: string,
  ms: number,
  cash: (micros: number) => string,
): void {
  const all = analysis.suggestions
    .filter((s) => !s.coveredBy)
    .sort(
      (a, b) =>
        Number(LOST.has(b.kind)) - Number(LOST.has(a.kind)) || b.weeklyMicros - a.weeklyMicros,
    );
  if (all.length === 0) {
    say(
      analysis.accounts[0]?.judgeable === false
        ? 'This report has too few orders to judge anything. Check that sales are being tracked.'
        : 'Nothing to change here. No search is clearly losing money.',
    );
    return;
  }
  const lost = all.filter((s) => LOST.has(s.kind));
  const weekly = lost.reduce((n, s) => n + s.weeklyMicros, 0);
  const windows = all.slice(0, 84);
  const f = facade(windows.length, 7);
  const most = Math.max(...lost.map((s) => s.weeklyMicros), 1);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${f.width} ${f.height}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute(
    'aria-label',
    `${lost.length} searches lit for nothing, out of ${all.length} to look at`,
  );
  const path = (d: string, fill: string): void => {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    p.style.fill = fill;
    svg.append(p);
  };
  path(f.wall, 'var(--red)');
  windows.forEach((s, i) => {
    const { x, y } = f.at(i);
    path(f.window(x, y), glow(s.weeklyMicros, most, LOST.has(s.kind)));
  });
  path(f.door, 'var(--brick)');

  const list = el('ol', 'run__list');
  for (const s of all.slice(0, 5)) {
    list.append(
      el(
        'li',
        '',
        el('div', '', el('b', '', s.subject), el('span', '', `${NAMES[s.kind]}. ${s.reason}`)),
        el('b', 'num', cash(s.weeklyMicros)),
      ),
    );
  }
  const open = el('a', 'btn btn--primary', 'Open the whole tool');
  open.href = './app/';
  result.replaceChildren(
    el('div', 'run__house', svg),
    el(
      'div',
      'run__say',
      el(
        'h3',
        '',
        lost.length > 0
          ? `${cash(weekly)} a week goes to searches that don't pay`
          : `${all.length} things to improve, and no clear waste`,
      ),
      el(
        'p',
        '',
        `${about}. ${lines} read and judged in ${(ms / 1000).toFixed(2)} seconds, against a ${TARGET * 100}% ACOS target and a ${MARGIN * 100}% margin. ${all.length} suggestions in total.`,
      ),
      list,
      el('div', 'btn-row', open),
    ),
  );
}

const press = (on: HTMLButtonElement | null): void =>
  buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === on)));
async function runNamed(button: HTMLButtonElement): Promise<void> {
  const name = button.dataset.file ?? '';
  press(button);
  say(`Fetching ${name}`);
  try {
    const response = await fetch(`./files/${name}`);
    if (!response.ok) throw new Error(String(response.status));
    await run(new File([await response.blob()], name));
  } catch {
    say('The file did not arrive. Check your connection and try again.');
  }
}
buttons.forEach((b) => b.addEventListener('click', () => void runNamed(b)));
press(null);
own.addEventListener('change', () => {
  const file = own.files?.[0];
  own.value = '';
  if (!file) return;
  press(null);
  void run(file);
});
const box = document.querySelector<HTMLElement>('.run');
box?.addEventListener('dragover', (e) => {
  e.preventDefault();
  box.dataset.over = 'true';
});
box?.addEventListener('dragleave', () => delete box.dataset.over);
box?.addEventListener('drop', (e) => {
  e.preventDefault();
  delete box.dataset.over;
  const file = e.dataTransfer?.files[0];
  if (!file) return;
  press(null);
  void run(file);
});

// The first report runs by itself when the section comes into view, so there is something to see.
const watcher = new IntersectionObserver(
  ([entry]) => {
    if (!entry?.isIntersecting) return;
    watcher.disconnect();
    if (turn === 0 && buttons[0]) void runNamed(buttons[0]);
  },
  { rootMargin: '-15% 0px' },
);
if (box) watcher.observe(box);
