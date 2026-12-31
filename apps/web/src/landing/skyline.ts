import { facade, glow } from '../lib/lights.ts';

/** Three buildings on the work page. One light goes out at a time, and comes back later. */
const NS = 'http://www.w3.org/2000/svg';
const at = document.getElementById('skyline');
if (at) {
  const lost: SVGElement[] = [];
  let x = 0;
  const HEIGHT = 390;
  for (const [count, columns, lit] of [
    [20, 4, [2, 9, 15]],
    [40, 5, [6, 13, 22, 24, 36]],
    [12, 3, [4, 8]],
  ] as const) {
    const f = facade(count, columns);
    const house = document.createElementNS(NS, 'g');
    house.setAttribute('transform', `translate(${x} ${HEIGHT - f.height})`);
    const add = (d: string, fill: string): SVGElement => {
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', d);
      p.style.fill = fill;
      p.setAttribute('class', 'win');
      house.append(p);
      return p;
    };
    add(f.wall, 'var(--red)');
    for (let i = 0; i < count; i++) {
      const place = f.at(i);
      const on = (lit as readonly number[]).includes(i);
      const w = add(f.window(place.x, place.y), on ? glow(1, 1, true) : 'var(--dim)');
      if (on) lost.push(w);
    }
    add(f.door, 'var(--brick)');
    at.append(house);
    x += f.width + 16;
  }
  at.setAttribute('viewBox', `0 0 ${x - 16} ${HEIGHT}`);
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    let turn = 0;
    // Out, one by one, then all on again. It rests while the page is hidden.
    setInterval(() => {
      if (document.hidden) return;
      const step = turn++ % (lost.length + 2);
      const one = lost[step];
      if (one) one.style.fill = 'var(--off)';
      else if (step === lost.length + 1) lost.forEach((w) => (w.style.fill = glow(1, 1, true)));
    }, 1400);
  }
}
