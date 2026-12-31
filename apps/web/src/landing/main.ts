import { WAYS } from '../lib/contact.ts';

/** What both public pages share, then the parts only the front page has. */

for (const box of document.querySelectorAll<HTMLElement>('[data-ways]')) {
  WAYS.forEach((way, i) => {
    const link = document.createElement('a');
    link.className = i === 0 ? 'btn btn--primary' : 'btn';
    link.href = way.href;
    link.textContent = way.kind === 'order' ? `Order on ${way.name}` : way.name;
    if (way.href.startsWith('http')) link.rel = 'noopener';
    box.append(link);
  });
}

const button = document.querySelector<HTMLButtonElement>('.menu-button');
const pages = document.getElementById('pages');
const show = (open: boolean): void => {
  button?.setAttribute('aria-expanded', String(open));
  pages?.toggleAttribute('data-open', open);
};
button?.addEventListener('click', () => show(button.getAttribute('aria-expanded') !== 'true'));
pages?.addEventListener('click', () => show(false));
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || button?.getAttribute('aria-expanded') !== 'true') return;
  show(false);
  button.focus();
});

const day = document.querySelector<HTMLButtonElement>('.day');
const root = document.documentElement;
const paint = (): void => day?.setAttribute('aria-pressed', String(root.dataset.theme === 'dark'));
day?.addEventListener('click', () => {
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  try {
    localStorage.setItem('negsift-theme', root.dataset.theme);
  } catch {
    // Without storage the choice lasts for this page.
  }
  paint();
});
paint();

if (document.getElementById('skyline')) void import('./skyline.ts');
if (document.getElementById('house')) void import('./house.ts');
if (document.getElementById('try')) void import('./try.ts');
if (document.getElementById('run')) void import('./run.ts');
