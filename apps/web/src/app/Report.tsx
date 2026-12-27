import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Printer, Send } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'wouter';
import type { ReportData, ReportNotes, Result } from '@negsift/api';
import type { Totals } from '@negsift/engine';
import { api } from '../lib/api.ts';
import {
  cash,
  count,
  beforeAndNow,
  efficiency,
  efficiencyName,
  formatDay,
  orderCount,
  plainTarget,
  plural,
} from '../lib/format.ts';
import { OUTCOMES, stopped, weekly } from '../lib/outcome.ts';
import { canApprove, useRefresh } from '../lib/session.ts';
import type { Client, Me } from '../lib/types.ts';
import { Button, Loaded, messageOf, useToast } from '../ui/ui.tsx';

interface Saved {
  readonly id: string;
  readonly data: ReportData;
  readonly notes: ReportNotes;
  readonly publishedAt: string | null;
}

export default function Report({
  client,
  id,
  me,
}: {
  client: Client;
  id: string;
  me: Me;
}): ReactNode {
  const query = useQuery({
    queryKey: ['report', id],
    queryFn: () => api.get<Saved>(`/clients/${client.id}/reports/${id}`),
  });
  return (
    <Loaded query={query}>
      {(saved) => <Sheet key={saved.id} client={client} saved={saved} me={me} />}
    </Loaded>
  );
}

