import { believe, beliefBelow, clicksUntilSure } from '@negsift/engine';
import type { Mix } from '@negsift/engine';

/** The evidence model from the product, on three sliders. */
const input = (id: string): HTMLInputElement => document.getElementById(id) as HTMLInputElement;
const show = (id: string, text: string): void => {
  const at = document.getElementById(id);
  if (at) at.textContent = text;
};

/** A typical account: one search in six never sells, and shared history weighs forty clicks. */
const typical = (usual: number): Mix => ({ dead: 1 / 6, rate: usual / 100, weight: 40 });
const SURE = 0.9;

function update(): void {
  const clicks = Number(input('clicks').value);
  const usual = Number(input('usual').value);
  const need = Number(input('need').value);
  show('clicks-out', String(clicks));
  show('usual-out', String(usual));
  show('need-out', String(need));
  const mix = typical(usual);
  const p = beliefBelow(believe(mix, 0, clicks), need / 100);
  show('sure', `${p > 0.99 ? 'Over 99' : Math.round(p * 100)}% sure`);
  const more = clicksUntilSure(mix, clicks, need / 100, SURE);
  show(
    'advice',
    p >= SURE && clicks >= 8
      ? 'that it loses money. Negsift would suggest a block.'
      : more === null
        ? "that it loses money. Clicks alone won't settle this one."
        : `that it loses money. It goes on the watch list: about ${Math.max(more, 8 - clicks)} more clicks with no order would settle it.`,
  );
  document.getElementById('try')?.toggleAttribute('data-sure', p >= SURE && clicks >= 8);
}
for (const id of ['clicks', 'usual', 'need']) input(id).addEventListener('input', update);
document.getElementById('try')?.addEventListener('submit', (e) => e.preventDefault());
update();
