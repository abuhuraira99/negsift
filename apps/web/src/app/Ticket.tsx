import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Check, Clock3, PencilLine, X } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { QueueRow } from '@negsift/api';
import { clickCost } from '@negsift/engine';
import type { Action, ClientSettings, Evidence } from '@negsift/engine';
import { api } from '../lib/api.ts';
import {
  cash,
  count,
  efficiency,
  efficiencyName,
  formatDay,
  KIND_NAMES,
  orderCount,
  plural,
  when,
} from '../lib/format.ts';
import type { Account } from '../lib/types.ts';
import { Room } from '../ui/lights.tsx';
import { Button, Dialog, Loaded, Price } from '../ui/ui.tsx';
import { EvidenceChart } from './Evidence.tsx';

export const actionOf = (row: QueueRow): Action => row.edited ?? row.data.action;

export function doing(row: QueueRow): string {
  const a = actionOf(row);
  const { currency } = row.data;
  if (a.type === 'bid')
    return a.fromMicros === null
      ? `Bid to ${cash(a.toMicros, currency)}`
      : `Bid from ${cash(a.fromMicros, currency)} to ${cash(a.toMicros, currency)}`;
  if (a.type === 'keyword') return `New exact keyword at ${cash(a.bidMicros, currency)}`;
  const level = a.places.every((p) => p.adGroup === '') ? 'campaign' : 'ad group';
  return `Negative ${a.match} in ${plural(a.places.length, level)}`;
}

/** The same in a table cell. */
export function brief(row: QueueRow): string {
  const a = actionOf(row);
  const { currency } = row.data;
  if (a.type === 'bid')
    return `${cash(a.fromMicros ?? clickCost(row.data.evidence.totals), currency)} → ${cash(a.toMicros, currency)}`;
  if (a.type === 'keyword') return `Exact at ${cash(a.bidMicros, currency)}`;
  return `${a.match === 'phrase' ? 'Phrase' : 'Exact'} in ${plural(a.places.length, 'place')}`;
}

/** Which way the weekly figure goes: money no longer spent, or more of it. Moving a search is neither. */
export function sign(row: QueueRow): string {
  const a = actionOf(row);
  if (a.type === 'keyword') return '';
  if (a.type === 'negative') return '−';
  return a.toMicros < (a.fromMicros ?? clickCost(row.data.evidence.totals)) ? '−' : '+';
}

const PRICE_LABEL: Record<string, string> = {
  block: 'a week, wasted',
  block_phrase: 'a week, wasted',
  compete: 'a week in the wrong place',
  promote: 'a week going through it',
};

const LIMIT_NAMES: Record<Evidence['limit'], string> = {
  'break-even': 'Break-even per order',
  target: 'Target per order',
  'twice-target': 'Twice the target per order',
};

