/** The shapes of the building and the room, shared by the app and the public pages. Plain geometry, no drawing. */

export interface Light {
  readonly id: string;
  readonly state: 'on' | 'off';
  readonly fill: string;
  readonly title: string;
}

const W = 32;
const H = 30;
const STEP_X = 40;
const STEP_Y = 39;

export interface Facade {
  readonly width: number;
  readonly height: number;
  readonly wall: string;
  readonly door: string;
  readonly chimney: { x: number; y: number; width: number; height: number };
  readonly at: (i: number) => { x: number; y: number };
  readonly window: (x: number, y: number) => string;
}

export function facade(count: number, columns: number): Facade {
  const rows = Math.max(1, Math.ceil(count / columns));
  const width = columns * STEP_X + 40;
  const height = 48 + rows * STEP_Y + 32;
  const mid = width / 2;
  return {
    width,
    height,
    wall: `M2 ${height}V52a38 38 0 0 1 38-38h${width - 80}a38 38 0 0 1 38 38v${height - 52}z`,
    door: `M${mid - 24} ${height}v-6a18 18 0 0 1 18-18h12a18 18 0 0 1 18 18v6z`,
    chimney: { x: 44, y: 2, width: Math.min(62, width / 3), height: 26 },
    at: (i) => ({ x: 24 + (i % columns) * STEP_X, y: 44 + Math.floor(i / columns) * STEP_Y }),
    window: (x, y) =>
      `M${x} ${y + H - 5}V${y + 16}a16 16 0 0 1 ${W} 0v${H - 21}q0 5-5 5h-${W - 10}q-5 0-5-5z`,
  };
}

/** How bright a window is: money that is lost glows, money that only moves is a faint light. */
export const glow = (weekly: number, most: number, lost: boolean): string =>
  lost
    ? `color-mix(in oklab, var(--lit) ${Math.round(74 + 26 * Math.sqrt(Math.min(1, weekly / Math.max(most, 1))))}%, var(--red))`
    : 'var(--dim)';

export interface Person {
  readonly x: number;
  readonly y: number;
  readonly bought: boolean;
}
export type Crowd = Person[] & { scale: number };

/** Places the clicks in the room, front row first. Large crowds are drawn to scale, never cut off. */
export function people(clicks: number, orders: number, room = 70): Crowd {
  const scale = Math.max(1, Math.ceil(clicks / room));
  const n = Math.ceil(clicks / scale);
  // Someone who bought is never rounded away.
  const buyers = Math.min(n, orders > 0 ? Math.max(1, Math.round(orders / scale)) : 0);
  const every = buyers > 0 ? n / buyers : 0;
  const bought = new Set(Array.from({ length: buyers }, (_, i) => Math.floor((i + 0.5) * every)));
  const COLUMNS = 10;
  const rows = Math.ceil(n / COLUMNS);
  const step = Math.min(27, 186 / Math.max(1, rows));
  const list = Array.from({ length: n }, (_, i) => {
    const row = Math.floor(i / COLUMNS);
    const inRow = row === rows - 1 ? n - row * COLUMNS : COLUMNS;
    return {
      x: 140 + ((i % COLUMNS) - (inRow - 1) / 2) * 23.5 + (row % 2 ? 6 : -4),
      y: 296 - row * step,
      bought: bought.has(i),
    };
  }).reverse();
  return Object.assign(list, { scale });
}
