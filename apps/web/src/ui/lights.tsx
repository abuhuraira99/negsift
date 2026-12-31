import { useId } from 'react';
import type { ReactNode } from 'react';
import { facade, people } from '../lib/lights.ts';
import type { Light } from '../lib/lights.ts';

/** The whole queue as one building. The list beside it holds the same rows as text, so this is only ever a picture of it. */
export function Building({
  lights,
  chosen,
  onChoose,
  label,
  columns = 7,
  className,
}: {
  lights: readonly Light[];
  chosen?: string | undefined;
  onChoose?: (id: string) => void;
  label: string;
  columns?: number;
  className?: string;
}): ReactNode {
  const f = facade(lights.length, columns);
  return (
    <svg
      className={['building', className].filter(Boolean).join(' ')}
      viewBox={`0 0 ${f.width} ${f.height}`}
      role="img"
      aria-label={label}
    >
      <path d={f.wall} className="wall" />
      <rect {...f.chimney} rx={9} className="brick" />
      {lights.map((l, i) => {
        const at = f.at(i);
        return (
          <path
            key={l.id}
            d={f.window(at.x, at.y)}
            className={`win${l.state === 'off' ? ' is-off' : ''}${l.id === chosen ? ' is-here' : ''}`}
            style={l.state === 'on' ? { fill: l.fill } : undefined}
            onClick={onChoose && l.state !== 'off' ? () => onChoose(l.id) : undefined}
          >
            <title>{l.title}</title>
          </path>
        );
      })}
      <path d={f.door} className="brick" />
    </svg>
  );
}

/** One search as a lit room. Everyone in it is a click that was paid for. The ones in red bought something. */
export function Room({
  clicks,
  orders,
  off,
  low,
}: {
  clicks: number;
  orders: number;
  off?: boolean;
  /** Turned down rather than off. */
  low?: boolean;
}): ReactNode {
  const id = useId();
  const crowd = people(clicks, orders);
  return (
    <figure className="room" data-off={off || undefined} data-low={low || undefined}>
      <svg viewBox="0 0 280 330" aria-hidden>
        <clipPath id={id}>
          <path d="M10 306V140a130 130 0 0 1 260 0v166a14 14 0 0 1-14 14H24a14 14 0 0 1-14-14z" />
        </clipPath>
        <path
          d="M0 304V140a140 140 0 0 1 280 0v164a26 26 0 0 1-26 26H26a26 26 0 0 1-26-26z"
          className="frame"
        />
        <g clipPath={`url(#${id})`}>
          <path d="M0 0h280v330H0z" className="air" />
          <g className="lamp">
            <path d="M112 74 26 330h228L168 74z" className="beam" />
            <path d="M140 0v46" stroke="#241606" strokeWidth="3" />
            <path d="M112 76a28 28 0 0 1 56 0z" fill="#241606" />
            <circle cx="140" cy="79" r="11" fill="#fff" />
          </g>
          {crowd.map((p, i) => (
            <g
              key={i}
              className={p.bought ? 'person bought' : 'person'}
              transform={`translate(${p.x} ${p.y})`}
            >
              <path d="M-8 16q0-16 8-16t8 16z" />
              <circle cy="-5" r="5.5" />
              {p.bought && <rect x="4" y="5" width="9" height="10" rx="2.5" className="bag" />}
            </g>
          ))}
        </g>
      </svg>
      <figcaption>
        {crowd.scale > 1 ? `One figure is ${crowd.scale} clicks. ` : 'Each figure is a click. '}
        {orders > 0 ? 'Red ones bought.' : 'Nobody bought.'}
      </figcaption>
    </figure>
  );
}