export function Ticket({
  row,
  account,
  settings,
  approver,
  onAct,
  onBack,
  clientId,
}: {
  row: QueueRow;
  account: Account | undefined;
  settings: ClientSettings;
  approver: boolean;
  onAct: (what: 'yes' | 'reject' | 'snooze' | 'edit' | 'lines') => void;
  onBack: () => void;
  clientId: string;
}): ReactNode {
  const s = row.data;
  const e = s.evidence;
  const a = actionOf(row);
  const t = e.totals;
  const falling = a.type === 'bid' && a.toMicros < (a.fromMicros ?? clickCost(t));
  const [leaving, setLeaving] = useState(false);
  /** A click shows the light going out before the next one comes. The keyboard never waits. */
  const yes = (): void => {
    if (leaving) return;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (a.type !== 'negative' || still || !approver) return onAct('yes');
    setLeaving(true);
    setTimeout(() => (setLeaving(false), onAct('yes')), 420);
  };
  return (
    <>
      <Button small className="back" onClick={onBack}>
        <ArrowLeft size={17} aria-hidden />
        All suggestions
      </Button>
      <section className="ticket decide" aria-label="Suggestion">
        <Room
          clicks={t.clicks}
          orders={Number(orderCount(t))}
          off={leaving && a.type === 'negative'}
          low={falling}
        />
        <div className="say">
          <div>
            <p className="kind">
              {KIND_NAMES[s.kind]}. {doing(row)}
            </p>
            <h1>{row.subject}</h1>
          </div>
          <p className="why">{s.reason}</p>
          {(row.note || s.rule || s.readyBy || row.status !== 'open' || row.edited) && (
            <p className="strong">
              {[
                row.status === 'recommended' && 'Recommended by an analyst.',
                row.status === 'snoozed' &&
                  row.snooze_until &&
                  `Put off until ${formatDay(row.snooze_until)}.`,
                row.edited && 'Edited.',
                s.rule && `Raised by your rule "${s.rule}". The numbers alone aren't sure yet.`,
                s.readyBy && `Ready under your rule "${s.readyBy}".`,
                row.note,
              ]
                .filter(Boolean)
                .join(' ')}
            </p>
          )}
          <Price
            text={cash(row.weekly_micros, s.currency)}
            label={
              a.type === 'bid'
                ? falling
                  ? 'less a week'
                  : 'more a week'
                : (PRICE_LABEL[s.kind] ?? 'a week')
            }
          />
          <div className="actions">
            <Button kind="main" onClick={yes}>
              <Check size={20} aria-hidden />
              {approver ? 'Approve' : 'Recommend'}
              <kbd>A</kbd>
            </Button>
            <Button onClick={() => onAct('reject')}>
              <X size={20} aria-hidden />
              Reject
              <kbd>R</kbd>
            </Button>
            <Button onClick={() => onAct('snooze')}>
              <Clock3 size={19} aria-hidden />
              Later
              <kbd>S</kbd>
            </Button>
          </div>
        </div>
      </section>
      <div className="facts">
        <section className="sheet fact">
          <h2>How sure is this?</h2>
          <EvidenceChart evidence={e} kind={s.kind} />
        </section>
        <section className="sheet fact">
          <h2>
            {formatDay(e.from, false)} to {formatDay(e.to)}
          </h2>
          <dl className="pairs">
            <dt>Spent</dt>
            <dd>{cash(t.costMicros, s.currency)}</dd>
            {e.leftOutMicros ? (
              <>
                <dt>Blocked searches, left out</dt>
                <dd>{cash(e.leftOutMicros, s.currency)}</dd>
              </>
            ) : null}
            <dt>Clicks</dt>
            <dd>{count(t.clicks)}</dd>
            <dt>Orders</dt>
            <dd>
              {orderCount(t)}, normal is {e.expectedOrders.toFixed(1)}
            </dd>
            <dt>{efficiencyName(settings.goal)}</dt>
            <dd>{efficiency(t, settings.goal, s.currency)}</dd>
            <dt>{LIMIT_NAMES[e.limit]}</dt>
            <dd>{cash(e.allowedCostPerOrderMicros, s.currency)}</dd>
          </dl>
        </section>
      </div>
      <section className="sheet fact">
        <div className="row" style={{ marginBottom: '0.5rem' }}>
          <h2 style={{ margin: 0 }}>Where it spent{account ? `, ${account.label}` : ''}</h2>
          <span className="push" />
          <Button small onClick={() => onAct('edit')}>
            <PencilLine size={16} aria-hidden />
            Edit
            <kbd>E</kbd>
          </Button>
          <Button small onClick={() => onAct('lines')}>
            See the lines
            <kbd>O</kbd>
          </Button>
        </div>
        <Places row={row} settings={settings} />
      </section>
      {s.members && (
        <section className="sheet fact">
          <h2>{plural(s.members.length, 'search', 'searches')} with this word</h2>
          <p style={{ marginBottom: '0.5rem' }}>
            This also blocks every new search that contains "{s.subject}". If that is too wide,
            reject it and these searches come back one by one.
          </p>
          <table className="small-table">
            <tbody>
              {s.members.slice(0, 12).map((m) => (
                <tr key={m.term}>
                  <td>{m.term}</td>
                  <td>{plural(m.totals.clicks, 'click')}</td>
                  <td>{plural(Number(orderCount(m.totals)), 'order')}</td>
                  <td>{cash(m.totals.costMicros, s.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {s.members.length > 12 && (
            <p className="soft">And {s.members.length - 12} more in the lines.</p>
          )}
        </section>
      )}
      <History clientId={clientId} id={row.id} />
    </>
  );
}

function Places({ row, settings }: { row: QueueRow; settings: ClientSettings }): ReactNode {
  const s = row.data;
  const a = actionOf(row);
  const touched = (campaign: string, adGroup: string): string => {
    if (a.type === 'negative')
      return a.places.some(
        (p) => p.campaign === campaign && (p.adGroup === '' || p.adGroup === adGroup),
      )
        ? 'Block'
        : 'Keep';
    if (a.type === 'keyword')
      return a.blockSource && !(a.campaign === campaign && a.adGroup === adGroup)
        ? 'Block here'
        : 'Keep';
    return 'Change bid';
  };
  return (
    <div className="table-scroll">
      <table className="small-table">
        <thead>
          <tr>
            <th scope="col">Campaign and ad group</th>
            <th scope="col">Clicks</th>
            <th scope="col">Orders</th>
            <th scope="col">{efficiencyName(settings.goal)}</th>
            <th scope="col">Spent</th>
            <th scope="col">Will do</th>
          </tr>
        </thead>
        <tbody>
          {s.places.slice(0, 8).map((p) => (
            <tr key={`${p.campaign}/${p.adGroup}`}>
              <td>
                <b>{p.campaign}</b>
                <div className="soft">
                  {[
                    p.adGroup,
                    p.targets[0]?.text &&
                      `via ${p.targets[0].text}${p.targets[0].matchType === 'auto' ? '' : `, ${p.targets[0].matchType}`}${p.targets.length > 1 ? ` and ${p.targets.length - 1} more` : ''}`,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </div>
              </td>
              <td>{count(p.totals.clicks)}</td>
              <td>{orderCount(p.totals)}</td>
              <td>{efficiency(p.totals, settings.goal, s.currency)}</td>
              <td>{cash(p.totals.costMicros, s.currency)}</td>
              <td className="strong">{touched(p.campaign, p.adGroup)}</td>
            </tr>
          ))}
          {a.type === 'keyword' && (
            <tr>
              <td>
                <b>{a.campaign || 'No campaign chosen yet'}</b>
                <div className="soft">{a.adGroup || 'Press Edit to choose one'}</div>
              </td>
              <td colSpan={4} />
              <td className="strong">Add here</td>
            </tr>
          )}
        </tbody>
      </table>
      {s.places.length > 8 && <p className="soft">And {s.places.length - 8} more places.</p>}
    </div>
  );
}

interface LogEvent {
  readonly id: number;
  readonly at: string;
  readonly user_name: string;
  readonly summary: string;
}

function History({ clientId, id }: { clientId: string; id: string }): ReactNode {
  const { data } = useQuery({
    queryKey: ['suggestion-log', id],
    queryFn: () => api.get<{ events: LogEvent[] }>(`/clients/${clientId}/suggestions/${id}/log`),
  });
  if (!data || data.events.length === 0) return null;
  return (
    <section className="sheet fact">
      <h2>What was decided before</h2>
      <dl className="pairs">
        {data.events.map((e) => (
          <div key={e.id} style={{ display: 'contents' }}>
            <dt>{e.summary}</dt>
            <dd style={{ fontWeight: 450, paddingLeft: '1rem' }}>
              {e.user_name}, {when(e.at)}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

interface SourceRow {
  readonly file: string;
  readonly row: number;
  readonly day: string;
  readonly days: number;
  readonly campaign: string;
  readonly adGroup: string;
  readonly target: string;
  readonly term: string;
  readonly clicks: number;
  readonly costMicros: number;
  readonly ordersMilli: number;
}

/** The report lines a suggestion is made of, each with its file and row number. */
export function Lines({
  clientId,
  row,
  onClose,
}: {
  clientId: string;
  row: QueueRow;
  onClose: () => void;
}): ReactNode {
  const query = useQuery({
    queryKey: ['lines', row.id],
    queryFn: () =>
      api.get<{ total: number; rows: SourceRow[] }>(
        `/clients/${clientId}/suggestions/${row.id}/rows`,
      ),
  });
  const { currency } = row.data;
  const left = row.data.evidence.leftOutMicros ?? 0;
  return (
    <Dialog wide title={`Lines behind "${row.subject}"`} onClose={onClose}>
      <Loaded query={query}>
        {({ rows, total }) => (
          <>
            <p className="soft" style={{ marginBottom: '0.75rem' }}>
              {plural(total, 'line')} add up to{' '}
              {cash(
                rows.reduce((n, r) => n + r.costMicros, 0),
                currency,
              )}
              {total > rows.length ? ` for the first ${rows.length}` : ''}.
              {left > 0
                ? ` The suggestion counts ${cash(row.data.evidence.totals.costMicros, currency)} of that. The other ${cash(left, currency)} went to searches that are blocked or suggested for blocking.`
                : ''}{' '}
              Row numbers match the file when you open it in Excel.
            </p>
            <div className="table-scroll">
              <table className="table" style={{ whiteSpace: 'nowrap', fontSize: '0.875rem' }}>
                <thead>
                  <tr>
                    <th scope="col">Dates</th>
                    <th scope="col">Search</th>
                    <th scope="col" className="num">
                      Clicks
                    </th>
                    <th scope="col" className="num">
                      Orders
                    </th>
                    <th scope="col" className="num">
                      Spent
                    </th>
                    <th scope="col">Campaign</th>
                    <th scope="col">Keyword</th>
                    <th scope="col">File</th>
                    <th scope="col" className="num">
                      Row
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={`${r.file}/${r.row}`}>
                      <td>
                        {r.days === 1
                          ? formatDay(r.day)
                          : `${plural(r.days, 'day')} from ${formatDay(r.day)}`}
                      </td>
                      <td>{r.term}</td>
                      <td className="num">{count(r.clicks)}</td>
                      <td className="num">{count(r.ordersMilli / 1000)}</td>
                      <td className="num">{cash(r.costMicros, currency)}</td>
                      <td>{r.campaign}</td>
                      <td>{r.target || 'Automatic'}</td>
                      <td>{r.file}</td>
                      <td className="num">{r.row}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Loaded>
    </Dialog>
  );
}

const REASONS = [
  'The client wants this traffic',
  'Seasonal',
  'New product, too early',
  'Price or stock is changing',
  'Handled another way',
];

export function Reject({
  count: n,
  onDone,
  onClose,
}: {
  count: number;
  onDone: (reason: string) => void;
  onClose: () => void;
}): ReactNode {
  const [text, setText] = useState('');
  return (
    <Dialog
      title={n === 1 ? 'Why not?' : `Why not these ${n}?`}
      onKey={(key) => {
        const pick = REASONS[Number(key) - 1];
        if (pick) onDone(pick);
      }}
      onClose={onClose}
      actions={
        <Button kind="main" onClick={() => onDone(text)}>
          Reject
        </Button>
      }
    >
      <div className="stack">
        <div className="stack" style={{ gap: '0.5rem' }}>
          {REASONS.map((r, i) => (
            <Button
              key={r}

              onClick={() => onDone(r)}
              style={{ justifyContent: 'space-between' }}
            >
              {r}
              <kbd>{i + 1}</kbd>
            </Button>
          ))}
        </div>
        <label className="field">
          <span>Or in your own words</span>
          <input
            className="input"
            value={text}
            maxLength={300}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && onDone(text)}
          />
          <small>
            It stays in the log. The suggestion returns only if the search spends twice as much
            again.
          </small>
        </label>
      </div>
    </Dialog>
  );
}
