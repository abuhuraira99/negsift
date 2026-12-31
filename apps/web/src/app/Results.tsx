import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'wouter';
import type { Result } from '@negsift/api';
import type { Outcome } from '@negsift/engine';
import { api } from '../lib/api.ts';
import { beforeAndNow, cash, formatDay, plainTarget, plural } from '../lib/format.ts';
import { OUTCOMES, stopped, weekly } from '../lib/outcome.ts';
import type { Client } from '../lib/types.ts';
import { Loaded, Note, Price } from '../ui/ui.tsx';

export default function Results({ client }: { client: Client }): ReactNode {
  const query = useQuery({
    queryKey: ['results', client.id],
    queryFn: async () =>
      (await api.get<{ results: Result[] }>(`/clients/${client.id}/results`)).results,
  });
  const [filter, setFilter] = useState<Outcome | 'all'>('all');
  return (
    <div className="page">
      <Loaded query={query}>
        {(results) => {
          if (results.length === 0) {
            return (
              <div className="empty">
                <h1>No results yet</h1>
                <p className="soft">
                  Results start once an upload file is marked as uploaded and the next report is in.
                </p>
                <Link href={`/c/${client.id}/uploads`} className="btn">
                  Go to upload files
                </Link>
              </div>
            );
          }
          const sums = stopped(results);
          const still = results.filter((r) => r.outcome === 'still_spending' && !r.undone);
          const shown = results
            .filter((r) => filter === 'all' || r.outcome === filter)
            .sort(
              (a, b) => Number(b.action.type === 'negative') - Number(a.action.type === 'negative'),
            );
          const kinds = [...new Set(results.map((r) => r.outcome))];
          return (
            <>
              <div className="page-head">
                <div>
                  <h1>What happened next</h1>
                  <p>
                    Equal periods before and after each upload. This shows what followed the change.
                    Season, price, stock and rivals moved too.
                  </p>
                </div>
              </div>
              {sums.map((s) => (
                <section key={s.currency} className="ticket first-up">
                  <div>
                    <h2>{plural(s.changes, 'block')} at work</h2>
                    <p style={{ marginTop: '0.5rem' }}>
                      Where they were blocked, these searches used to cost{' '}
                      {cash(s.before, s.currency)} a week. Since the upload they cost{' '}
                      {cash(s.after, s.currency)} there. Some may still run in a campaign you kept.
                    </p>
                  </div>
                  <Price text={cash(s.before - s.after, s.currency)} label="less a week on them" />
                </section>
              ))}
              {still.length > 0 && (
                <Note tone="warn">
                  {plural(still.length, 'blocked search', 'blocked searches')} still{' '}
                  {still.length === 1 ? 'spends' : 'spend'} money. Check that the platform accepted
                  the file. Negatives can also take a few days to start working.
                </Note>
              )}
              {kinds.length > 1 && (
                <div className="kinds" role="group" aria-label="Show">
                  {(['all', ...kinds] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={filter === k}
                      onClick={() => setFilter(k)}
                    >
                      {k === 'all' ? 'All' : OUTCOMES[k]}{' '}
                      <span>
                        {k === 'all'
                          ? results.length
                          : results.filter((r) => r.outcome === k).length}
                      </span>
                    </button>
                  ))}
                </div>
              )}
              <section className="sheet results" aria-label="Changes">
                {shown.map((r) => (
                  <Row key={`${r.id}/${r.uploadedOn}`} r={r} client={client} />
                ))}
              </section>
            </>
          );
        }}
      </Loaded>
    </div>
  );
}

function Row({ r, client }: { r: Result; client: Client }): ReactNode {
  const goal = client.settings.goal;
  const before = weekly(r, 'before');
  const after = weekly(r, 'after');
  const top = Math.max(before, after, 1);
  const a = r.action;
  const what =
    a.type === 'negative'
      ? `Blocked as negative ${a.match}`
      : a.type === 'keyword'
        ? 'Added as an exact keyword'
        : `Bid ${a.fromMicros === null ? '' : `from ${cash(a.fromMicros, r.currency)} `}to ${cash(a.toMicros, r.currency)}`;
  const waiting = r.outcome === 'waiting';
  return (
    <article className="result">
      <div>
        <h3>{plainTarget(r.subject)}</h3>
        <p>
          {what}
          {a.type === 'bid' ? ` in ${a.campaign}` : ''}, {formatDay(r.uploadedOn, false)},{' '}
          {r.account}
          {r.undone ? '. Undone since' : ''}
        </p>
        <p className="soft" style={{ marginTop: '0.25rem' }}>
          {r.reason}
        </p>
      </div>
      <div
        className="versus"
        role="img"
        aria-label={`Spend a week: ${cash(before, r.currency)} before, ${waiting ? 'not known yet' : cash(after, r.currency)} after`}
      >
        <span>Before</span>
        <i className="then" style={{ width: `${(before / top) * 100}%` }} />
        <span className="num">{cash(before, r.currency)}</span>
        <span>After</span>
        <i
          style={{
            width: waiting ? 0 : `${(after / top) * 100}%`,
            visibility: waiting ? 'hidden' : undefined,
          }}
        />
        <span className="num">{waiting ? '–' : cash(after, r.currency)}</span>
      </div>
      <div className="verdict">
        {OUTCOMES[r.outcome]}
        <div className="soft" style={{ fontWeight: 450 }}>
          {waiting
            ? a.type === 'negative' || client.settings.settlingDays === 0
              ? `${plural(r.after.days, 'day')} so far`
              : `${plural(r.after.days, 'day')} so far. Late orders are still coming in`
            : a.type === 'negative'
              ? `${plural(r.after.days, 'day')} each side`
              : beforeAndNow(r, goal)}
        </div>
      </div>
    </article>
  );
}