function Sheet({ client, saved, me }: { client: Client; saved: Saved; me: Me }): ReactNode {
  const toast = useToast();
  const refresh = useRefresh();
  const [notes, setNotes] = useState<ReportNotes>(saved.notes);
  const [busy, setBusy] = useState(false);
  const draft = !saved.publishedAt;
  const editable = draft && canApprove(me);
  const d = saved.data;
  const store = async (publish: boolean): Promise<void> => {
    setBusy(true);
    try {
      await api.patch(`/clients/${client.id}/reports/${saved.id}`, {
        notes,
        ...(publish ? { publish: true } : {}),
      });
      await refresh();
      toast(publish ? 'Shared. The client can read it when they sign in' : 'Saved');
    } catch (e) {
      toast(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const print = (): void => {
    const title = document.title;
    document.title = `${d.client}, search ads ${d.from} to ${d.to}`;
    window.print();
    document.title = title;
  };
  const blocked = d.changes.filter((c) => c.action.type === 'negative');
  const bids = d.changes.filter((c) => c.action.type === 'bid');
  const added = d.changes.filter((c) => c.action.type === 'keyword');
  const sums = stopped(d.changes);
  return (
    <div className="page narrow report-page">
      <div className="row no-print">
        <Link href={`/c/${client.id}/reports`} className="btn small plain">
          <ArrowLeft size={17} aria-hidden />
          Reports
        </Link>
        <span className="push" />
        {editable && (
          <Button small busy={busy} onClick={() => void store(false)}>
            Save notes
          </Button>
        )}
        <Button small onClick={print}>
          <Printer size={17} aria-hidden />
          Save as PDF
        </Button>
        {editable && (
          <Button small kind="main" busy={busy} onClick={() => void store(true)}>
            <Send size={17} aria-hidden />
            Share with client
          </Button>
        )}
      </div>
      <article className="report">
        <header>
          <div className="report-brand">
            {d.logo ? <img src={d.logo} alt={d.agency} /> : <b>{d.agency}</b>}
            {d.sample && <span className="sample-tag">Sample data</span>}
          </div>
          <h1>{d.client}</h1>
          <p className="lede">
            Search ads, {formatDay(d.from, false)} to {formatDay(d.to)}
          </p>
        </header>

        {editable ? (
          <label className="field no-print">
            <span>Opening note</span>
            <textarea
              className="input"
              value={notes.intro ?? ''}
              maxLength={3000}
              placeholder="Anything the client should know first"
              onChange={(e) => setNotes({ ...notes, intro: e.target.value })}
            />
          </label>
        ) : null}
        {notes.intro && <p className={`lede${editable ? ' print-only' : ''}`}>{notes.intro}</p>}

        {sums.length > 0 && (
          <section className="ticket report-ticket">
            {sums.map((s) => (
              <p key={s.currency}>
                We cut off searches that cost <b>{cash(s.before, s.currency)} a week</b> and didn't
                pay for themselves. In those places they have cost {cash(s.after, s.currency)} a
                week since.
              </p>
            ))}
          </section>
        )}

        {d.accounts
          .filter((a) => a.now.clicks > 0)
          .map((a) => (
            <section key={a.label}>
              <h2>{a.label}</h2>
              <Compare now={a.now} before={a.before} data={d} currency={a.currency} />
              {(a.cutMicros ?? 0) > 0 && (
                <p className="soft">
                  Another {cash(a.cutMicros ?? 0, a.currency)} is in weekly lines that start before
                  or end after this period, so it is not counted here.
                </p>
              )}
              <WeekBars
                weeks={a.weeks}
                currency={a.currency}
                from={d.from}
                changes={d.changes.filter((c) => c.account === a.label)}
              />
              {a.wasteMicros > 0 && a.wasteFrom && a.wasteTo && (
                <p>
                  From {formatDay(a.wasteFrom, false)} to {formatDay(a.wasteTo)},{' '}
                  {cash(a.wasteMicros, a.currency)} went to searches that very likely lose money.
                  They are next in line for a decision.
                </p>
              )}
            </section>
          ))}

        <section>
          <h2>What we changed, and what happened</h2>
          {d.changes.length === 0 ? (
            <p>No changes went live in this period.</p>
          ) : (
            <>
              <Changes
                title={plural(
                  blocked.length,
                  'search or word blocked',
                  'searches or words blocked',
                )}
                rows={blocked}
                data={d}
              />
              <Changes
                title={plural(bids.length, 'bid changed', 'bids changed')}
                rows={bids}
                data={d}
              />
              <Changes title={plural(added.length, 'new exact keyword')} rows={added} data={d} />
              <p className="soft">
                Each line compares the same number of days before and after the change. It shows
                what followed, not proof of the cause: season, prices, stock and competitors also
                change from week to week.
              </p>
            </>
          )}
        </section>

        <section>
          <h2>What we watch next</h2>
          {editable && (
            <label className="field no-print" style={{ marginBottom: '1rem' }}>
              <span>Your note</span>
              <textarea
                className="input"
                value={notes.next ?? ''}
                maxLength={3000}
                placeholder="What the client can expect in the coming weeks"
                onChange={(e) => setNotes({ ...notes, next: e.target.value })}
              />
            </label>
          )}
          {notes.next && <p className={editable ? 'print-only' : undefined}>{notes.next}</p>}
          {d.watch.length > 0 && (
            <table className="small-table" style={{ marginTop: '0.75rem' }}>
              <thead>
                <tr>
                  <th scope="col">Search</th>
                  <th scope="col">Clicks</th>
                  <th scope="col">Spent, eight weeks</th>
                </tr>
              </thead>
              <tbody>
                {d.watch.map((w) => (
                  <tr key={`${w.account}/${w.term}`}>
                    <td>
                      {w.term}
                      <span className="soft">, {w.account}</span>
                    </td>
                    <td>{count(w.clicks)}</td>
                    <td>{cash(w.costMicros, w.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {d.pending > 0 && (
            <p style={{ marginTop: '0.75rem' }}>
              We are checking {plural(d.pending, 'more possible change')}.
            </p>
          )}
        </section>
        <footer className="soft">
          {d.agency}. Figures come from the ad platforms' own search term reports.{' '}
          {efficiencyName(d.goal) === 'ACOS'
            ? 'ACOS is ad spend as a share of ad sales, so lower is better.'
            : efficiencyName(d.goal) === 'ROAS'
              ? 'ROAS is ad sales for each unit of ad spend, so higher is better.'
              : ''}
        </footer>
      </article>
    </div>
  );
}

function Compare({
  now,
  before,
  data,
  currency,
}: {
  now: Totals;
  before: Totals | null;
  data: ReportData;
  currency: string;
}): ReactNode {
  const rows: [string, (t: Totals) => string][] = [
    ['Ad spend', (t) => cash(t.costMicros, currency)],
    ['Ad sales', (t) => cash(t.salesMicros, currency)],
    ['Orders', orderCount],
    [efficiencyName(data.goal), (t) => efficiency(t, data.goal, currency)],
  ];
  return (
    <table className="small-table">
      <thead>
        <tr>
          <th scope="col">
            <span className="sr">Measure</span>
          </th>
          <th scope="col">This period</th>
          {before && <th scope="col">Period before</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, show]) => (
          <tr key={name}>
            <td>{name}</td>
            <td className="strong">{show(now)}</td>
            {before && <td>{show(before)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Weekly ad spend. Weeks in this report are ink, earlier ones are outlined. */
function WeekBars({
  weeks,
  currency,
  from,
  changes,
}: {
  weeks: ReportData['accounts'][number]['weeks'];
  currency: string;
  from: string;
  changes: readonly Result[];
}): ReactNode {
  if (weeks.length < 3) return null;
  const top = Math.max(...weeks.map((w) => w.costMicros));
  const uploads = new Set(changes.map((c) => c.uploadedOn));
  return (
    <figure className="report-chart">
      <figcaption>
        Ad spend by week. Solid weeks are in this report.
        {uploads.size > 0 ? ' The line marks the day changes went live.' : ''}
      </figcaption>
      <div
        className="weeks"
        role="img"
        aria-label={weeks
          .map((w) => `${formatDay(w.week, false)}: ${cash(w.costMicros, currency, true)}`)
          .join(', ')}
      >
        {weeks.map((w) => {
          const live = [...uploads].some((u) => u >= w.week && u < addWeek(w.week));
          return (
            <div key={w.week} className={live ? 'live' : undefined}>
              <span>{cash(w.costMicros, currency, true)}</span>
              <i
                className={w.week < from ? 'then' : undefined}
                style={{ height: `${(w.costMicros / top) * 100}%` }}
              />
              <small>{formatDay(w.week, false)}</small>
            </div>
          );
        })}
      </div>
    </figure>
  );
}

/** The largest changes tell the story. The full list is in the workspace. */
const SHOWN = 8;
const spent = (r: Result): number => Math.max(weekly(r, 'before'), weekly(r, 'after'));

const addWeek = (day: string): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);

function Changes({
  title,
  rows,
  data,
}: {
  title: string;
  rows: readonly Result[];
  data: ReportData;
}): ReactNode {
  if (rows.length === 0) return null;
  const shown = rows
    .toSorted((a, b) => (a.currency === b.currency ? spent(b) - spent(a) : 0))
    .slice(0, SHOWN);
  return (
    <>
      <h3>{title}</h3>
      <table className="small-table report-changes">
        <thead>
          <tr>
            <th scope="col">What and why</th>
            <th scope="col">A week before</th>
            <th scope="col">A week after</th>
            <th scope="col">Since then</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={`${r.id}/${r.uploadedOn}`}>
              <td>
                <b>{plainTarget(r.subject)}</b>
                <div className="soft">
                  {r.action.type === 'bid'
                    ? `Bid ${r.action.fromMicros === null ? '' : `${cash(r.action.fromMicros, r.currency)} `}to ${cash(r.action.toMicros, r.currency)} in ${r.action.campaign}`
                    : r.action.type === 'keyword'
                      ? `Now has its own bid of ${cash(r.action.bidMicros, r.currency)}`
                      : r.reason}
                </div>
              </td>
              <td>{cash(weekly(r, 'before'), r.currency)}</td>
              <td>{r.outcome === 'waiting' ? '–' : cash(weekly(r, 'after'), r.currency)}</td>
              <td className="strong">
                {OUTCOMES[r.outcome]}
                {r.action.type !== 'negative' && r.outcome !== 'waiting' && (
                  <div className="soft" style={{ fontWeight: 450 }}>
                    {beforeAndNow(r, data.goal)}
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > shown.length && (
        <p className="soft">
          And {rows.length - shown.length} smaller{' '}
          {rows.length - shown.length === 1 ? 'one' : 'ones'}.
        </p>
      )}
    </>
  );
}
